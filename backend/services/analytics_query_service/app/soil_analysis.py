from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from shared.db.postgres import engine
from services.analytics_query_service.app.feature_engine.repository import get_farm_context


PROPERTIES = ("phh2o", "soc", "nitrogen", "cec", "clay", "sand", "silt", "bdod")
UNITS = {"phh2o": "pH", "soc": "g/kg", "nitrogen": "g/kg", "cec": "cmolc/kg", "clay": "%", "sand": "%", "silt": "%", "bdod": "g/cm³"}


def _query(sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        with engine.connect() as conn:
            return [dict(row) for row in conn.execute(text(sql), params).mappings().all()]
    except SQLAlchemyError as exc:
        if "does not exist" in str(exc).lower():
            return []
        raise


def _execute(sql: str, params: dict[str, Any]) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql), params)


def _num(value: Any) -> float | None:
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def _score(value: float | None, low: float, high: float) -> float | None:
    if value is None or high <= low:
        return None
    return max(0.0, min(100.0, 100.0 * (1.0 - abs(value - (low + high) / 2) / ((high - low) / 2))))


def _aggregate(rows: list[dict[str, Any]]) -> dict[str, float]:
    grouped: dict[str, list[tuple[float, float]]] = {}
    for row in rows:
        value = _num(row.get("value"))
        if value is None or row.get("property_key") not in PROPERTIES:
            continue
        weight = max(0.05, _num(row.get("valid_fraction")) or 1.0)
        grouped.setdefault(row["property_key"], []).append((value, weight))
    return {key: sum(v * w for v, w in values) / sum(w for _, w in values) for key, values in grouped.items()}


def _issues(metrics: dict[str, float]) -> list[dict[str, str]]:
    checks = [
        ("phh2o", lambda x: x < 5.5 or x > 7.8, "pH is outside the broad productive range", "Apply a lab test and use a crop-appropriate liming or acidification plan."),
        ("soc", lambda x: x < 8, "Organic carbon is low", "Increase residue return, compost or well-tested organic amendments."),
        ("nitrogen", lambda x: x < 0.8, "Nitrogen support is low", "Confirm with a soil test before applying split nitrogen."),
        ("cec", lambda x: x < 8, "Cation exchange capacity is low", "Build organic matter and manage irrigation and nutrient timing carefully."),
        ("bdod", lambda x: x > 1.6, "Bulk density suggests compaction risk", "Check infiltration and consider shallow decompaction only where field evidence supports it."),
    ]
    return [{"key": key, "severity": "attention", "title": title, "action": action} for key, test, title, action in checks if key in metrics and test(metrics[key])]


def _recommendations(metrics: dict[str, float], profiles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    results = []
    for profile in profiles:
        ph = profile.get("ph_range") or [5.5, 7.5]
        targets = profile.get("nutrient_targets") or {}
        texture = profile.get("texture_targets") or {}
        components = []
        if "phh2o" in metrics:
            components.append(_score(metrics["phh2o"], float(ph[0]), float(ph[1])))
        for key in ("nitrogen", "soc", "cec"):
            if key in metrics and _num(targets.get(key)):
                components.append(max(0.0, min(100.0, 100 * metrics[key] / float(targets[key]))))
        if "clay" in metrics and _num(texture.get("clay_min")) and _num(texture.get("clay_max")):
            components.append(_score(metrics["clay"], float(texture["clay_min"]), float(texture["clay_max"])))
        if not components:
            continue
        score = round(sum(components) / len(components), 1)
        results.append({"crop_code": profile["crop_code"], "crop_name": profile["crop_name"], "suitability_percent": score, "confidence": round(min(0.95, 0.45 + 0.1 * len(components)), 2), "basis": "soil profile match; not a yield guarantee"})
    return sorted(results, key=lambda item: item["suitability_percent"], reverse=True)[:3]


def get_soil_grid_values(farm_id: UUID | str) -> list[dict[str, Any]]:
    """Project the soil nutrient-stress signal onto the existing display grid.

    This reuses the land grid/crosswalk created by the canonical farm analysis;
    it does not create a second grid or reprocess Sentinel-2 imagery.
    """
    rows = _query("""
        WITH soil_values AS (
            SELECT c.grid_cell_id, c.overlap_ratio, f.property_key,
                   SUM(f.value * COALESCE(f.valid_fraction, 1)) /
                     NULLIF(SUM(COALESCE(f.valid_fraction, 1)), 0) AS value
            FROM public.farm_grid_h3_crosswalk c
            JOIN public.h3_soilgrids_features f
              ON f.farm_id = c.farm_id AND f.h3_index = c.h3_index
            WHERE c.farm_id = :farm_id
              AND f.property_key IN ('phh2o','soc','nitrogen','cec')
            GROUP BY c.grid_cell_id, c.overlap_ratio, f.property_key
        ), pivot AS (
            SELECT grid_cell_id,
                   MAX(value) FILTER (WHERE property_key = 'phh2o') AS phh2o,
                   MAX(value) FILTER (WHERE property_key = 'soc') AS soc,
                   MAX(value) FILTER (WHERE property_key = 'nitrogen') AS nitrogen,
                   MAX(value) FILTER (WHERE property_key = 'cec') AS cec
            FROM soil_values GROUP BY grid_cell_id
        )
        SELECT gc.grid_cell_id, gc.grid_row, gc.grid_col, gc.cell_polygon_geojson,
               p.phh2o, p.soc, p.nitrogen, p.cec
        FROM pivot p JOIN public.farm_grid_cells gc ON gc.grid_cell_id = p.grid_cell_id
        WHERE gc.farm_id = :farm_id
        ORDER BY gc.grid_row, gc.grid_col
    """, {"farm_id": str(farm_id)})
    result = []
    for row in rows:
        support = []
        for key, low, good in (("nitrogen", 0.3, 1.5), ("soc", 5, 20), ("cec", 5, 25)):
            value = _num(row.get(key))
            if value is not None:
                support.append(max(0.0, min(1.0, (value - low) / (good - low))))
        ph = _num(row.get("phh2o"))
        if ph is not None:
            support.append(max(0.0, min(1.0, 1 - abs(ph - 6.5) / 2.0)))
        risk = round(100 * (1 - sum(support) / len(support)), 1) if support else None
        item = dict(row)
        item["nutrient_stress_risk_score"] = risk
        item["calculations"] = {"nutrient_stress_risk": {"score": risk, "score_direction": "risk", "display_name": "Nutrient Stress Risk", "value_source": "soilgrids_v2"}}
        result.append(item)
    return result


def _historical_series(
    farm_id: UUID | str,
    start_date: date,
    end_date: date,
    baseline: dict[str, float],
) -> list[dict[str, Any]]:
    """Build a complete monthly series for the UI.

    SoilGrids values are static, so the temporal signal comes from the existing
    Sentinel-2 observations, rainfall and ERA5 soil-water/temperature records.
    The result is a stress-evidence series, not a claim that satellite imagery
    directly measures laboratory N, P or K.
    """
    optical = _query("""
        SELECT date_trunc('month', snapshot_date)::date AS month,
               AVG(ndvi) AS ndvi, AVG(ndmi) AS ndmi,
               COUNT(DISTINCT snapshot_date) AS observation_days
        FROM public.h3_sentinel2_features
        WHERE farm_id = :farm_id AND snapshot_date BETWEEN :start_date AND :end_date
        GROUP BY 1 ORDER BY 1
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    weather = _query("""
        SELECT date_trunc('month', observation_date)::date AS month,
               SUM(COALESCE(precipitation_mm, 0)) AS rainfall_mm
        FROM public.farm_weather_observations
        WHERE farm_id = :farm_id AND observation_date BETWEEN :start_date AND :end_date
        GROUP BY 1
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    reanalysis = _query("""
        SELECT date_trunc('month', observation_date)::date AS month,
               AVG(temperature_mean_c) AS temperature_mean_c,
               AVG(soil_water_0_7) AS soil_water_0_7
        FROM public.farm_reanalysis_daily
        WHERE farm_id = :farm_id AND observation_date BETWEEN :start_date AND :end_date
        GROUP BY 1
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    by_month: dict[str, dict[str, Any]] = {}
    for source in (optical, weather, reanalysis):
        for row in source:
            by_month.setdefault(str(row["month"]), {}).update(dict(row))
    first_month = date(start_date.year, start_date.month, 1)
    last_month = date(end_date.year, end_date.month, 1)
    month = first_month
    output = []
    base_support = []
    for key, low, good in (("nitrogen", 0.3, 1.5), ("soc", 5, 20), ("cec", 5, 25)):
        if baseline.get(key) is not None:
            base_support.append(max(0.0, min(1.0, (baseline[key] - low) / (good - low))))
    if baseline.get("phh2o") is not None:
        base_support.append(max(0.0, min(1.0, 1 - abs(baseline["phh2o"] - 6.5) / 2.0)))
    base_risk = 100 * (1 - sum(base_support) / len(base_support)) if base_support else None
    while month <= last_month:
        row = by_month.get(month.isoformat(), {})
        ndvi = _num(row.get("ndvi"))
        ndmi = _num(row.get("ndmi"))
        vegetation_penalty = 0 if ndvi is None else max(0.0, min(25.0, (0.45 - ndvi) * 55))
        moisture_penalty = 0 if ndmi is None else max(0.0, min(10.0, (-0.1 - ndmi) * 25))
        output.append({
            "month": month.isoformat(),
            "phh2o": baseline.get("phh2o"), "soc": baseline.get("soc"),
            "nitrogen": baseline.get("nitrogen"), "cec": baseline.get("cec"),
            "nutrient_stress_risk": round(min(100.0, max(0.0, (base_risk or 0) + vegetation_penalty + moisture_penalty)), 1) if base_risk is not None else None,
            "ndvi": ndvi, "ndmi": ndmi,
            "rainfall_mm": _num(row.get("rainfall_mm")) or 0,
            "temperature_mean_c": _num(row.get("temperature_mean_c")),
            "soil_water_0_7": _num(row.get("soil_water_0_7")),
            "observation_days": int(row.get("observation_days") or 0),
        })
        month = date(month.year + (month.month // 12), (month.month % 12) + 1, 1)
    return output


def _actual_nutrient_history(farm_id: UUID | str, start_date: date, end_date: date) -> list[dict[str, Any]]:
    """Return measured/mapped nutrient observations only.

    No satellite-derived stress score is substituted for a nutrient value. A
    missing month is intentionally returned as a gap in the farmer graph.
    """
    rows = _query("""
        SELECT date_trunc('month', observed_at)::date AS month,
               property_key, AVG(value) AS value,
               MIN(depth_top_cm) AS depth_top_cm,
               MAX(depth_bottom_cm) AS depth_bottom_cm,
               MAX(unit) AS unit,
               COUNT(*) AS observation_count,
               MAX(source) AS source
        FROM public.soil_analysis_observations
        WHERE farm_id = :farm_id AND observed_at BETWEEN :start_date AND :end_date
          AND property_key IN ('phh2o','nitrogen','soc','cec','clay','sand','silt','bdod')
        GROUP BY 1, property_key
        ORDER BY 1, property_key
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    by_month: dict[str, dict[str, Any]] = {}
    for row in rows:
        month = str(row["month"])
        item = by_month.setdefault(month, {"month": month, "observed_properties": 0})
        item[row["property_key"]] = row["value"]
        item[f"{row['property_key']}_unit"] = row["unit"]
        item[f"{row['property_key']}_source"] = row["source"]
        item["observed_properties"] += 1
    return list(by_month.values())


def _depth_profile(farm_id: UUID | str) -> list[dict[str, Any]]:
    mapped = _query("""
        SELECT property_key, depth_top_cm, depth_bottom_cm,
               AVG(value) AS value, MAX(unit) AS unit,
               'SOILGRIDS' AS source
        FROM public.h3_soilgrids_features
        WHERE farm_id = :farm_id
          AND property_key IN ('phh2o','nitrogen','soc','cec','clay','sand','silt','bdod')
        GROUP BY property_key, depth_top_cm, depth_bottom_cm
        ORDER BY property_key, depth_top_cm
    """, {"farm_id": str(farm_id)})
    lab = _query("""
        SELECT DISTINCT ON (property_key, depth_top_cm, depth_bottom_cm)
               property_key, depth_top_cm, depth_bottom_cm, value, unit,
               source
        FROM public.soil_analysis_observations
        WHERE farm_id = :farm_id AND source = 'LAB_REPORT'
        ORDER BY property_key, depth_top_cm, depth_bottom_cm, observed_at DESC, created_at DESC
    """, {"farm_id": str(farm_id)})
    by_key = {(row["property_key"], row["depth_top_cm"], row["depth_bottom_cm"]): row for row in mapped}
    for row in lab:
        by_key[(row["property_key"], row["depth_top_cm"], row["depth_bottom_cm"])] = row
    return list(by_key.values())


def run_soil_analysis(farm_id: UUID | str, start_date: date, end_date: date) -> dict[str, Any]:
    farm = get_farm_context(farm_id)
    if not farm:
        raise ValueError("Farm not found")
    crop_code = farm.get("crop_code") or None
    scope = "CROP" if crop_code else "LAND"
    mapped = _query("""
        SELECT property_key, value, valid_fraction, depth_top_cm, depth_bottom_cm, unit, source_datetime
        FROM public.h3_soilgrids_features
        WHERE farm_id = :farm_id AND property_key = ANY(:properties)
        ORDER BY source_datetime DESC NULLS LAST
    """, {"farm_id": str(farm_id), "properties": list(PROPERTIES)})
    metrics = _aggregate(mapped)
    observed = end_date
    for key, value in metrics.items():
        _execute("""
            INSERT INTO public.soil_analysis_observations
                (farm_id, observed_at, property_key, depth_top_cm, depth_bottom_cm, value, unit, source, confidence, metadata)
            VALUES (:farm_id, :observed_at, :property_key, 0, 30, :value, :unit, 'SOILGRIDS', 0.6, '{}'::jsonb)
            ON CONFLICT (farm_id, observed_at, property_key, depth_top_cm, depth_bottom_cm, source)
            DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit
        """, {"farm_id": str(farm_id), "observed_at": observed, "property_key": key, "value": value, "unit": UNITS.get(key)})
    reports = _query("SELECT extracted_values FROM public.soil_analysis_reports WHERE farm_id = :farm_id AND status = 'PARSED' ORDER BY report_date DESC NULLS LAST, created_at DESC LIMIT 1", {"farm_id": str(farm_id)})
    report_values = reports[0].get("extracted_values") if reports else []
    for item in report_values or []:
        if item.get("property_key") in PROPERTIES and _num(item.get("value")) is not None:
            metrics[item["property_key"]] = float(item["value"])
    history = _query("""
        SELECT observed_at, property_key, value, unit, source
        FROM public.soil_analysis_observations
        WHERE farm_id = :farm_id AND observed_at BETWEEN :start_date AND :end_date
        ORDER BY observed_at, property_key
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    environment = _query("""
        SELECT date_trunc('month', observation_date)::date AS month,
               SUM(COALESCE(precipitation_mm, 0)) AS rainfall_mm
        FROM public.farm_weather_observations
        WHERE farm_id = :farm_id AND observation_date BETWEEN :start_date AND :end_date
        GROUP BY 1 ORDER BY 1
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    reanalysis = _query("""
        SELECT date_trunc('month', observation_date)::date AS month,
               AVG(temperature_mean_c) AS temperature_mean_c,
               AVG(soil_water_0_7) AS soil_water_0_7,
               AVG(soil_water_7_28) AS soil_water_7_28
        FROM public.farm_reanalysis_daily
        WHERE farm_id = :farm_id AND observation_date BETWEEN :start_date AND :end_date
        GROUP BY 1 ORDER BY 1
    """, {"farm_id": str(farm_id), "start_date": start_date, "end_date": end_date})
    environment_by_month = {str(row["month"]): dict(row) for row in environment}
    for row in reanalysis:
        environment_by_month.setdefault(str(row["month"]), {}).update(dict(row))
    profiles = _query("SELECT * FROM public.soil_crop_suitability_profiles WHERE is_active = TRUE ORDER BY crop_name", {})
    actual_history = _actual_nutrient_history(farm_id, start_date, end_date)
    actual_by_month = {row["month"]: row for row in actual_history}
    monthly_history = []
    month = date(start_date.year, start_date.month, 1)
    last_month = date(end_date.year, end_date.month, 1)
    while month <= last_month:
        month_key = month.isoformat()
        item = {"month": month_key}
        item.update(actual_by_month.get(month_key, {}))
        item.update(environment_by_month.get(month_key, {}))
        monthly_history.append(item)
        month = date(month.year + (month.month // 12), (month.month % 12) + 1, 1)
    result = {
        "farm_id": str(farm_id), "scope": scope, "crop_assigned": bool(crop_code), "crop_code": crop_code,
        "crop_name": farm.get("crop_name"), "start_date": start_date.isoformat(), "end_date": end_date.isoformat(),
        "formula_version": "soil-analysis-v1", "metrics": [{"key": key, "value": round(value, 3), "unit": UNITS.get(key)} for key, value in metrics.items()],
        "issues": _issues(metrics), "crop_recommendations": _recommendations(metrics, profiles),
        "historical": monthly_history, "historical_observations": history,
        "depth_profile": _depth_profile(farm_id),
        "environmental_history": [
            {
                "month": row["month"],
                "rainfall_mm": row.get("rainfall_mm", 0),
                "temperature_mean_c": row.get("temperature_mean_c"),
                "soil_water_0_7": row.get("soil_water_0_7"),
            }
            for row in monthly_history
        ],
        "environmental_correlations": list(environment_by_month.values()),
        "soil_grid": get_soil_grid_values(farm_id),
        "data_quality": {"soilgrids_rows": len(mapped), "report_override": bool(report_values), "historical_note": "Mapped soil is quasi-static; temporal movement appears after new samples or reports."},
        "disclaimer": "Crop percentages are deterministic soil suitability scores, not guaranteed yield or success probabilities.",
    }
    _execute("INSERT INTO public.soil_analysis_runs (farm_id, scope, crop_code, start_date, end_date, status, summary) VALUES (:farm_id, :scope, :crop_code, :start_date, :end_date, 'COMPLETED', CAST(:summary AS jsonb))", {"farm_id": str(farm_id), "scope": scope, "crop_code": crop_code, "start_date": start_date, "end_date": end_date, "summary": __import__('json').dumps(result, default=str)})
    return result

