import logging
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import get_settings
from app.core.constants import ORS_PROFILES, OSRM_PROFILES, TravelCategory

logger = logging.getLogger(__name__)


class RoutingServiceError(RuntimeError):
    """Base error for real routing provider failures."""


class RoutingNotConfiguredError(RoutingServiceError):
    """Raised when no real routing provider credentials are configured."""


class UnsupportedProfileError(RoutingServiceError):
    """Raised when the configured provider does not genuinely support a travel category."""


def get_provider_profile_support() -> Dict[str, Any]:
    """Return honest capability matrix for the currently configured routing provider."""
    settings = get_settings()
    provider = settings.ROUTING_PROVIDER.lower().strip()
    if provider == "openrouteservice":
        supported_map = ORS_PROFILES
    elif provider == "osrm":
        supported_map = OSRM_PROFILES
    else:
        supported_map = {}

    capabilities = {}
    for category in TravelCategory:
        profile = supported_map.get(category)
        capabilities[category.value] = {
            "supported": profile is not None,
            "provider_profile": profile,
            "reason": (
                None
                if profile is not None
                else (
                    f"The configured routing provider ({provider}) does not supply a dedicated "
                    f"routing profile for '{category.value}'. CAMPA WALK does not silently "
                    "substitute another vehicle profile."
                )
            ),
        }
    return {
        "provider": provider,
        "configured": settings.is_routing_configured,
        "profiles": capabilities,
    }


async def geocode_place(query: str, limit: int = 5) -> List[Dict[str, Any]]:
    """Query OpenStreetMap Nominatim for real location results."""
    settings = get_settings()
    url = f"{settings.GEOCODING_BASE_URL.rstrip('/')}/search"
    params = {
        "q": query,
        "format": "jsonv2",
        "addressdetails": 1,
        "limit": limit,
    }
    headers = {"User-Agent": settings.GEOCODING_USER_AGENT}

    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.get(url, params=params, headers=headers)
    except httpx.RequestError as exc:
        logger.warning("Geocoding request error: %s", exc)
        raise RoutingServiceError(
            "Unable to reach OpenStreetMap geocoding service right now. Please try again or pin a location manually."
        ) from exc

    if response.status_code != 200:
        raise RoutingServiceError(
            f"Geocoding service returned HTTP {response.status_code}. Please try again later."
        )

    payload = response.json()
    results: List[Dict[str, Any]] = []
    for item in payload:
        try:
            results.append(
                {
                    "display_name": item.get("display_name", ""),
                    "lat": float(item["lat"]),
                    "lng": float(item["lon"]),
                    "type": item.get("type"),
                    "category": item.get("category"),
                }
            )
        except (KeyError, TypeError, ValueError):
            continue
    return results


async def fetch_routes(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_category: TravelCategory,
) -> Dict[str, Any]:
    """Fetch genuine routes from the configured routing provider. Never fabricates routes."""
    settings = get_settings()
    provider = settings.ROUTING_PROVIDER.lower().strip()

    if not settings.is_routing_configured:
        raise RoutingNotConfiguredError(
            f"Routing provider '{provider}' is not configured. Set the required API credentials "
            "in backend/.env (for OpenRouteService, set OPENROUTESERVICE_API_KEY) to retrieve live routes."
        )

    if provider == "openrouteservice":
        return await _fetch_ors_routes(origin_lat, origin_lng, dest_lat, dest_lng, travel_category)
    if provider == "osrm":
        return await _fetch_osrm_routes(origin_lat, origin_lng, dest_lat, dest_lng, travel_category)

    raise RoutingNotConfiguredError(
        f"Unsupported ROUTING_PROVIDER '{provider}'. Expected 'openrouteservice' or 'osrm'."
    )


async def _fetch_ors_routes(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_category: TravelCategory,
) -> Dict[str, Any]:
    profile = ORS_PROFILES.get(travel_category)
    if not profile:
        raise UnsupportedProfileError(
            f"OpenRouteService does not provide a dedicated routing profile for "
            f"'{travel_category.value}'. Select another supported category or configure a provider "
            "that natively supports this mode. CAMPA WALK refuses to substitute an inaccurate route."
        )

    settings = get_settings()
    url = f"{settings.ROUTING_BASE_URL.rstrip('/')}/directions/{profile}/geojson"
    headers = {
        "Authorization": settings.OPENROUTESERVICE_API_KEY.strip(),
        "Content-Type": "application/json",
    }
    body: Dict[str, Any] = {
        "coordinates": [
            [origin_lng, origin_lat],
            [dest_lng, dest_lat],
        ],
        "alternative_routes": {
            "target_count": 3,
            "share_factor": 0.6,
            "weight_factor": 1.4,
        },
        "instructions": False,
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(url, json=body, headers=headers)
            # If alternative_routes fails (e.g. long distance limit in ORS), retry standard single route
            if response.status_code == 400 and "alternative_routes" in response.text.lower():
                body.pop("alternative_routes", None)
                response = await client.post(url, json=body, headers=headers)
    except httpx.RequestError as exc:
        logger.warning("OpenRouteService request error: %s", exc)
        raise RoutingServiceError(
            "Unable to reach OpenRouteService routing API. Check network connectivity and try again."
        ) from exc

    if response.status_code in (401, 403):
        raise RoutingServiceError(
            "OpenRouteService rejected the configured API key. Verify OPENROUTESERVICE_API_KEY."
        )
    if response.status_code == 429:
        raise RoutingServiceError(
            "Routing provider rate limit exceeded. Please wait briefly and try again."
        )
    if response.status_code != 200:
        detail = _extract_error_message(response)
        raise RoutingServiceError(f"Routing service error ({response.status_code}): {detail}")

    data = response.json()
    features = data.get("features") or []
    routes: List[Dict[str, Any]] = []
    for idx, feature in enumerate(features):
        geometry = feature.get("geometry") or {}
        coords_lng_lat = geometry.get("coordinates") or []
        coords_lat_lng = [[pt[1], pt[0]] for pt in coords_lng_lat if len(pt) >= 2]
        summary = (feature.get("properties") or {}).get("summary") or {}
        distance_m = float(summary.get("distance", 0.0))
        duration_s = float(summary.get("duration", 0.0))
        routes.append(
            {
                "route_id": f"route-{idx + 1}",
                "name": "Primary route" if idx == 0 else f"Alternative route {idx}",
                "distance_meters": round(distance_m, 1),
                "duration_seconds": round(duration_s, 1),
                "coordinates": coords_lat_lng,
                "provider": "openrouteservice",
                "provider_profile": profile,
            }
        )

    return {
        "provider": "openrouteservice",
        "provider_profile": profile,
        "travel_category": travel_category.value,
        "routes": routes,
    }


async def _fetch_osrm_routes(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_category: TravelCategory,
) -> Dict[str, Any]:
    profile = OSRM_PROFILES.get(travel_category)
    if not profile:
        raise UnsupportedProfileError(
            f"Configured OSRM provider does not provide a dedicated routing profile for "
            f"'{travel_category.value}'. CAMPA WALK refuses to substitute an inaccurate route."
        )

    settings = get_settings()
    base = settings.OSRM_BASE_URL.rstrip("/")
    url = f"{base}/route/v1/{profile}/{origin_lng},{origin_lat};{dest_lng},{dest_lat}"
    params = {"alternatives": "true", "overview": "full", "geometries": "geojson"}

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(url, params=params)
    except httpx.RequestError as exc:
        logger.warning("OSRM request error: %s", exc)
        raise RoutingServiceError("Unable to reach the configured OSRM routing server.") from exc

    if response.status_code != 200:
        raise RoutingServiceError(f"OSRM routing server returned HTTP {response.status_code}.")

    data = response.json()
    if data.get("code") != "Ok":
        raise RoutingServiceError(data.get("message") or "OSRM could not find a route.")

    routes: List[Dict[str, Any]] = []
    for idx, r in enumerate(data.get("routes") or []):
        coords_lng_lat = (r.get("geometry") or {}).get("coordinates") or []
        coords_lat_lng = [[pt[1], pt[0]] for pt in coords_lng_lat if len(pt) >= 2]
        routes.append(
            {
                "route_id": f"route-{idx + 1}",
                "name": "Primary route" if idx == 0 else f"Alternative route {idx}",
                "distance_meters": round(float(r.get("distance", 0.0)), 1),
                "duration_seconds": round(float(r.get("duration", 0.0)), 1),
                "coordinates": coords_lat_lng,
                "provider": "osrm",
                "provider_profile": profile,
            }
        )

    return {
        "provider": "osrm",
        "provider_profile": profile,
        "travel_category": travel_category.value,
        "routes": routes,
    }


def _extract_error_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
        if isinstance(payload, dict):
            err = payload.get("error")
            if isinstance(err, dict):
                return str(err.get("message") or err)
            if isinstance(err, str):
                return err
            if payload.get("message"):
                return str(payload["message"])
    except Exception:
        pass
    return "No further details provided by routing API."
