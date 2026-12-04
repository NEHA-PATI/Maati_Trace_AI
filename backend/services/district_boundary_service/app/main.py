from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

from shared.config.settings import settings
from shared.logging.json_logging import configure_json_logging
from shared.schemas.health import HealthResponse
from services.district_boundary_service.app.location_repository import (
    get_service_stats,
    list_blocks_by_district,
    list_districts,
    list_states,
    validate_location,
    resolve_google_maps_link,
)
from services.district_boundary_service.app.schemas import (
    BlockResponse,
    DistrictResponse,
    LocationValidateRequest,
    LocationValidateResponse,
    ServiceStatsResponse,
    LocationLinkResolveRequest,
    LocationLinkResolveResponse,
    StateResponse,
)

SERVICE_NAME = "district_boundary_service"

configure_json_logging(SERVICE_NAME)

app = FastAPI(
    title="District Boundary Service",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health/live", response_model=HealthResponse)
def live():
    return HealthResponse(
        service=SERVICE_NAME,
        status="live",
        environment=settings.app_env,
    )


@app.get("/health/ready", response_model=HealthResponse)
def ready():
    return HealthResponse(
        service=SERVICE_NAME,
        status="ready",
        environment=settings.app_env,
    )


@app.get("/v1/location/stats", response_model=ServiceStatsResponse)
def stats():
    return get_service_stats()


@app.get("/v1/states", response_model=list[StateResponse])
def get_states():
    return list_states()


@app.get("/v1/districts", response_model=list[DistrictResponse])
def get_districts(
    state_name: str = Query(default="Odisha", min_length=2, max_length=100),
):
    return list_districts(state_name=state_name)


@app.get("/v1/blocks", response_model=list[BlockResponse])
def get_blocks(
    district_name: str = Query(..., min_length=2, max_length=100),
    state_name: str = Query(default="Odisha", min_length=2, max_length=100),
):
    return list_blocks_by_district(
        district_name=district_name,
        state_name=state_name,
    )


@app.post("/v1/location/resolve-link", response_model=LocationLinkResolveResponse)
def resolve_link(payload: LocationLinkResolveRequest):
    try:
        return resolve_google_maps_link(payload.url)
    except ValueError as exc:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/location/validate", response_model=LocationValidateResponse)
def validate_location_endpoint(payload: LocationValidateRequest):
    return validate_location(
        state_name=payload.state_name,
        district_name=payload.district_name,
        block_name=payload.block_name,
        block_code=payload.block_code,
    )
