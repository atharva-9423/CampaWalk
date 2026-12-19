import io
import uuid
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import Response
from PIL import Image, UnidentifiedImageError

from app.core.constants import ALLOWED_IMAGE_MIME_TYPES, TravelCategory
from app.core.firebase import FirebaseUnavailableError
from app.core.security import AuthenticatedUser, get_current_user, require_institute_admin
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.panorama import (
    PanoramaCreateRequest,
    PanoramaPathSaveRequest,
    PanoramaPathSnapRequest,
    PanoramaUpdateRequest,
)
from app.services.routing_service import RoutingServiceError, fetch_routes
from app.utils.geo import compass_bearing_degrees, haversine_distance_meters, utc_now_iso

router = APIRouter(tags=["Campus 360° Navigation"])
repo = FirebaseRepository()

_MAX_PANORAMA_UPLOAD_BYTES = 30 * 1024 * 1024  # 30 MB original full-res upload allowed


def _inspect_panorama_dimensions(data: bytes, fallback_mime: str) -> tuple[bytes, int, int, str]:
    """Preserve the EXACT original photo sphere bytes (zero resizing, zero re-compression)."""
    with Image.open(io.BytesIO(data)) as img:
        width, height = img.size
        fmt = (img.format or "").upper()
    fmt_to_mime = {
        "JPEG": "image/jpeg",
        "JPG": "image/jpeg",
        "PNG": "image/png",
        "WEBP": "image/webp",
    }
    mime = fmt_to_mime.get(fmt, fallback_mime or "image/jpeg")
    return data, width, height, mime


def _optimize_panorama(data: bytes) -> tuple[bytes, int, int, str]:
    """Backwards-compatible alias that preserves original resolution losslessly."""
    return _inspect_panorama_dimensions(data, "image/jpeg")


def _normalize_yaw(deg: float) -> float:
    """Normalize horizontal yaw angle into [0, 360) rounded to 0.1°."""
    return round(((float(deg) % 360.0) + 360.0) % 360.0, 1)


def _normalize_pitch(deg: float) -> float:
    """Clamp vertical pitch angle into [-85, 85] rounded to 0.1°."""
    return round(max(-85.0, min(85.0, float(deg))), 1)


def _sanitize_hotspots(raw_hotspots: list, valid_ids: set[str], self_id: str = "") -> List[Dict[str, Any]]:
    """Keep only hotspots pointing to valid existing panoramas in the same institution."""
    cleaned: List[Dict[str, Any]] = []
    for item in raw_hotspots or []:
        target_id = item.target_pano_id if hasattr(item, "target_pano_id") else item.get("targetPanoId")
        if not target_id or target_id not in valid_ids or target_id == self_id:
            continue
        hid = (item.hotspot_id if hasattr(item, "hotspot_id") else item.get("hotspotId")) or f"hs-{uuid.uuid4().hex[:8]}"
        label = ((item.label if hasattr(item, "label") else item.get("label")) or "").strip()
        yaw = item.yaw if hasattr(item, "yaw") else item.get("yaw", 0.0)
        pitch = item.pitch if hasattr(item, "pitch") else item.get("pitch", 0.0)
        cleaned.append(
            {
                "hotspotId": str(hid),
                "targetPanoId": str(target_id),
                "label": label,
                "yaw": _normalize_yaw(yaw),
                "pitch": _normalize_pitch(pitch),
            }
        )
    return cleaned


def _enrich_panoramas(nodes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Attach computed real-world distance & compass bearing metadata for linked neighbors and exact hotspots."""
    by_id = {n["panoId"]: n for n in nodes if n.get("panoId")}
    enriched: List[Dict[str, Any]] = []
    for n in nodes:
        raw_hotspots = n.get("hotspots") or []
        enriched_hotspots: List[Dict[str, Any]] = []
        hotspot_targets: List[str] = []
        for hs in raw_hotspots:
            if not isinstance(hs, dict):
                continue
            target_id = hs.get("targetPanoId")
            target = by_id.get(target_id)
            if not target:
                continue
            dist = None
            try:
                dist = round(
                    haversine_distance_meters(
                        float(n["latitude"]),
                        float(n["longitude"]),
                        float(target["latitude"]),
                        float(target["longitude"]),
                    ),
                    1,
                )
            except (KeyError, TypeError, ValueError):
                pass
            hotspot_targets.append(target_id)
            enriched_hotspots.append(
                {
                    "hotspotId": hs.get("hotspotId") or f"hs-{target_id}",
                    "targetPanoId": target_id,
                    "targetTitle": target.get("title", ""),
                    "label": (hs.get("label") or "").strip() or target.get("title", ""),
                    "yaw": _normalize_yaw(hs.get("yaw", 0.0)),
                    "pitch": _normalize_pitch(hs.get("pitch", 0.0)),
                    "distanceMeters": dist,
                }
            )

        merged_targets = list(dict.fromkeys([*(n.get("connectedTo") or []), *hotspot_targets]))
        links = []
        for target_id in merged_targets:
            target = by_id.get(target_id)
            if not target:
                continue
            try:
                lat1, lng1 = float(n["latitude"]), float(n["longitude"])
                lat2, lng2 = float(target["latitude"]), float(target["longitude"])
                dist = round(haversine_distance_meters(lat1, lng1, lat2, lng2), 1)
                bearing = round(compass_bearing_degrees(lat1, lng1, lat2, lng2), 1)
            except (KeyError, TypeError, ValueError):
                dist, bearing = None, None
            links.append(
                {
                    "panoId": target_id,
                    "title": target.get("title", ""),
                    "distanceMeters": dist,
                    "bearingDeg": bearing,
                }
            )
        enriched.append(
            {
                **n,
                "initialYaw": _normalize_yaw(n.get("initialYaw", 0.0)),
                "initialPitch": _normalize_pitch(n.get("initialPitch", 0.0)),
                "connectedTo": [l["panoId"] for l in links],
                "hotspots": enriched_hotspots,
                "imageUrl": f"/api/v1/panoramas/{n['panoId']}/image",
                "neighbors": links,
            }
        )
    return enriched


def _canonical_edge_key(id_a: str, id_b: str) -> tuple[str, str, str]:
    """Return canonical undirected (edge_key, from_id, to_id)."""
    first, second = sorted([id_a, id_b])
    return f"{first}__{second}", first, second


def _polyline_length_meters(coords: List[List[float]]) -> float:
    """Compute real total geodesic distance along a [[lat, lng], ...] polyline."""
    if len(coords) < 2:
        return 0.0
    total = 0.0
    for i in range(len(coords) - 1):
        total += haversine_distance_meters(
            coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]
        )
    return round(total, 1)


@router.get("/panoramas")
def list_campus_panoramas(user: AuthenticatedUser = Depends(get_current_user)):
    """Return all 360° photo spheres and 2D path geometries for the user's institution."""
    try:
        nodes = repo.list_panoramas_by_institute(user.institute_id)
        paths = repo.list_panorama_paths(user.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"panoramas": _enrich_panoramas(nodes), "paths": paths, "total": len(nodes)}


@router.get("/panoramas/{pano_id}/image")
def get_panorama_image(
    pano_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Stream a reassembled 360° photo sphere image with strict institution-level RBAC."""
    try:
        node = repo.get_panorama(user.institute_id, pano_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="360° photo sphere not found.")

    image_id = node.get("imageId")
    chunk_count = int(node.get("chunkCount") or 1)
    if not image_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Panorama image reference missing.")

    raw_bytes = repo.load_panorama_bytes(image_id, chunk_count)
    if raw_bytes is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Panorama image chunks not found.")

    return Response(
        content=raw_bytes,
        media_type=node.get("contentType", "image/jpeg"),
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/institute/panoramas")
def list_institute_panoramas(admin: AuthenticatedUser = Depends(require_institute_admin)):
    try:
        nodes = repo.list_panoramas_by_institute(admin.institute_id)
        paths = repo.list_panorama_paths(admin.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"panoramas": _enrich_panoramas(nodes), "paths": paths, "total": len(nodes)}


@router.post("/institute/panoramas/paths/snap")
async def snap_panorama_path_to_footpath(
    payload: PanoramaPathSnapRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    """Snap a connected 360° edge to a real OpenStreetMap walking path via OpenRouteService."""
    if payload.from_pano_id == payload.to_pano_id:
        raise HTTPException(status_code=400, detail="Choose two different 360° photo spheres.")

    edge_key, first_id, second_id = _canonical_edge_key(payload.from_pano_id, payload.to_pano_id)
    try:
        node_a = repo.get_panorama(admin.institute_id, first_id)
        node_b = repo.get_panorama(admin.institute_id, second_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    if not node_a or not node_b:
        raise HTTPException(status_code=404, detail="One or both 360° photo spheres were not found.")

    try:
        route_resp = await fetch_routes(
            origin_lat=float(node_a["latitude"]),
            origin_lng=float(node_a["longitude"]),
            dest_lat=float(node_b["latitude"]),
            dest_lng=float(node_b["longitude"]),
            travel_category=TravelCategory.PEDESTRIAN,
        )
    except RoutingServiceError as exc:
        raise HTTPException(status_code=502, detail=f"Could not snap to footpath: {exc}")

    routes = route_resp.get("routes") or []
    if not routes:
        raise HTTPException(status_code=404, detail="No pedestrian footpath route was returned between these pins.")

    shortest = min(routes, key=lambda r: r.get("distance_meters") or float("inf"))
    coords = [
        [round(float(pt[0]), 6), round(float(pt[1]), 6)]
        for pt in (shortest.get("coordinates") or [])
        if isinstance(pt, (list, tuple)) and len(pt) >= 2
    ]
    if len(coords) < 2:
        raise HTTPException(status_code=502, detail="Routing provider returned insufficient path geometry.")

    edge = {
        "edgeKey": edge_key,
        "fromPanoId": first_id,
        "toPanoId": second_id,
        "mode": "snapped_footpath",
        "coordinates": coords,
        "waypoints": [],
        "distanceMeters": _polyline_length_meters(coords),
        "updatedAt": utc_now_iso(),
        "updatedBy": admin.full_name,
    }
    repo.save_panorama_path(admin.institute_id, edge)
    return edge


@router.put("/institute/panoramas/paths")
def save_custom_panorama_path(
    payload: PanoramaPathSaveRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    """Save manual 2D walkway waypoints or reset a connected 360° edge back to a straight line."""
    if payload.from_pano_id == payload.to_pano_id:
        raise HTTPException(status_code=400, detail="Choose two different 360° photo spheres.")

    edge_key, first_id, second_id = _canonical_edge_key(payload.from_pano_id, payload.to_pano_id)
    try:
        node_a = repo.get_panorama(admin.institute_id, first_id)
        node_b = repo.get_panorama(admin.institute_id, second_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    if not node_a or not node_b:
        raise HTTPException(status_code=404, detail="One or both 360° photo spheres were not found.")

    start_pt = [round(float(node_a["latitude"]), 6), round(float(node_a["longitude"]), 6)]
    end_pt = [round(float(node_b["latitude"]), 6), round(float(node_b["longitude"]), 6)]

    # If client passed waypoints starting from the opposite direction, reverse them cleanly
    raw_wps: List[List[float]] = []
    for pt in payload.waypoints or []:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            continue
        lat, lng = float(pt[0]), float(pt[1])
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
            raise HTTPException(status_code=400, detail="Waypoint coordinates are out of range.")
        raw_wps.append([round(lat, 6), round(lng, 6)])

    if payload.mode == "straight" or not raw_wps:
        repo.delete_panorama_path(admin.institute_id, edge_key)
        return {
            "edgeKey": edge_key,
            "fromPanoId": first_id,
            "toPanoId": second_id,
            "mode": "straight",
            "coordinates": [start_pt, end_pt],
            "waypoints": [],
            "distanceMeters": _polyline_length_meters([start_pt, end_pt]),
            "updatedAt": utc_now_iso(),
            "updatedBy": admin.full_name,
        }

    ordered_wps = raw_wps if payload.from_pano_id == first_id else list(reversed(raw_wps))
    coords = [start_pt, *ordered_wps, end_pt]
    edge = {
        "edgeKey": edge_key,
        "fromPanoId": first_id,
        "toPanoId": second_id,
        "mode": "manual",
        "coordinates": coords,
        "waypoints": ordered_wps,
        "distanceMeters": _polyline_length_meters(coords),
        "updatedAt": utc_now_iso(),
        "updatedBy": admin.full_name,
    }
    repo.save_panorama_path(admin.institute_id, edge)
    return edge


@router.post("/institute/panoramas/upload-image", status_code=status.HTTP_201_CREATED)
async def upload_panorama_image(
    file: UploadFile = File(...),
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    """Validate, optimize, and chunk-upload a 360° equirectangular photo sphere to Firestore."""
    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPEG, PNG, and WebP 360° images are supported.",
        )

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")
    if len(raw) > _MAX_PANORAMA_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="360° image exceeds the 30 MB upload limit.",
        )

    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
    except (UnidentifiedImageError, Exception):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file could not be decoded as a valid image.",
        )

    # Preserve 100% original resolution and bytes — zero downscaling, zero re-compression
    original_bytes, width, height, final_type = _inspect_panorama_dimensions(raw, content_type)
    aspect_ratio = round(width / max(1, height), 2)
    is_equirectangular = 1.75 <= aspect_ratio <= 2.25

    image_id = f"panoimg-{uuid.uuid4().hex[:12]}"
    try:
        chunk_count = repo.save_panorama_chunks(
            image_id=image_id,
            institute_id=admin.institute_id,
            raw_bytes=original_bytes,
            content_type=final_type,
        )
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist 360° photo sphere chunks to Cloud Firestore.",
        )

    return {
        "image_id": image_id,
        "chunk_count": chunk_count,
        "content_type": final_type,
        "size_bytes": len(original_bytes),
        "width": width,
        "height": height,
        "aspect_ratio": aspect_ratio,
        "is_equirectangular": is_equirectangular,
        "original_preserved": True,
    }


@router.post("/institute/panoramas", status_code=status.HTTP_201_CREATED)
def create_panorama_node(
    payload: PanoramaCreateRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    """Create a map-pinned 360° photo sphere node and optionally link reciprocal neighbors."""
    pano_id = f"PANO-{uuid.uuid4().hex[:8].upper()}"
    now = utc_now_iso()

    # Keep only valid existing neighbor IDs within the same institution
    existing = repo.list_panoramas_by_institute(admin.institute_id)
    existing_ids = {n["panoId"] for n in existing if n.get("panoId")}
    clean_hotspots = _sanitize_hotspots(payload.hotspots, existing_ids, self_id=pano_id)
    hotspot_targets = [h["targetPanoId"] for h in clean_hotspots]
    valid_links = [
        pid
        for pid in dict.fromkeys([*payload.connected_to, *hotspot_targets])
        if pid in existing_ids
    ]

    doc = {
        "panoId": pano_id,
        "instituteId": admin.institute_id,
        "imageId": payload.image_id,
        "chunkCount": payload.chunk_count,
        "contentType": payload.content_type,
        "sizeBytes": payload.size_bytes,
        "width": payload.width,
        "height": payload.height,
        "title": payload.title.strip(),
        "description": (payload.description or "").strip(),
        "latitude": round(payload.latitude, 6),
        "longitude": round(payload.longitude, 6),
        "headingDeg": round(payload.heading_deg % 360.0, 1),
        "initialYaw": _normalize_yaw(payload.initial_yaw),
        "initialPitch": _normalize_pitch(payload.initial_pitch),
        "hotspots": clean_hotspots,
        "connectedTo": valid_links,
        "createdBy": admin.full_name,
        "createdAt": now,
        "updatedAt": now,
    }

    try:
        repo.create_panorama(admin.institute_id, doc)
        # Auto-create bidirectional navigation links so users can walk both ways seamlessly
        for neighbor_id in valid_links:
            neighbor = repo.get_panorama(admin.institute_id, neighbor_id)
            if neighbor:
                n_links = list(neighbor.get("connectedTo") or [])
                if pano_id not in n_links:
                    n_links.append(pano_id)
                    repo.update_panorama(admin.institute_id, neighbor_id, {"connectedTo": n_links})

        repo.log_admin_activity(
            institute_id=admin.institute_id,
            admin_uid=admin.uid,
            admin_name=admin.full_name,
            action="PANORAMA_ADDED",
            target_id=pano_id,
            details={"title": doc["title"], "links": valid_links},
        )
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    all_nodes = repo.list_panoramas_by_institute(admin.institute_id)
    enriched = _enrich_panoramas(all_nodes)
    created = next((n for n in enriched if n["panoId"] == pano_id), doc)
    return created


@router.patch("/institute/panoramas/{pano_id}")
def update_panorama_node(
    pano_id: str,
    payload: PanoramaUpdateRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        existing = repo.get_panorama(admin.institute_id, pano_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="360° photo sphere not found.")

    updates: Dict[str, Any] = {}
    if payload.title is not None:
        updates["title"] = payload.title.strip()
    if payload.description is not None:
        updates["description"] = payload.description.strip()
    if payload.latitude is not None:
        updates["latitude"] = round(payload.latitude, 6)
    if payload.longitude is not None:
        updates["longitude"] = round(payload.longitude, 6)
    if payload.heading_deg is not None:
        updates["headingDeg"] = round(payload.heading_deg % 360.0, 1)
    if payload.initial_yaw is not None:
        updates["initialYaw"] = _normalize_yaw(payload.initial_yaw)
    if payload.initial_pitch is not None:
        updates["initialPitch"] = _normalize_pitch(payload.initial_pitch)

    if payload.hotspots is not None or payload.connected_to is not None:
        all_nodes = repo.list_panoramas_by_institute(admin.institute_id)
        all_ids = {n["panoId"] for n in all_nodes if n.get("panoId") and n["panoId"] != pano_id}

        if payload.hotspots is not None:
            clean_hotspots = _sanitize_hotspots(payload.hotspots, all_ids, self_id=pano_id)
            updates["hotspots"] = clean_hotspots
            hs_targets = [h["targetPanoId"] for h in clean_hotspots]
        else:
            existing_hs = existing.get("hotspots") or []
            hs_targets = [
                h.get("targetPanoId")
                for h in existing_hs
                if isinstance(h, dict) and h.get("targetPanoId") in all_ids
            ]

        if payload.connected_to is not None:
            base_links = [pid for pid in dict.fromkeys(payload.connected_to) if pid in all_ids]
        else:
            # When editing exact hotspots in the studio, keep connectedTo synced to those marks
            base_links = []

        new_links = list(dict.fromkeys([*base_links, *hs_targets]))
        old_links = set(existing.get("connectedTo") or [])
        updates["connectedTo"] = new_links

        # Sync reciprocal links on map only when not already connected
        for added_id in set(new_links) - old_links:
            target = repo.get_panorama(admin.institute_id, added_id)
            if target:
                t_links = list(target.get("connectedTo") or [])
                if pano_id not in t_links:
                    t_links.append(pano_id)
                    repo.update_panorama(admin.institute_id, added_id, {"connectedTo": t_links})
        if payload.connected_to is not None:
            for removed_id in old_links - set(new_links):
                target = repo.get_panorama(admin.institute_id, removed_id)
                if target:
                    t_links = [x for x in (target.get("connectedTo") or []) if x != pano_id]
                    repo.update_panorama(admin.institute_id, removed_id, {"connectedTo": t_links})

    if updates:
        repo.update_panorama(admin.institute_id, pano_id, updates)

    all_nodes = repo.list_panoramas_by_institute(admin.institute_id)
    enriched = _enrich_panoramas(all_nodes)
    updated = next((n for n in enriched if n["panoId"] == pano_id), None)
    return updated


@router.delete("/institute/panoramas/{pano_id}")
def delete_panorama_node(
    pano_id: str,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        node = repo.get_panorama(admin.institute_id, pano_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="360° photo sphere not found.")

    image_id = node.get("imageId")
    chunk_count = int(node.get("chunkCount") or 1)
    if image_id:
        try:
            repo.delete_panorama_chunks(image_id, chunk_count)
        except Exception:
            pass

    repo.delete_panorama(admin.institute_id, pano_id)
    repo.log_admin_activity(
        institute_id=admin.institute_id,
        admin_uid=admin.uid,
        admin_name=admin.full_name,
        action="PANORAMA_DELETED",
        target_id=pano_id,
        details={"title": node.get("title")},
    )
    return {"deleted": True, "pano_id": pano_id}
