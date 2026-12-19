import math
from datetime import datetime, timezone
from typing import Iterable, Tuple


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_iso_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in meters between two WGS84 coordinates."""
    earth_radius = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(delta_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return earth_radius * c


def point_to_segment_distance_meters(
    lat: float,
    lon: float,
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
) -> float:
    """Equirectangular local projection distance in meters from point to segment."""
    if lat1 == lat2 and lon1 == lon2:
        return haversine_distance_meters(lat, lon, lat1, lon1)

    cos_ref = math.cos(math.radians((lat1 + lat2 + lat) / 3.0))
    meters_per_deg_lat = 111_320.0
    meters_per_deg_lon = 111_320.0 * cos_ref

    px = (lon - lon1) * meters_per_deg_lon
    py = (lat - lat1) * meters_per_deg_lat
    dx = (lon2 - lon1) * meters_per_deg_lon
    dy = (lat2 - lat1) * meters_per_deg_lat

    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq == 0:
        return math.hypot(px, py)

    t = max(0.0, min(1.0, (px * dx + py * dy) / seg_len_sq))
    proj_x = t * dx
    proj_y = t * dy
    return math.hypot(px - proj_x, py - proj_y)


def min_distance_to_polyline_meters(
    lat: float,
    lon: float,
    polyline_lat_lon: Iterable[Tuple[float, float]],
) -> float:
    """Return shortest distance (meters) from a coordinate to a polyline of [lat, lon] points."""
    pts = list(polyline_lat_lon)
    if not pts:
        return float("inf")
    if len(pts) == 1:
        return haversine_distance_meters(lat, lon, pts[0][0], pts[0][1])

    min_dist = float("inf")
    for i in range(len(pts) - 1):
        d = point_to_segment_distance_meters(
            lat, lon, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]
        )
        if d < min_dist:
            min_dist = d
    return min_dist


def corridor_grid_key(lat: float, lon: float, precision: int = 3) -> str:
    """Group nearby coordinates (~110m grid at precision=3) for real corridor aggregation."""
    return f"{round(lat, precision)},{round(lon, precision)}"


def is_within_bounds(lat: float, lon: float, bounds: dict | None) -> bool:
    """Check whether a point falls within an institution's configured bounding box."""
    if not bounds:
        return True
    try:
        min_lat = float(bounds["minLat"])
        max_lat = float(bounds["maxLat"])
        min_lon = float(bounds["minLng"])
        max_lon = float(bounds["maxLng"])
    except (KeyError, TypeError, ValueError):
        return True
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


def make_avoid_polygon_ring(
    lat: float,
    lon: float,
    radius_meters: float = 35.0,
    sides: int = 8,
) -> list[list[float]]:
    """
    Build a closed counter-clockwise GeoJSON ring ([lng, lat] pairs) around a hazard point
    suitable for OpenRouteService `options.avoid_polygons`.
    """
    meters_per_deg_lat = 111_320.0
    cos_lat = max(0.01, math.cos(math.radians(lat)))
    meters_per_deg_lon = 111_320.0 * cos_lat

    ring: list[list[float]] = []
    for i in range(sides):
        angle = 2.0 * math.pi * i / sides
        dlat = (radius_meters * math.sin(angle)) / meters_per_deg_lat
        dlon = (radius_meters * math.cos(angle)) / meters_per_deg_lon
        ring.append([round(lon + dlon, 6), round(lat + dlat, 6)])
    ring.append(ring[0])
    return ring


def build_avoid_multipolygon(
    hazards: list[dict],
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    radius_meters: float = 35.0,
    endpoint_buffer_meters: float = 30.0,
    max_hazards: int = 12,
) -> tuple[dict | None, list[str]]:
    """
    Build a GeoJSON MultiPolygon covering eligible verified/action-assigned hazards.
    Never places an avoidance polygon over the origin or destination itself.
    Returns (geojson_multipolygon_or_none, avoided_report_ids).
    """
    eligible_statuses = {"VERIFIED", "ACTION_ASSIGNED"}
    safe_clearance = radius_meters + endpoint_buffer_meters
    polygons: list[list[list[list[float]]]] = []
    avoided_ids: list[str] = []

    for h in hazards:
        if len(polygons) >= max_hazards:
            break
        if str(h.get("status", "")) not in eligible_statuses:
            continue
        try:
            lat = float(h["latitude"])
            lng = float(h["longitude"])
        except (KeyError, TypeError, ValueError):
            continue

        if haversine_distance_meters(lat, lng, origin_lat, origin_lng) <= safe_clearance:
            continue
        if haversine_distance_meters(lat, lng, dest_lat, dest_lng) <= safe_clearance:
            continue

        ring = make_avoid_polygon_ring(lat, lng, radius_meters=radius_meters)
        polygons.append([ring])
        if h.get("report_id") or h.get("reportId"):
            avoided_ids.append(str(h.get("report_id") or h.get("reportId")))

    if not polygons:
        return None, []
    return {"type": "MultiPolygon", "coordinates": polygons}, avoided_ids


def compass_bearing_degrees(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial compass bearing (0°=North, 90°=East, 180°=South, 270°=West) from point 1 to 2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_lambda = math.radians(lon2 - lon1)
    x = math.sin(delta_lambda) * math.cos(phi2)
    y = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(delta_lambda)
    return (math.degrees(math.atan2(x, y)) + 360.0) % 360.0
