from __future__ import annotations

import asyncio

import httpx
from fastapi import Request
from fastapi.responses import Response

from shared.config.settings import settings


class GatewayProxyError(RuntimeError):
    pass


UPSTREAM_CLIENT_STATE_KEY = "upstream_http_client"


ROUTE_TARGETS = {
    "auth": settings.auth_service_url,
    "location": settings.district_boundary_service_url,
    "h3": settings.boundary_index_service_url,
    "profiles": settings.profile_service_url,
    "fpo-portal": settings.fpo_management_service_url,
    # New FPO owner APIs use /api/fpo/me/... while legacy portal APIs use
    # /api/fpo-portal/.... Both are owned by the same service.
    "fpo": settings.fpo_management_service_url,
    "admin-fpo": settings.fpo_management_service_url,
    "admin-profiles": settings.profile_service_url,
    # Farmer/FPO consent endpoints are owned by FPO Management Service.
    # Keep the public prefix aligned with the domain API contract.
    "farmer": settings.fpo_management_service_url,
    "fpos": settings.farm_registry_service_url,
    "farmers": settings.farm_registry_service_url,
    "farms": settings.farm_registry_service_url,
    "stac": settings.stac_catalog_service_url,
    "raster": settings.raster_processor_service_url,
    "lakehouse": settings.lakehouse_writer_service_url,
    "hot-stream": settings.hot_stream_orchestrator_service_url,
    "farm-analysis": settings.hot_stream_orchestrator_service_url,
    "analytics": settings.analytics_query_service_url,
    "observability": settings.observability_service_url,
    "crop-observations": settings.crop_observation_service_url,
    "historical-acquisition": settings.ml_acquisition_service_url,
    "lakehouse-inventory": settings.ml_acquisition_service_url,
    "scientific-standardization": settings.ml_acquisition_service_url,
}

HEALTH_ROUTE_TARGETS = {
    "auth": settings.auth_service_url,
    "location": settings.district_boundary_service_url,
    "registry": settings.farm_registry_service_url,
    "profile": settings.profile_service_url,
    "fpo-portal": settings.fpo_management_service_url,
    "boundary": settings.boundary_index_service_url,
    "stac": settings.stac_catalog_service_url,
    "raster": settings.raster_processor_service_url,
    "lakehouse": settings.lakehouse_writer_service_url,
    "orchestrator": settings.hot_stream_orchestrator_service_url,
    "analytics": settings.analytics_query_service_url,
    "observability": settings.observability_service_url,
    "crop-observations": settings.crop_observation_service_url,
    "historical-acquisition": settings.ml_acquisition_service_url,
    "lakehouse-inventory": settings.ml_acquisition_service_url,
    "scientific-standardization": settings.ml_acquisition_service_url,
}


def get_route_targets() -> dict[str, str]:
    return ROUTE_TARGETS.copy()


def create_upstream_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=httpx.Timeout(
            settings.gateway_upstream_timeout_seconds,
            connect=settings.gateway_connect_timeout_seconds,
        ),
        limits=httpx.Limits(
            max_connections=settings.gateway_max_connections,
            max_keepalive_connections=(
                settings.gateway_max_keepalive_connections
            ),
            keepalive_expiry=settings.gateway_keepalive_expiry_seconds,
        ),
    )


def _get_upstream_client(request: Request) -> httpx.AsyncClient:
    client = getattr(request.app.state, UPSTREAM_CLIENT_STATE_KEY, None)
    if client is None or client.is_closed:
        raise GatewayProxyError("Gateway upstream client is not available")
    return client


def _build_target_url(prefix: str, rest_path: str, query_string: bytes) -> str:
    base_url = ROUTE_TARGETS.get(prefix)

    if not base_url:
        raise GatewayProxyError(f"Unsupported gateway route: {prefix}")

    # FPO profile editing/readiness APIs are owned by Profile Service even
    # though their public URL is under /api/fpo for the FPO-facing contract.
    # Keep the broader /api/fpo/* namespace routed to FPO Management.
    if prefix == "fpo" and rest_path.startswith("me/profile"):
        base_url = settings.profile_service_url

    clean_base = base_url.rstrip("/")

    # Public gateway path:
    # /api/auth/login
    #
    # Internal service path:
    # /v1/auth/login
    #
    # So we map:
    # /api/{prefix}/{rest_path} -> /v1/{prefix}/{rest_path}
    if prefix == "location":
        location_aliases = {
            "states": "/v1/states",
            "districts": "/v1/districts",
            "blocks": "/v1/blocks",
            "validate": "/v1/location/validate",
            "location/validate": "/v1/location/validate",
            "location/stats": "/v1/location/stats",
            "resolve-link": "/v1/location/resolve-link",
            "location/resolve-link": "/v1/location/resolve-link",
        }
        target_path = location_aliases.get(rest_path, "/v1/location")
    elif prefix == "fpo":
        # /api/fpo/me/... -> http://fpo-management/v1/fpo/me/...
        target_path = f"/v1/fpo/{rest_path}" if rest_path else "/v1/fpo"
    elif prefix == "admin-fpo":
        target_path = f"/v1/admin/fpo/{rest_path}" if rest_path else "/v1/admin/fpo"
    elif prefix == "admin-profiles":
        target_path = f"/v1/admin/fpo/{rest_path}" if rest_path else "/v1/admin/fpo"
    else:
        target_path = f"/v1/{prefix}"
        if rest_path:
            target_path += f"/{rest_path}"

    target_url = f"{clean_base}{target_path}"

    if query_string:
        target_url += f"?{query_string.decode('utf-8')}"

    return target_url


def _build_health_target_url(service_name: str, check: str) -> str:
    base_url = HEALTH_ROUTE_TARGETS.get(service_name)
    if not base_url:
        raise GatewayProxyError(f"Unsupported gateway health route: {service_name}")
    if check not in {"live", "ready"}:
        raise GatewayProxyError(f"Unsupported gateway health check: {check}")
    return f"{base_url.rstrip('/')}/health/{check}"


def _response_from_upstream(upstream_response: httpx.Response) -> Response:
    response = Response(
        content=upstream_response.content,
        status_code=upstream_response.status_code,
        media_type=upstream_response.headers.get("content-type"),
    )

    excluded_headers = {
        "content-encoding",
        "transfer-encoding",
        "connection",
        "content-length",
    }

    for key, value in upstream_response.headers.multi_items():
        if key.lower() in excluded_headers:
            continue
        response.headers.append(key, value)

    return response


async def _proxy_request(
    target_url: str,
    request: Request,
    *,
    method: str | None = None,
    service_context: dict[str, str] | None = None,
) -> Response:
    body = await request.body()

    excluded_headers = {
        "host",
        "content-length",
        "connection",
        "x-ml-service-key",
        "x-ml-actor-id",
        "x-ml-actor-role",
    }

    headers: dict[str, str] = {
        key: value
        for key, value in request.headers.items()
        if key.lower() not in excluded_headers
    }

    if service_context is not None:
        # Backend 2 receives only the gateway identity/context, never the browser's
        # bearer token or session cookies.
        headers.pop("authorization", None)
        headers.pop("cookie", None)
        headers.pop("x-csrf-token", None)
        if not settings.ml_service_key:
            raise GatewayProxyError("ML service authentication is not configured")
        headers.update(
            {
                "X-ML-Service-Key": settings.ml_service_key,
                "X-ML-Actor-ID": service_context["user_id"],
                "X-ML-Actor-Role": service_context["role"],
            }
        )

    client = _get_upstream_client(request)
    request_method = method or request.method
    request_content = body if request_method != "GET" else None
    last_error: httpx.RequestError | None = None
    for attempt in range(3):
        try:
            upstream_response = await client.request(
                method=request_method,
                url=target_url,
                headers=headers,
                content=request_content,
            )
            break
        except httpx.RequestError as exc:
            last_error = exc
            if attempt == 2:
                raise GatewayProxyError(f"Failed to reach upstream service: {exc}") from exc
            await asyncio.sleep(0.15 * (attempt + 1))
    else:
        raise GatewayProxyError(f"Failed to reach upstream service: {last_error}") from last_error

    return _response_from_upstream(upstream_response)


async def proxy_health_request(service_name: str, check: str, request: Request) -> Response:
    target_url = _build_health_target_url(service_name=service_name, check=check)
    return await _proxy_request(target_url, request, method="GET")


async def proxy_request(
    prefix: str,
    rest_path: str,
    request: Request,
    service_context: dict[str, str] | None = None,
) -> Response:
    target_url = _build_target_url(
        prefix=prefix,
        rest_path=rest_path,
        query_string=request.scope.get("query_string", b""),
    )
    return await _proxy_request(target_url, request, service_context=service_context)
