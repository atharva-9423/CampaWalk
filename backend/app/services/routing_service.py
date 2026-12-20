import logging
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.core.config import get_settings
from app.core.constants import ORS_PROFILES, OSRM_PROFILES, TravelCategory

logger = logging.getLogger(__name__)

# Persistent keep-alive HTTP client avoids paying DNS + TLS handshake cost per request
_http_client: Optional[httpx.AsyncClient] = None

# In-memory TTL cache for geocoding queries (reduces Nominatim latency & respects rate limits)
_GEOCODE_CACHE_TTL_SECONDS = 600.0
_GEOCODE_CACHE_MAX = 256
_geocode_cache: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}


def get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(
            timeout=httpx.Timeout(18.0, connect=6.0),
            limits=httpx.Limits(max_keepalive_connections=12, max_connections=24, keepalive_expiry=60.0),
        )
    return _http_client


async def close_http_client() -> None:
    global _http_client
    if _http_client is not None and not _http_client.is_closed:
        await _http_client.aclose()
    _http_client = None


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


# In-memory TTL cache for reverse-geocoded city names (keyed by ~5 km grid cell)
_REVERSE_CITY_TTL_SECONDS = 3600.0
_reverse_city_cache: Dict[str, Tuple[float, str]] = {}


async def reverse_geocode_city(lat: float, lng: float) -> str:
    """Resolve user's current city/town name via OpenStreetMap Nominatim (cached ~1 hr)."""
    grid_key = f"{round(lat, 2)}:{round(lng, 2)}"
    now = time.monotonic()
    cached = _reverse_city_cache.get(grid_key)
    if cached and cached[0] > now:
        return cached[1]

    settings = get_settings()
    url = f"{settings.GEOCODING_BASE_URL.rstrip('/')}/reverse"
    params = {"lat": lat, "lon": lng, "format": "jsonv2", "zoom": 10, "addressdetails": 1}
    headers = {
        "User-Agent": settings.GEOCODING_USER_AGENT,
        "Accept-Language": "en",
    }
    try:
        client = get_http_client()
        resp = await client.get(url, params=params, headers=headers, timeout=8.0)
        if resp.status_code != 200:
            return ""
        addr = (resp.json() or {}).get("address") or {}
        city = (
            addr.get("city")
            or addr.get("town")
            or addr.get("city_district")
            or addr.get("state_district")
            or addr.get("county")
            or ""
        ).strip()
        # Normalize e.g. "Nagpur City" -> "Nagpur" for cleaner OSM road matching
        if city.lower().endswith(" city") and len(city) > 6:
            city = city[:-5].strip()
        if len(_reverse_city_cache) >= 128:
            _reverse_city_cache.pop(next(iter(_reverse_city_cache)), None)
        _reverse_city_cache[grid_key] = (now + _REVERSE_CITY_TTL_SECONDS, city)
        return city
    except httpx.RequestError:
        return ""


async def geocode_place(
    query: str,
    limit: int = 5,
    focus_lat: Optional[float] = None,
    focus_lng: Optional[float] = None,
    country_codes: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Query OpenStreetMap Nominatim with optional GPS viewbox bias, TTL cache & keep-alive pooling."""
    normalized = " ".join(query.strip().lower().split())
    bias_key = (
        f"{round(focus_lat, 1)},{round(focus_lng, 1)}"
        if focus_lat is not None and focus_lng is not None
        else "global"
    )
    cc_key = (country_codes or "").lower()
    cache_key = f"{limit}:{cc_key}:{bias_key}:{normalized}"
    now = time.monotonic()

    cached = _geocode_cache.get(cache_key)
    if cached and cached[0] > now:
        return cached[1]

    settings = get_settings()
    url = f"{settings.GEOCODING_BASE_URL.rstrip('/')}/search"
    params: Dict[str, Any] = {
        "q": query.strip(),
        "format": "jsonv2",
        "addressdetails": 0,
        "limit": limit,
    }
    if country_codes:
        params["countrycodes"] = country_codes
    if focus_lat is not None and focus_lng is not None:
        delta = 0.35  # ~35 km local bias box around user's real GPS
        params["viewbox"] = f"{focus_lng - delta},{focus_lat + delta},{focus_lng + delta},{focus_lat - delta}"
        params["bounded"] = 0
    headers = {
        "User-Agent": settings.GEOCODING_USER_AGENT,
        "Accept-Language": "en",
    }

    try:
        client = get_http_client()
        response = await client.get(url, params=params, headers=headers, timeout=10.0)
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

    if len(_geocode_cache) >= _GEOCODE_CACHE_MAX:
        _geocode_cache.pop(next(iter(_geocode_cache)), None)
    _geocode_cache[cache_key] = (now + _GEOCODE_CACHE_TTL_SECONDS, results)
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
        client = get_http_client()
        response = await client.post(url, json=body, headers=headers)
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


async def fetch_ors_avoidance_route(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_category: TravelCategory,
    avoid_polygons: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """
    Request a single real OpenRouteService route that avoids verified hazard polygons.
    Returns None gracefully if ORS cannot find a valid detour around the polygons.
    """
    profile = ORS_PROFILES.get(travel_category)
    settings = get_settings()
    if not profile or not settings.is_routing_configured or settings.ROUTING_PROVIDER.lower().strip() != "openrouteservice":
        return None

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
        "options": {
            "avoid_polygons": avoid_polygons,
        },
        "instructions": False,
    }

    try:
        client = get_http_client()
        response = await client.post(url, json=body, headers=headers)
    except httpx.RequestError as exc:
        logger.warning("ORS avoidance detour request error: %s", exc)
        return None

    if response.status_code != 200:
        logger.info("ORS avoidance detour returned HTTP %s; keeping standard routes.", response.status_code)
        return None

    features = (response.json() or {}).get("features") or []
    if not features:
        return None

    feature = features[0]
    coords_lng_lat = (feature.get("geometry") or {}).get("coordinates") or []
    coords_lat_lng = [[pt[1], pt[0]] for pt in coords_lng_lat if len(pt) >= 2]
    if not coords_lat_lng:
        return None

    summary = (feature.get("properties") or {}).get("summary") or {}
    return {
        "route_id": "route-detour",
        "name": "Hazard-avoidance detour",
        "distance_meters": round(float(summary.get("distance", 0.0)), 1),
        "duration_seconds": round(float(summary.get("duration", 0.0)), 1),
        "coordinates": coords_lat_lng,
        "provider": "openrouteservice",
        "provider_profile": profile,
        "is_hazard_detour": True,
    }


async def fetch_ors_route_with_instructions(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_category: TravelCategory,
    avoid_polygons: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Fetch a single real OpenRouteService v2 route INCLUDING spoken turn-by-turn steps."""
    profile = ORS_PROFILES.get(travel_category)
    if not profile:
        raise UnsupportedProfileError(
            f"OpenRouteService does not supply a dedicated profile for '{travel_category.value}'."
        )

    settings = get_settings()
    if not settings.is_routing_configured:
        raise RoutingNotConfiguredError("OPENROUTESERVICE_API_KEY is not configured on the backend.")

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
        "instructions": True,
        "instructions_format": "text",
        "language": "en",
    }
    if avoid_polygons:
        body["options"] = {"avoid_polygons": avoid_polygons}

    try:
        client = get_http_client()
        response = await client.post(url, json=body, headers=headers)
    except httpx.RequestError as exc:
        raise RoutingServiceError("Unable to reach OpenRouteService right now.") from exc

    if response.status_code != 200:
        detail = _extract_error_message(response)
        raise RoutingServiceError(f"Routing service error ({response.status_code}): {detail}")

    features = (response.json() or {}).get("features") or []
    if not features:
        raise RoutingServiceError("No route was returned for those coordinates.")

    feature = features[0]
    coords_lng_lat = (feature.get("geometry") or {}).get("coordinates") or []
    coords_lat_lng = [[pt[1], pt[0]] for pt in coords_lng_lat if len(pt) >= 2]
    props = feature.get("properties") or {}
    summary = props.get("summary") or {}
    segments = props.get("segments") or []

    steps: List[Dict[str, Any]] = []
    for seg in segments:
        for st in seg.get("steps") or []:
            wp = st.get("way_points") or [0, 0]
            start_idx = int(wp[0]) if wp else 0
            coord = coords_lat_lng[start_idx] if 0 <= start_idx < len(coords_lat_lng) else None
            steps.append(
                {
                    "instruction": str(st.get("instruction") or "").strip(),
                    "road_name": str(st.get("name") or "").strip(),
                    "distance_meters": round(float(st.get("distance", 0.0)), 1),
                    "duration_seconds": round(float(st.get("duration", 0.0)), 1),
                    "maneuver_type": st.get("type"),
                    "lat": coord[0] if coord else None,
                    "lng": coord[1] if coord else None,
                }
            )

    return {
        "route_id": "route-detour" if avoid_polygons else "route-voice-primary",
        "distance_meters": round(float(summary.get("distance", 0.0)), 1),
        "duration_seconds": round(float(summary.get("duration", 0.0)), 1),
        "coordinates": coords_lat_lng,
        "steps": steps,
        "provider": "openrouteservice",
        "provider_profile": profile,
        "is_hazard_detour": bool(avoid_polygons),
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
        client = get_http_client()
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
