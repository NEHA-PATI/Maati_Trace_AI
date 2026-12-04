from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any
from uuid import UUID, uuid4

from shapely.geometry import shape

from services.farm_registry_service.app.area_calculator import calculate_area_acres, validate_farm_polygon
from shared.geometry_fingerprint import geometry_fingerprint
from services.farm_registry_service.app.external_clients import (
    create_h3_preview,
    validate_location,
)
from services.farm_registry_service.app.errors import FarmRegistryError
from services.farm_registry_service.app.repository import get_complete_farm, update_farm_derived_fields
from services.analytics_query_service.app.repository import (
    materialize_grid_for_farm,
    materialize_trends_for_farm,
)
from services.hot_stream_orchestrator_service.app.clients import (
    OrchestratorClientError,
    get_farm,
    run_raster_preview_from_search,
    search_latest_sentinel2_scene,
    write_sentinel2_to_lakehouse,
    search_sentinel2_scene_candidates,
    run_raster_preview_for_scene,
)
from services.hot_stream_orchestrator_service.app.schemas import FarmAnalysisMaterializeRequest
from services.hot_stream_orchestrator_service.app.repository import (
    create_pipeline_job,
    update_pipeline_job_stage,
    complete_pipeline_job,
    fail_pipeline_job,
    get_existing_scene_analysis_summary,
    get_sentinel2_history_summary,
    get_or_create_active_latest_analysis_job,
    create_analysis_run,
    finish_analysis_run,
)


class HotStreamOrchestratorError(RuntimeError):
    def __init__(self, message: str, code: str = "HOT_STREAM_ERROR", status_code: int = 400):
        super().__init__(message)
        self.code = code
        self.status_code = status_code


def _make_tiny_bbox_from_farm_bbox(
    farm_bbox: list[float],
    size_deg: float,
) -> list[float]:
    min_lon, min_lat, max_lon, max_lat = farm_bbox

    center_lon = (min_lon + max_lon) / 2.0
    center_lat = (min_lat + max_lat) / 2.0

    half = size_deg / 2.0

    return [
        center_lon - half,
        center_lat - half,
        center_lon + half,
        center_lat + half,
    ]


def _environment_refresh_start_date(payload: Any) -> str:
    """Limit repeat source acquisition without shrinking history calculation."""
    if getattr(payload, "analysis_mode", "incremental_latest") == "bootstrap":
        return payload.start_date
    requested_start = date.fromisoformat(payload.start_date)
    requested_end = date.fromisoformat(payload.end_date)
    return max(requested_start, requested_end - timedelta(days=120)).isoformat()


def _normalize_bbox(raw_bbox: Any) -> list[float] | None:
    if raw_bbox is None:
        return None
    if isinstance(raw_bbox, str):
        try:
            raw_bbox = json.loads(raw_bbox)
        except Exception:
            return None
    if isinstance(raw_bbox, (list, tuple)) and len(raw_bbox) == 4:
        try:
            bbox = [float(raw_bbox[0]), float(raw_bbox[1]), float(raw_bbox[2]), float(raw_bbox[3])]
            if bbox[0] >= bbox[2] or bbox[1] >= bbox[3]:
                return None
            if bbox[0] < -180 or bbox[2] > 180 or bbox[1] < -90 or bbox[3] > 90:
                return None
            return bbox
        except Exception:
            return None
    return None


def _normalize_polygon(geojson: Any) -> dict[str, Any] | None:
    if geojson is None:
        return None
    if isinstance(geojson, str):
        try:
            geojson = json.loads(geojson)
        except Exception:
            return None
    if not isinstance(geojson, dict):
        return None
    if geojson.get("type") not in {"Polygon", "MultiPolygon"}:
        return None
    return geojson


def _polygon_bbox_from_geojson(polygon_geojson: dict[str, Any]) -> list[float] | None:
    try:
        geom = shape(polygon_geojson)
        minx, miny, maxx, maxy = geom.bounds
        return [float(minx), float(miny), float(maxx), float(maxy)]
    except Exception:
        return None


def _choose_analysis_bbox(
    farm: dict[str, Any],
    payload: FarmAnalysisMaterializeRequest,
) -> list[float]:
    farm_bbox = _normalize_bbox(farm.get("bbox"))

    if farm_bbox is None:
        farm_bbox = _polygon_bbox_from_geojson(_normalize_polygon(farm.get("polygon_geojson")) or {})

    if not farm_bbox or len(farm_bbox) != 4:
        raise HotStreamOrchestratorError("Farm does not have a valid bbox or polygon geometry", code="FARM_GEOMETRY_INVALID", status_code=422)

    if payload.use_tiny_preview_bbox:
        return _make_tiny_bbox_from_farm_bbox(
            farm_bbox=farm_bbox,
            size_deg=payload.tiny_bbox_size_deg,
        )

    return farm_bbox


def ensure_farm_analysis_ready(farm_id: UUID) -> dict[str, Any]:
    farm = get_complete_farm(farm_id)
    if farm is None:
        raise HotStreamOrchestratorError("Farm not found", code="FARM_NOT_FOUND", status_code=404)

    if not farm.get("farmer_id"):
        raise HotStreamOrchestratorError(
            "This farm is missing farmer linkage. Please link it before analysis.",
            code="FARM_OWNER_MISSING",
            status_code=422,
        )

    polygon = _normalize_polygon(farm.get("polygon_geojson"))
    if polygon is None:
        raise HotStreamOrchestratorError(
            "Farm polygon is missing or invalid.",
            code="FARM_POLYGON_INVALID",
            status_code=422,
        )

    try:
        validate_farm_polygon(polygon)
    except Exception as exc:
        raise HotStreamOrchestratorError(str(exc), code="FARM_POLYGON_INVALID", status_code=422) from exc

    warnings: list[str] = []
    repaired_fields: list[str] = []

    existing_bbox = _normalize_bbox(farm.get("bbox"))
    computed_bbox = _polygon_bbox_from_geojson(polygon)
    bbox = existing_bbox or computed_bbox
    if bbox and existing_bbox != bbox:
        repaired_fields.append("bbox")
    if bbox is None:
        raise HotStreamOrchestratorError(
            "Farm bounding box could not be derived from geometry.",
            code="FARM_GEOMETRY_INVALID",
            status_code=422,
        )

    area_acres = farm.get("area_acres")
    if area_acres is None or float(area_acres or 0) <= 0:
        try:
            area_acres = calculate_area_acres(polygon)
            repaired_fields.append("area_acres")
        except Exception as exc:
            warnings.append(f"Area calculation failed: {exc}")
            area_acres = None

    h3_resolution = int(farm.get("h3_resolution") or 12)
    correlation_id = str(uuid4())

    current_boundary_hash = geometry_fingerprint(polygon)
    cached_cells = _static_h3_cells(farm)
    cache_is_valid = (
        bool(cached_cells)
        and str(farm.get("boundary_hash") or "") == current_boundary_hash
        and int(farm.get("h3_resolution") or 0) == h3_resolution
        and int(farm.get("h3_cell_count") or 0) == len(cached_cells)
    )

    if cache_is_valid:
        h3_cells = cached_cells
        h3_cell_count = len(cached_cells)
        preview = {
            "resolution": h3_resolution,
            "h3_cells_bigint": h3_cells,
            "cell_count": h3_cell_count,
            "bbox": bbox,
            "cached": True,
        }
    else:
        try:
            preview = create_h3_preview(
                polygon=polygon,
                resolution=h3_resolution,
                correlation_id=correlation_id,
            )
        except FarmRegistryError as exc:
            raise HotStreamOrchestratorError(
                f"H3 preview failed: {exc}",
                code="H3_PREVIEW_ERROR",
                status_code=422,
            ) from exc
        h3_cells = preview.get("h3_cells_bigint") or []
        h3_cell_count = int(preview.get("cell_count") or len(h3_cells) or 0)

    if h3_cells or h3_cell_count:
        if not farm.get("h3_cells") or int(farm.get("h3_cell_count") or 0) != int(h3_cell_count):
            repaired_fields.append("h3_cells_bigint")
            repaired_fields.append("h3_cell_count")
    else:
        warnings.append("H3 preview returned no cells.")

    location_updates: dict[str, Any] = {}
    if farm.get("district_name") and (not farm.get("district_code") or not farm.get("block_code") or not farm.get("block_name")):
        try:
            location = validate_location(
                state_name=farm.get("state_name") or "Odisha",
                district_name=farm["district_name"],
                block_name=farm.get("block_name"),
                block_code=farm.get("block_code"),
                correlation_id=correlation_id,
            )
            location_updates = {
                "district_code": location.get("district_code"),
                "block_code": location.get("block_code"),
            }
            repaired_fields.extend([key for key, value in location_updates.items() if value is not None])
        except FarmRegistryError as exc:
            warnings.append(f"Location validation skipped: {exc}")
        except Exception as exc:
            warnings.append(f"Location validation skipped: {exc}")

    updated = update_farm_derived_fields(
        farm_id,
        district_code=location_updates.get("district_code"),
        block_code=location_updates.get("block_code"),
        h3_resolution=h3_resolution,
        h3_cells=h3_cells if h3_cells else None,
        h3_cell_count=h3_cell_count if h3_cells else None,
        area_acres=area_acres if area_acres is not None else None,
        bbox=bbox,
        boundary_hash=current_boundary_hash,
    )

    if updated is not None:
        farm = updated
        farm["h3_cells"] = h3_cells

    return {
        "farm": farm,
        "repaired_fields": repaired_fields,
        "warnings": warnings,
        "h3_cell_count": h3_cell_count,
        "bbox": bbox,
        "area_acres": area_acres,
        "preview": preview,
    }


def _snapshot_date_from_scene(scene: dict[str, Any]) -> date:
    raw_datetime = scene.get("datetime")

    if not raw_datetime:
        return date.today()

    cleaned = str(raw_datetime).replace("Z", "+00:00")

    try:
        from datetime import datetime

        return datetime.fromisoformat(cleaned).date()
    except Exception:
        return date.today()


def _full_farm_bbox(farm: dict[str, Any]) -> list[float]:
    farm_bbox = _normalize_bbox(farm.get("bbox"))

    if farm_bbox is not None:
        return farm_bbox

    polygon = _normalize_polygon(farm.get("polygon_geojson"))
    if polygon:
        derived = _polygon_bbox_from_geojson(polygon)
        if derived:
            return derived

    raise HotStreamOrchestratorError(
        "Farm does not have valid bbox for STAC search.",
        code="FARM_BBOX_INVALID",
        status_code=422,
    )


def _static_h3_cells(farm: dict[str, Any]) -> list[int]:
    raw_cells = farm.get("h3_cells") or []

    if isinstance(raw_cells, str):
        try:
            raw_cells = json.loads(raw_cells)
        except Exception:
            raw_cells = []

    cells: list[int] = []

    for value in raw_cells:
        try:
            cells.append(int(value))
        except Exception:
            continue

    return sorted(set(cells))


def _build_cached_materialization_result(
    farm: dict[str, Any],
    scene: dict[str, Any],
    analysis_bbox: list[float],
    existing_summary: dict[str, Any],
) -> dict[str, Any]:
    row_count = int(existing_summary.get("row_count") or 0)
    total_pixel_count = int(existing_summary.get("total_pixel_count") or 0)
    total_valid_pixel_count = int(existing_summary.get("total_valid_pixel_count") or 0)
    total_cloud_pixel_count = int(existing_summary.get("total_cloud_pixel_count") or 0)

    raster_result = {
        "scene_id": scene["scene_id"],
        "scene_datetime": scene.get("datetime"),
        "scene_cloud_cover": scene.get("cloud_cover"),
        "row_count": row_count,
        "total_pixel_count": total_pixel_count,
        "total_valid_pixel_count": total_valid_pixel_count,
        "total_cloud_pixel_count": total_cloud_pixel_count,
        "h3_resolution": int(farm.get("h3_resolution") or 12),
        "source_assets_used": [],
        "features": [],
    }

    lakehouse_result = {
        "dataset": "h3_sentinel2_features",
        "row_count": row_count,
        "postgres_rows_written": 0,
        "parquet_rows_written": 0,
        "parquet_uri": existing_summary.get("parquet_uri") or "",
        "storage_mode": "cached_db",
        "snapshot_date": existing_summary.get("snapshot_date"),
    }

    return {
        "farm": farm,
        "repair": {"status": "ready"},
        "analysis_bbox": analysis_bbox,
        "raster_result": raster_result,
        "lakehouse_result": lakehouse_result,
        "pipeline_job": None,
        "from_cache": True,
    }

def _farm_valid_pixel_percentage(raster_result: dict[str, Any]) -> float:
    total_pixels = float(raster_result.get("total_pixel_count") or 0)
    valid_pixels = float(raster_result.get("total_valid_pixel_count") or 0)

    if total_pixels <= 0:
        return 0.0

    return round((valid_pixels / total_pixels) * 100.0, 6)


def _raster_has_any_valid_h3_cell(raster_result: dict[str, Any]) -> bool:
    features = raster_result.get("features") or []

    for item in features:
        if int(item.get("valid_pixel_count") or 0) > 0:
            return True

    return False

def materialize_farm_analysis(
    farm_id: UUID,
    payload: FarmAnalysisMaterializeRequest,
) -> dict[str, Any]:
    job = create_pipeline_job(
        farm_id=farm_id,
        job_type="farm_analysis_materialize",
        metadata={
            "payload": payload.model_dump() if hasattr(payload, "model_dump") else {},
        },
    )
    job_id = job["job_id"]

    try:
        update_pipeline_job_stage(job_id=job_id, stage="ensure_farm_ready", status="running")
        repair_result = ensure_farm_analysis_ready(farm_id)
        farm = repair_result["farm"]
        update_pipeline_job_stage(job_id=job_id, stage="ensure_farm_ready", status="succeeded")

        farm_bbox = _full_farm_bbox(farm)
        h3_cells = _static_h3_cells(farm)

        if not h3_cells:
            raise HotStreamOrchestratorError(
                "Farm has no static H3 cells. Re-register or repair the farm boundary.",
                code="FARM_H3_CELLS_MISSING",
                status_code=422,
            )

        expected_h3_count = len(h3_cells)

        update_pipeline_job_stage(job_id=job_id, stage="latest_scene_search", status="running")
        latest_scene = search_latest_sentinel2_scene(
            provider=payload.provider,
            collection_id=payload.collection_id,
            bbox=farm_bbox,
            start_date=payload.start_date,
            end_date=payload.end_date,
            max_cloud_cover=payload.max_cloud_cover,
        )
        update_pipeline_job_stage(
            job_id=job_id,
            stage="latest_scene_search",
            status="succeeded",
            metadata={
                "latest_scene_id": latest_scene.get("scene_id"),
                "latest_scene_datetime": latest_scene.get("datetime"),
                "latest_scene_cloud_cover": latest_scene.get("cloud_cover"),
            },
        )

        scene_snapshot_date = _snapshot_date_from_scene(latest_scene)

        existing_summary = get_existing_scene_analysis_summary(
            farm_id=farm_id,
            scene_id=latest_scene["scene_id"],
            snapshot_date=scene_snapshot_date,
        )

        if (
            existing_summary
            and not payload.force_refresh
            and int(existing_summary.get("distinct_h3_count") or 0) >= expected_h3_count
        ):
            complete_pipeline_job(
                job_id=job_id,
                metadata={
                    "from_cache": True,
                    "scene_id": latest_scene["scene_id"],
                    "snapshot_date": scene_snapshot_date.isoformat(),
                    "expected_h3_count": expected_h3_count,
                    "existing_h3_count": int(existing_summary.get("distinct_h3_count") or 0),
                },
            )

            return _build_cached_materialization_result(
                farm=farm,
                scene=latest_scene,
                analysis_bbox=farm_bbox,
                existing_summary=existing_summary,
            )

        update_pipeline_job_stage(
            job_id=job_id,
            stage="raster_h3_processing",
            status="running",
            metadata={
                "scene_id": latest_scene["scene_id"],
                "snapshot_date": scene_snapshot_date.isoformat(),
                "expected_h3_count": expected_h3_count,
            },
        )

        farm_polygon_geojson = _normalize_polygon(
            farm.get("polygon_geojson")
            )

        if farm_polygon_geojson is None:
            raise HotStreamOrchestratorError(
                "Farm polygon is missing or invalid.",
                code="FARM_POLYGON_INVALID",
                status_code=422,
    )

        raster_result = run_raster_preview_for_scene(
            farm_id=farm_id,
            bbox=farm_bbox,
            scene=latest_scene,
            h3_resolution=payload.h3_resolution,
            h3_cells_bigint=h3_cells,
            farm_polygon_geojson=farm_polygon_geojson,
        )

        feature_count = len(raster_result.get("features") or [])

        features = raster_result.get("features") or []

        expected_h3_ids = set(h3_cells)

        returned_h3_ids = {
            int(item["h3_index"])
            for item in features
            if item.get("h3_index") is not None
}

        missing_h3_ids = sorted(
            expected_h3_ids - returned_h3_ids
            )
        
        unexpected_h3_ids = sorted(
            returned_h3_ids - expected_h3_ids
            )
        
        if missing_h3_ids or unexpected_h3_ids:
            raise HotStreamOrchestratorError(
                (
                    "Raster H3 contract mismatch. "
                    f"Missing={missing_h3_ids[:10]}, "
                    f"unexpected={unexpected_h3_ids[:10]}"
                    ),
                    code="RASTER_H3_CONTRACT_MISMATCH",
                    status_code=422,
                )
        

        feature_count = len(features)

        valid_h3_count = sum(
            1
            for item in features
            if float(item.get("valid_area_m2") or 0) > 0
            )
        
        if valid_h3_count == 0:
            raise HotStreamOrchestratorError(
                "The selected scene has no valid farm area.",
                code="RASTER_NO_VALID_FARM_AREA",
                status_code=422,
                )

        update_pipeline_job_stage(
            job_id=job_id,
            stage="raster_h3_processing",
            status="succeeded",
            metadata={
                "scene_id": raster_result.get("scene_id"),
                "feature_count": feature_count,
                "expected_h3_count": expected_h3_count,
            },
        )

        update_pipeline_job_stage(job_id=job_id, stage="lakehouse_write", status="running")
        lakehouse_result = write_sentinel2_to_lakehouse(
            farm_id=farm_id,
            raster_result=raster_result,
        )
        update_pipeline_job_stage(
            job_id=job_id,
            stage="lakehouse_write",
            status="succeeded",
            metadata={
                "postgres_rows_written": lakehouse_result.get("postgres_rows_written"),
                "parquet_rows_written": lakehouse_result.get("parquet_rows_written"),
            },
        )

        complete_pipeline_job(
            job_id=job_id,
            metadata={
                "from_cache": False,
                "scene_id": raster_result.get("scene_id"),
                "features": feature_count,
                "expected_h3_count": expected_h3_count,
            },
        )

        return {
            "farm": farm,
            "repair": repair_result,
            "analysis_bbox": farm_bbox,
            "raster_result": raster_result,
            "lakehouse_result": lakehouse_result,
            "pipeline_job": job,
            "from_cache": False,
        }

    except HotStreamOrchestratorError as exc:
        try:
            fail_pipeline_job(
                job_id=job_id,
                error_code=exc.code if hasattr(exc, "code") else None,
                error_message=str(exc),
            )
        except Exception:
            pass
        raise

    except Exception as exc:
        try:
            fail_pipeline_job(
                job_id=job_id,
                error_code="UNEXPECTED_ERROR",
                error_message=str(exc),
            )
        except Exception:
            pass
        raise


def ensure_sentinel2_history_for_intelligence(
    farm_id: UUID,
    payload: Any,
) -> dict[str, Any]:
    """Ensure enough Sentinel-2 dates exist for growth/anomaly formulas.

    Latest scene processing is enough for current-condition cards and grid
    rendering, but growth and anomaly formulas need a small optical time
    series. This stage is intentionally non-blocking: if no acceptable history
    can be found, the master analysis continues and the intelligence layer
    persists explicit "not enough history" reasons.
    """

    min_dates = int(getattr(payload, "sentinel2_history_min_dates", 3) or 0)
    start = date.fromisoformat(payload.start_date)
    end = date.fromisoformat(payload.end_date)
    before = get_sentinel2_history_summary(
        farm_id,
        start_date=start,
        end_date=end,
    )
    if min_dates <= 0:
        return {
            "status": "skipped",
            "reason": "Sentinel-2 history requirement disabled for this request.",
            "required_observation_dates": min_dates,
            "before": before,
            "after": before,
        }
    if before["valid_observation_dates"] >= min_dates:
        return {
            "status": "cached",
            "reason": "Enough Sentinel-2 history already exists.",
            "required_observation_dates": min_dates,
            "before": before,
            "after": before,
        }

    try:
        from services.hot_stream_orchestrator_service.app.history_backfill import (
            backfill_sentinel2_history,
        )
        from services.hot_stream_orchestrator_service.app.schemas import (
            Sentinel2HistoryBackfillRequest,
        )

        backfill = backfill_sentinel2_history(
            farm_id,
            Sentinel2HistoryBackfillRequest(
                start_date=payload.start_date,
                end_date=payload.end_date,
                max_cloud_cover=payload.max_cloud_cover,
                max_scenes=int(getattr(payload, "sentinel2_history_max_scenes", 20) or 20),
                provider=payload.provider,
                collection_id=payload.collection_id,
                force_refresh=payload.force_refresh,
            ),
        )
    except Exception as exc:
        return {
            "status": "completed_with_warnings",
            "reason": "Sentinel-2 history backfill could not complete; continuing latest analysis.",
            "required_observation_dates": min_dates,
            "before": before,
            "after": before,
            "warning": str(exc),
        }

    after = get_sentinel2_history_summary(
        farm_id,
        start_date=start,
        end_date=end,
    )
    if after["valid_observation_dates"] < min_dates:
        status = "completed_with_warnings"
        reason = "Sentinel-2 history is still below the minimum required observation dates."
    else:
        status = "succeeded"
        reason = "Sentinel-2 history is ready for temporal crop intelligence."

    return {
        "status": status,
        "reason": reason,
        "required_observation_dates": min_dates,
        "before": before,
        "after": after,
        "backfill": {
            "status": backfill.get("status"),
            "scenes_found": backfill.get("scenes_found"),
            "processed": backfill.get("processed"),
            "cached": backfill.get("cached"),
            "failed": backfill.get("failed"),
            "pipeline_job_id": str(backfill.get("pipeline_job_id")) if backfill.get("pipeline_job_id") else None,
        },
    }


def _latest_analysis_stage_details(name: str, result: Any) -> dict[str, Any]:
    """Keep master-job metadata small and JSON serialisable."""

    if not isinstance(result, dict):
        return {}
    if name == "farm_ready":
        return {
            "h3_cell_count": result.get("h3_cell_count"),
            "repaired_fields": result.get("repaired_fields") or [],
            "warnings": result.get("warnings") or [],
        }
    if name == "environment_datasets":
        return {
            "datasets": [
                {
                    "dataset_key": row.get("dataset_key"),
                    "status": row.get("status"),
                    "source_items_found": row.get("source_items_found", 0),
                    "source_items_processed": row.get("source_items_processed", 0),
                    "postgres_rows_written": row.get("postgres_rows_written", 0),
                    "parquet_rows_written": row.get("parquet_rows_written", 0),
                    "reason_type": row.get("reason_type"),
                    "reason_code": row.get("reason_code"),
                    "start_date": row.get("start_date"),
                    "end_date": row.get("end_date"),
                    "started_at": row.get("started_at"),
                    "finished_at": row.get("finished_at"),
                    "duration_seconds": row.get("duration_seconds"),
                    "accepted_source_item": row.get("accepted_source_item"),
                    "candidate_rejections": row.get("candidate_rejections") or [],
                    "message": row.get("message"),
                }
                for row in (result.get("datasets") or [])
            ],
        }
    if name == "sentinel2_history_backfill":
        return {
            "status": result.get("status"),
            "reason": result.get("reason"),
            "required_observation_dates": result.get("required_observation_dates"),
            "before": result.get("before") or {},
            "after": result.get("after") or {},
            "backfill": result.get("backfill") or {},
            "warning": result.get("warning"),
        }
    if name in {"grid", "grid_context"}:
        return {
            "grid_cells_created": result.get("grid_cells_created"),
            "crosswalk_rows_created": result.get("crosswalk_rows_created"),
            "grid_values_created": result.get("grid_values_created"),
            "processed_h3_cell_count": result.get("processed_h3_cell_count"),
            "grid_size_meters": result.get("grid_size_meters"),
            "warnings": result.get("warnings") or [],
        }
    if name == "intelligence":
        feature = result.get("feature_processing") or {}
        calculations = result.get("calculation_processing") or {}
        return {
            "feature_rows_written": feature.get("h3_rows_written"),
            "feature_date": str(feature.get("latest_feature_date")) if feature.get("latest_feature_date") else None,
            "formula_count": calculations.get("formula_count"),
            "h3_predictions_written": calculations.get("h3_predictions_written"),
            "farm_predictions_written": calculations.get("farm_predictions_written"),
            "grid_values_written": calculations.get("grid_values_written"),
            "result_date": str(calculations.get("latest_result_date")) if calculations.get("latest_result_date") else None,
            "feature_job_id": str(feature.get("pipeline_job_id")) if feature.get("pipeline_job_id") else None,
            "calculation_job_id": str(calculations.get("pipeline_job_id")) if calculations.get("pipeline_job_id") else None,
        }
    return {
        key: value
        for key, value in result.items()
        if isinstance(value, (str, int, float, bool)) or value is None
    }


def run_latest_analysis(
    farm_id: UUID,
    payload: Any,
    *,
    job_id: UUID | str | None = None,
) -> dict[str, Any]:
    """Run the one canonical farm-to-intelligence workflow.

    The lower-level stage functions remain available for diagnostics and
    backfills.  This function is the only normal path: it owns ordering,
    stage status, fault isolation, and the final farmer-visible result.
    """

    # Local imports avoid the existing environment_service -> service import
    # cycle while keeping the orchestration boundary in this module.
    from services.analytics_query_service.app.feature_engine.service import (
        FeatureEngineError,
        materialize_intelligence,
    )
    from services.hot_stream_orchestrator_service.app.environment_schemas import (
        DEFAULT_ENVIRONMENT_DATASETS,
        EnvironmentRefreshRequest,
    )
    from services.hot_stream_orchestrator_service.app.environment_service import (
        materialize_environment,
    )

    if job_id is None:
        job, already_running = get_or_create_active_latest_analysis_job(
            farm_id=farm_id,
            metadata={
                "request": payload.model_dump() if hasattr(payload, "model_dump") else {},
                "analysis_mode": getattr(payload, "analysis_mode", "incremental_latest"),
                "analysis_status": "queued",
            },
        )
        if already_running:
            return {
                "farm_id": str(farm_id),
                "job_id": str(job["job_id"]),
                "status": "already_running",
                "current_stage": job.get("current_stage"),
            }
        job_id = job["job_id"]

    job_id = str(job_id)
    analysis_run = create_analysis_run(
        farm_id,
        pipeline_job_id=job_id,
        run_mode=getattr(payload, "analysis_mode", "incremental_latest"),
        requested_start_date=getattr(payload, "start_date", None),
        requested_end_date=getattr(payload, "end_date", None),
    )
    stages: list[dict[str, Any]] = []
    request_metadata = payload.model_dump() if hasattr(payload, "model_dump") else {}
    request_metadata.setdefault("analysis_mode", getattr(payload, "analysis_mode", "incremental_latest"))

    def checkpoint(name: str, status: str, result: Any = None, error: Exception | None = None) -> None:
        row: dict[str, Any] = {
            "name": name,
            "status": status,
            "details": _latest_analysis_stage_details(name, result),
        }
        if error is not None:
            row["code"] = getattr(error, "code", "UNEXPECTED_ERROR")
            row["message"] = str(error)
        existing = next((item for item in reversed(stages) if item["name"] == name), None)
        if existing is not None and existing.get("status") == "running":
            existing.update(row)
            row = existing
        else:
            stages.append(row)
        update_pipeline_job_stage(
            job_id,
            stage=name,
            status="running",
            metadata={
                "request": request_metadata,
                "stages": stages,
                "analysis_status": "running",
            },
        )

    def run_required(name: str, operation):
        checkpoint(name, "running")
        try:
            result = operation()
            if isinstance(result, dict) and result.get("status") == "failed":
                raise HotStreamOrchestratorError(
                    result.get("message") or f"Required stage '{name}' did not complete successfully.",
                    code=result.get("code") or f"{name.upper()}_INCOMPLETE",
                    status_code=502,
                )
            stage_status = "completed_with_warnings" if (
                isinstance(result, dict)
                and (
                    result.get("warnings")
                    or result.get("status") in {"partial", "completed_with_warnings"}
                )
            ) else "succeeded"
            checkpoint(name, stage_status, result)
            return result
        except Exception as exc:
            checkpoint(name, "failed", error=exc)
            raise

    def update_environment_progress(dataset_rows: list[dict[str, Any]], current_dataset: str | None) -> None:
        environment_stage = next((item for item in stages if item["name"] == "environment_datasets"), None)
        if environment_stage is None:
            return
        environment_stage["details"] = {
            "datasets": [
                {
                    "dataset_key": row.get("dataset_key"),
                    "status": row.get("status"),
                    "source_items_found": row.get("source_items_found", 0),
                    "source_items_processed": row.get("source_items_processed", 0),
                    "postgres_rows_written": row.get("postgres_rows_written", 0),
                    "parquet_rows_written": row.get("parquet_rows_written", 0),
                    "reason_type": row.get("reason_type"),
                    "reason_code": row.get("reason_code"),
                    "accepted_source_item": row.get("accepted_source_item"),
                    "candidate_rejections": row.get("candidate_rejections") or [],
                    "message": row.get("message"),
                }
                for row in dataset_rows
            ],
            "current_dataset": current_dataset,
        }
        update_pipeline_job_stage(
            job_id,
            stage="environment_datasets",
            status="running",
            metadata={"request": request_metadata, "stages": stages, "analysis_status": "running"},
        )

    try:
        run_required("farm_ready", lambda: ensure_farm_analysis_ready(farm_id))

        environment_payload = EnvironmentRefreshRequest(
            start_date=_environment_refresh_start_date(payload),
            end_date=payload.end_date,
            dataset_keys=list(DEFAULT_ENVIRONMENT_DATASETS),
            max_items_per_dataset=payload.max_items_per_dataset,
            max_cloud_cover=payload.max_cloud_cover,
            force_refresh=payload.force_refresh,
            analysis_mode=getattr(payload, "analysis_mode", "incremental_latest"),
            dataset_options={
                "era5_land": {"use_full_window": True},
            } if payload.max_items_per_dataset > 31 else {},
        )
        # One mandatory environmental-observation stage contains Sentinel-2
        # and all other registered datasets. No source is silently skipped.
        run_required(
            "environment_datasets",
            lambda: materialize_environment(
                farm_id,
                environment_payload,
                progress_callback=update_environment_progress,
            ),
        )
        run_required(
            "sentinel2_history_backfill",
            lambda: ensure_sentinel2_history_for_intelligence(farm_id, payload),
        )
        run_required("trends", lambda: materialize_trends_for_farm(farm_id))

        update_pipeline_job_stage(
            job_id,
            stage="intelligence",
            status="running",
            metadata={
                "request": request_metadata,
                "stages": stages,
                "analysis_status": "running",
            },
        )
        # Build the display grid/crosswalk before intelligence so H3 formula
        # scores can be projected onto 10 m frontend cells in the same run.
        # If grid materialization is unavailable, intelligence still runs and
        # farm/H3 predictions are saved.
        try:
            grid_context = materialize_grid_for_farm(farm_id)
            grid_status = (
                "completed_with_warnings"
                if isinstance(grid_context, dict) and grid_context.get("status") == "failed"
                else "succeeded"
            )
            checkpoint("grid_context", grid_status, grid_context)
        except Exception as exc:
            checkpoint("grid_context", "completed_with_warnings", error=exc)

        # Grid materialization updates the job stage to ``grid_context``.
        # Explicitly checkpoint the next stage before entering the feature
        # engine so status polling reflects the work that is actually running.
        checkpoint("intelligence", "running")
        try:
            intelligence = materialize_intelligence(
                farm_id,
                start_date=date.fromisoformat(payload.start_date),
                end_date=date.fromisoformat(payload.end_date),
                latest_only=True,
                force_refresh=payload.force_refresh,
            )
            checkpoint("intelligence", "succeeded", intelligence)
        except FeatureEngineError as exc:
            checkpoint("intelligence", "failed", error=exc)
            fail_pipeline_job(
                job_id,
                error_code=exc.code,
                error_message=str(exc),
                metadata={"request": request_metadata, "stages": stages},
            )
            finish_analysis_run(job_id, status="failed", metadata={"stages": stages})
            return {
                "farm_id": str(farm_id),
                "job_id": job_id,
                "status": "failed",
                "stages": stages,
            }
        except Exception as exc:
            checkpoint("intelligence", "failed", error=exc)
            fail_pipeline_job(
                job_id,
                error_code="INTELLIGENCE_FAILED",
                error_message=str(exc),
                metadata={"request": request_metadata, "stages": stages},
            )
            finish_analysis_run(job_id, status="failed", metadata={"stages": stages})
            return {
                "farm_id": str(farm_id),
                "job_id": job_id,
                "status": "failed",
                "stages": stages,
            }

        failed_core = {
            row["name"]
            for row in stages
            if row["status"] == "failed"
            and row["name"] in {
                "farm_ready",
                "environment_datasets",
                "sentinel2_history_backfill",
                "trends",
                "grid_context",
                "intelligence",
            }
        }
        warning_stages = {
            row["name"]
            for row in stages
            if row["status"] in {"failed", "completed_with_warnings"}
        }
        final_status = "failed" if failed_core else (
            "completed_with_warnings" if warning_stages else "completed"
        )
        complete_pipeline_job(
            job_id,
            status="succeeded",
            metadata={
                "request": request_metadata,
                "stages": stages,
                "analysis_status": final_status,
            },
        )
        latest_result_date = None
        try:
            latest_result_date = str(
                ((intelligence.get("calculation_processing") or {}).get("latest_result_date"))
                or ""
            ) or None
        except Exception:
            latest_result_date = None
        finish_analysis_run(
            job_id,
            status=final_status,
            result_date=latest_result_date,
            metadata={"stages": stages, "analysis_status": final_status},
        )
        return {
            "farm_id": str(farm_id),
            "job_id": job_id,
            "status": final_status,
            "stages": stages,
        }
    except Exception as exc:
        fail_pipeline_job(
            job_id,
            error_code=getattr(exc, "code", "LATEST_ANALYSIS_FAILED"),
            error_message=str(exc),
            metadata={"request": request_metadata, "stages": stages},
        )
        finish_analysis_run(
            job_id,
            status="failed",
            metadata={"request": request_metadata, "stages": stages, "error": str(exc)},
        )
        return {
            "farm_id": str(farm_id),
            "job_id": job_id,
            "status": "failed",
            "stages": stages,
            "error": str(exc),
        }
