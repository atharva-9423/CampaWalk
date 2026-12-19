import uuid

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.firebase import FirebaseUnavailableError
from app.core.security import AuthenticatedUser, require_student
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.routing import GeocodeRequest, RouteAssessRequest, RouteSearchRequest
from app.services.risk_engine import assess_routes, select_recommended_route_id
from app.services.routing_service import (
    RoutingNotConfiguredError,
    RoutingServiceError,
    UnsupportedProfileError,
    fetch_ors_avoidance_route,
    fetch_routes,
    geocode_place,
    get_provider_profile_support,
)
from app.utils.geo import build_avoid_multipolygon, utc_now_iso

router = APIRouter(prefix="/routes", tags=["Route Services"])
repo = FirebaseRepository()


@router.get("/capabilities")
def routing_capabilities():
    """Expose supported travel profiles for the currently configured routing provider."""
    return get_provider_profile_support()


@router.post("/geocode")
async def geocode_destination(
    payload: GeocodeRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    try:
        results = await geocode_place(payload.query.strip(), limit=payload.limit)
        return {"query": payload.query.strip(), "results": results}
    except RoutingServiceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/search")
async def search_routes(
    payload: RouteSearchRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """Fetch genuine routes from the configured provider and attach live hazard risk assessments."""
    try:
        route_data = await fetch_routes(
            origin_lat=payload.origin.lat,
            origin_lng=payload.origin.lng,
            dest_lat=payload.destination.lat,
            dest_lng=payload.destination.lng,
            travel_category=payload.travel_category,
        )
    except UnsupportedProfileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    except RoutingNotConfiguredError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except RoutingServiceError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    routes = route_data.get("routes") or []
    if not routes:
        return {
            "provider": route_data.get("provider"),
            "provider_profile": route_data.get("provider_profile"),
            "travel_category": payload.travel_category.value,
            "routes": [],
            "assessments": [],
            "assessment_id": None,
            "message": "No routes were returned by the routing provider for this origin and destination.",
        }

    try:
        institute_reports = repo.list_reports_by_institute(user.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    initial_assessments = assess_routes(routes, institute_reports, payload.travel_category)

    # Attempt a genuine OpenRouteService detour if VERIFIED / ACTION_ASSIGNED hazards sit close to primary route
    detour_attempted = False
    detour_added = False
    detour_reason = None
    avoided_hazard_ids = []

    primary_assessment = initial_assessments[0] if initial_assessments else None
    primary_verified_hits = [
        h
        for h in (primary_assessment.get("matched_hazards") if primary_assessment else [])
        if h.get("status") in ("VERIFIED", "ACTION_ASSIGNED")
        and float(h.get("distance_to_route_meters") or 9999.0) <= 85.0
    ]

    if primary_verified_hits and route_data.get("provider") == "openrouteservice":
        avoid_poly, avoided_hazard_ids = build_avoid_multipolygon(
            primary_verified_hits,
            origin_lat=payload.origin.lat,
            origin_lng=payload.origin.lng,
            dest_lat=payload.destination.lat,
            dest_lng=payload.destination.lng,
            radius_meters=35.0,
            endpoint_buffer_meters=30.0,
        )
        if avoid_poly:
            detour_attempted = True
            detour_route = await fetch_ors_avoidance_route(
                origin_lat=payload.origin.lat,
                origin_lng=payload.origin.lng,
                dest_lat=payload.destination.lat,
                dest_lng=payload.destination.lng,
                travel_category=payload.travel_category,
                avoid_polygons=avoid_poly,
            )
            if detour_route:
                # Only add detour if it actually differs from existing routes
                is_duplicate = any(
                    abs(r["distance_meters"] - detour_route["distance_meters"]) < 25.0
                    and abs(r["duration_seconds"] - detour_route["duration_seconds"]) < 8.0
                    for r in routes
                )
                if not is_duplicate:
                    detour_route["avoided_hazard_count"] = len(avoided_hazard_ids)
                    routes = [detour_route, *routes]
                    detour_added = True
                    detour_reason = (
                        f"Generated a real detour avoiding {len(avoided_hazard_ids)} verified hazard(s) "
                        "near the default primary route."
                    )
                else:
                    detour_reason = (
                        "An existing alternative already matches the verified-hazard detour path."
                    )
            else:
                detour_reason = (
                    "Verified hazard(s) sit on the primary route, but OpenRouteService could not find "
                    "a connected detour road around the avoidance zone."
                )

    assessments = assess_routes(routes, institute_reports, payload.travel_category)
    recommended_route_id = select_recommended_route_id(assessments)

    # Persist assessment record
    assessment_id = f"ASM-{uuid.uuid4().hex[:10].upper()}"
    stored_doc = {
        "assessmentId": assessment_id,
        "studentUid": user.uid,
        "studentId": user.profile_id,
        "instituteId": user.institute_id,
        "origin": {
            "lat": payload.origin.lat,
            "lng": payload.origin.lng,
            "label": payload.origin_label or "",
        },
        "destination": {
            "lat": payload.destination.lat,
            "lng": payload.destination.lng,
            "label": payload.destination_label or "",
        },
        "travelCategory": payload.travel_category.value,
        "provider": route_data.get("provider"),
        "providerProfile": route_data.get("provider_profile"),
        "recommendedRouteId": recommended_route_id,
        "detourAdded": detour_added,
        "avoidedHazardIds": avoided_hazard_ids,
        "routeInformation": [
            {
                "route_id": r["route_id"],
                "name": r["name"],
                "distance_meters": r["distance_meters"],
                "duration_seconds": r["duration_seconds"],
                "point_count": len(r["coordinates"]),
                "is_hazard_detour": bool(r.get("is_hazard_detour")),
            }
            for r in routes
        ],
        "riskAssessment": assessments,
        "assessmentTimestamp": utc_now_iso(),
    }
    try:
        repo.save_route_assessment(stored_doc)
    except Exception:
        assessment_id = None

    return {
        "assessment_id": assessment_id,
        "provider": route_data.get("provider"),
        "provider_profile": route_data.get("provider_profile"),
        "travel_category": payload.travel_category.value,
        "recommended_route_id": recommended_route_id,
        "detour_attempted": detour_attempted,
        "detour_added": detour_added,
        "detour_reason": detour_reason,
        "avoided_hazard_ids": avoided_hazard_ids,
        "routes": routes,
        "assessments": assessments,
    }


@router.post("/assess")
def assess_submitted_routes(
    payload: RouteAssessRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """Run explainable risk assessment on provided real route geometries."""
    try:
        institute_reports = repo.list_reports_by_institute(user.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    route_dicts = [r.model_dump() for r in payload.routes]
    assessments = assess_routes(route_dicts, institute_reports, payload.travel_category)

    assessment_id = f"ASM-{uuid.uuid4().hex[:10].upper()}"
    stored_doc = {
        "assessmentId": assessment_id,
        "studentUid": user.uid,
        "studentId": user.profile_id,
        "instituteId": user.institute_id,
        "origin": {
            "lat": payload.origin.lat,
            "lng": payload.origin.lng,
            "label": payload.origin_label or "",
        },
        "destination": {
            "lat": payload.destination.lat,
            "lng": payload.destination.lng,
            "label": payload.destination_label or "",
        },
        "travelCategory": payload.travel_category.value,
        "routeInformation": [
            {
                "route_id": r["route_id"],
                "name": r["name"],
                "distance_meters": r["distance_meters"],
                "duration_seconds": r["duration_seconds"],
            }
            for r in route_dicts
        ],
        "riskAssessment": assessments,
        "assessmentTimestamp": utc_now_iso(),
    }
    repo.save_route_assessment(stored_doc)

    return {
        "assessment_id": assessment_id,
        "travel_category": payload.travel_category.value,
        "assessments": assessments,
    }


@router.get("/assessments/{assessment_id}")
def get_route_assessment(
    assessment_id: str,
    user: AuthenticatedUser = Depends(require_student),
):
    try:
        record = repo.get_route_assessment(assessment_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Route assessment not found.")
    if record.get("studentUid") != user.uid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this route assessment.",
        )
    return record
