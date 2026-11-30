from datetime import date, timedelta
from uuid import UUID
from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field

from services.analytics_query_service.app.soil_analysis import get_soil_grid_values, run_soil_analysis
from services.analytics_query_service.app.feature_engine.routes import _admin
from shared.db.postgres import engine
from sqlalchemy import text

router = APIRouter()

class SoilAnalysisRequest(BaseModel):
    start_date: date | None = None
    end_date: date | None = None
    days: int = Field(default=365, ge=30, le=1095)

class SoilReportValue(BaseModel):
    property_key: str
    value: float
    unit: str | None = None
    depth_top_cm: float | None = None
    depth_bottom_cm: float | None = None

class SoilReportRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    mime_type: str | None = None
    report_date: date | None = None
    values: list[SoilReportValue] = Field(default_factory=list, max_length=100)

def _window(payload: SoilAnalysisRequest):
    end = payload.end_date or date.today()
    start = payload.start_date or (end - timedelta(days=payload.days))
    if start > end:
        raise HTTPException(422, "start_date must be before end_date")
    return start, end

@router.get("/v1/analytics/farms/{farm_id}/soil-analysis")
def get_soil_analysis(farm_id: UUID, days: int = Query(365, ge=30, le=1095)):
    end = date.today()
    try:
        return run_soil_analysis(farm_id, end - timedelta(days=days), end)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc

@router.post("/v1/analytics/farms/{farm_id}/soil-analysis/materialize")
def materialize_soil_analysis(farm_id: UUID, payload: SoilAnalysisRequest):
    start, end = _window(payload)
    try:
        return run_soil_analysis(farm_id, start, end)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc

@router.get("/v1/analytics/farms/{farm_id}/soil-analysis/grid")
def soil_analysis_grid(farm_id: UUID):
    return {"farm_id": str(farm_id), "items": get_soil_grid_values(farm_id)}

@router.post("/v1/analytics/farms/{farm_id}/soil-analysis/reports")
def upload_soil_report(farm_id: UUID, payload: SoilReportRequest):
    if any(item.property_key not in {"phh2o", "soc", "nitrogen", "cec", "clay", "sand", "silt", "bdod"} for item in payload.values):
        raise HTTPException(422, "Unsupported soil property")
    status = "PARSED" if payload.values else "PENDING_REVIEW"
    with engine.begin() as conn:
        conn.execute(text("""INSERT INTO public.soil_analysis_reports (farm_id, filename, mime_type, report_date, status, extracted_values) VALUES (:farm_id, :filename, :mime_type, :report_date, :status, CAST(:values AS jsonb))"""), {"farm_id": str(farm_id), "filename": payload.filename, "mime_type": payload.mime_type, "report_date": payload.report_date, "status": status, "values": __import__('json').dumps([item.model_dump() for item in payload.values])})
        if payload.values:
            conn.execute(text("""
                INSERT INTO public.soil_analysis_observations
                    (farm_id, observed_at, property_key, depth_top_cm, depth_bottom_cm, value, unit, source, confidence, metadata)
                VALUES (:farm_id, :observed_at, :property_key, :depth_top_cm, :depth_bottom_cm,
                        :value, :unit, 'LAB_REPORT', 0.95, CAST(:metadata AS jsonb))
                ON CONFLICT (farm_id, observed_at, property_key, depth_top_cm, depth_bottom_cm, source)
                DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit,
                              confidence = EXCLUDED.confidence, metadata = EXCLUDED.metadata
            """), [{"farm_id": str(farm_id), "observed_at": payload.report_date or date.today(), "property_key": item.property_key, "depth_top_cm": item.depth_top_cm or 0, "depth_bottom_cm": item.depth_bottom_cm or 30, "value": item.value, "unit": item.unit, "metadata": __import__('json').dumps({"filename": payload.filename, "mime_type": payload.mime_type})} for item in payload.values])
    end = date.today()
    return {"status": status, "analysis": run_soil_analysis(farm_id, end - timedelta(days=365), end)}

@router.get("/v1/analytics/admin/soil-crop-profiles")
def list_soil_profiles(authorization: str | None = Header(default=None, alias="Authorization")):
    _admin(authorization)
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM public.soil_crop_suitability_profiles ORDER BY crop_name")).mappings().all()
    return {"items": [dict(row) for row in rows]}

@router.put("/v1/analytics/admin/soil-crop-profiles/{crop_code}")
def update_soil_profile(crop_code: str, payload: dict, authorization: str | None = Header(default=None, alias="Authorization")):
    _admin(authorization)
    allowed = {"crop_name", "ph_range", "nutrient_targets", "texture_targets", "weights", "is_active"}
    values = {key: value for key, value in payload.items() if key in allowed}
    if not values:
        raise HTTPException(422, "No editable fields supplied")
    assignments = []
    params = {"crop_code": crop_code}
    for index, (key, value) in enumerate(values.items()):
        param = f"value_{index}"
        assignments.append(f"{key} = :{param}" + ("::jsonb" if key in {"ph_range", "nutrient_targets", "texture_targets", "weights"} else ""))
        params[param] = __import__('json').dumps(value) if key in {"ph_range", "nutrient_targets", "texture_targets", "weights"} else value
    with engine.begin() as conn:
        conn.execute(text(f"UPDATE public.soil_crop_suitability_profiles SET {', '.join(assignments)}, updated_at = now() WHERE crop_code = :crop_code"), params)
    return {"status": "updated", "crop_code": crop_code}
