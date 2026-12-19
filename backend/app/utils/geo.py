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
