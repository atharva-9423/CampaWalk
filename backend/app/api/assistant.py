import re
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.constants import HAZARD_CATEGORY_LABELS, HazardCategory, TravelCategory, VERIFIED_MAP_STATUSES
from app.core.firebase import FirebaseUnavailableError, require_firebase_db
from app.core.security import AuthenticatedUser, require_student
from app.repositories.firebase_repo import FirebaseRepository
from app.services.routing_service import (
    RoutingServiceError,
    UnsupportedProfileError,
    fetch_ors_route_with_instructions,
    geocode_place,
)
from app.utils.geo import (
    build_avoid_multipolygon,
    haversine_distance_meters,
    min_distance_to_polyline_meters,
    utc_now_iso,
)

router = APIRouter(prefix="/assistant", tags=["Hey Campa Voice Co-Pilot"])
repo = FirebaseRepository()


class HomeLocationRequest(BaseModel):
    label: str = Field(..., min_length=2, max_length=180)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)


class AssistantQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)
    current_lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    current_lng: Optional[float] = Field(None, ge=-180.0, le=180.0)
    travel_category: Optional[TravelCategory] = None


def _fmt_distance(meters: float) -> str:
    if meters >= 1000:
        return f"{meters / 1000:.1f} kilometers"
    return f"{int(round(meters))} meters"


def _fmt_duration(seconds: float) -> str:
    mins = max(1, int(round(seconds / 60)))
    if mins >= 60:
        hrs = mins // 60
        rem = mins % 60
        return f"{hrs} hour{'s' if hrs > 1 else ''}" + (f" and {rem} minutes" if rem else "")
    return f"{mins} minute{'s' if mins > 1 else ''}"


def _hazard_label(cat: str) -> str:
    try:
        return HAZARD_CATEGORY_LABELS.get(HazardCategory(cat), "road hazard")
    except ValueError:
        return "road hazard"


def _parse_intent(text: str) -> tuple[str, str]:
    """Deterministic, transparent intent parser for CAMPA WALK road-safety voice commands."""
    q = " ".join(text.strip().lower().split())
    # Strip wake-word prefix (including common Indian-English STT spellings)
    q = re.sub(
        r"^(?:hey|hi|ok|okay|a)\s+(?:campa|camper|kampa|compass|campus)[,\s.]*",
        "",
        q,
    ).strip()
    if not q:
        return "HELP", ""

    if re.search(r"\b(go home|take me home|navigate home|route home|back home|head home|way home)\b", q):
        return "GO_HOME", ""

    dest_match = re.search(
        r"(?:i want to go to|want to go to|take me to|go to|navigate to|route to|directions to|how do i get to|way to|head to|take me)\s+(.+)",
        q,
    )
    if dest_match:
        dest = dest_match.group(1).strip(" .,!?")
        if dest in ("home", "my home", "my house"):
            return "GO_HOME", ""
        if dest:
            return "GO_DESTINATION", dest

    if re.search(
        r"\b(hazard|pothole|block|roadblock|obstacle|waterlog|danger|safe|alert|ahead|near me|around me)\b",
        q,
    ):
        return "HAZARDS_AHEAD", ""

    if re.search(r"\b(help|what can you do|commands|who are you)\b", q):
        return "HELP", ""

    return "OUT_OF_DOMAIN", q


def _verified_hazards_for_institute(institute_id: str) -> List[Dict[str, Any]]:
    verified_set = {s.value for s in VERIFIED_MAP_STATUSES}
    reports = repo.list_reports_by_institute(institute_id)
    return [r for r in reports if str(r.get("status", "")) in verified_set]


def _get_saved_home(uid: str) -> Optional[Dict[str, Any]]:
    db = require_firebase_db()
    home = db.reference(f"students/{uid}/homeLocation").get()
    return home if isinstance(home, dict) and "latitude" in home and "longitude" in home else None


@router.get("/home")
def get_home_location(user: AuthenticatedUser = Depends(require_student)):
    try:
        home = _get_saved_home(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {"home": home}


@router.put("/home")
def save_home_location(
    payload: HomeLocationRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    doc = {
        "label": payload.label.strip(),
        "latitude": round(payload.latitude, 6),
        "longitude": round(payload.longitude, 6),
        "updatedAt": utc_now_iso(),
    }
    try:
        db = require_firebase_db()
        db.reference(f"students/{user.uid}/homeLocation").set(doc)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {"home": doc}


@router.post("/query")
async def query_campa_assistant(
    payload: AssistantQueryRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """
    Real domain-grounded voice co-pilot endpoint for Android ('Hey Campa') and web demo.
    Never fabricates routes, turn instructions, or roadblocks.
    """
    intent, arg = _parse_intent(payload.query)

    if intent == "HELP":
        return {
            "intent": "HELP",
            "spoken_reply": (
                "Hi, I am Campa, your road safety co-pilot. You can ask me: "
                "Take me home, Navigate to a place, or Are there any hazards ahead?"
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "OUT_OF_DOMAIN":
        return {
            "intent": "OUT_OF_DOMAIN",
            "spoken_reply": (
                "I can only help with CAMPA WALK road safety, route navigation, "
                "and verified hazard alerts. Try saying: Take me home, or Any hazards ahead?"
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "HAZARDS_AHEAD":
        try:
            verified = _verified_hazards_for_institute(user.institute_id)
        except FirebaseUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc))

        if payload.current_lat is None or payload.current_lng is None:
            count = len(verified)
            msg = (
                f"I don't have your GPS location yet, so I cannot measure exact distance. "
                f"There are currently {count} verified active hazard report{'s' if count != 1 else ''} "
                "recorded by your institution."
            )
            return {
                "intent": "HAZARDS_AHEAD",
                "spoken_reply": msg,
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }

        nearby = []
        for h in verified:
            try:
                d = haversine_distance_meters(
                    payload.current_lat,
                    payload.current_lng,
                    float(h["latitude"]),
                    float(h["longitude"]),
                )
            except (KeyError, TypeError, ValueError):
                continue
            if d <= 1000.0:
                nearby.append(
                    {
                        "report_id": h.get("reportId"),
                        "category": h.get("category"),
                        "label": h.get("categoryLabel") or _hazard_label(str(h.get("category"))),
                        "location_label": h.get("locationLabel") or "",
                        "latitude": float(h["latitude"]),
                        "longitude": float(h["longitude"]),
                        "distance_meters": round(d, 1),
                    }
                )
        nearby.sort(key=lambda x: x["distance_meters"])

        if not nearby:
            spoken = (
                "No verified hazards are reported within 1 kilometer of your current position. "
                "Please remain alert, as unverified or unreported hazards may still exist."
            )
        else:
            top = nearby[:3]
            parts = [
                f"{item['label']} {_fmt_distance(item['distance_meters'])} away"
                + (f" near {item['location_label']}" if item["location_label"] else "")
                for item in top
            ]
            spoken = (
                f"Caution: I found {len(nearby)} verified hazard{'s' if len(nearby) != 1 else ''} nearby. "
                + "; ".join(parts)
                + ". Keep your eyes on the road."
            )

        return {
            "intent": "HAZARDS_AHEAD",
            "spoken_reply": spoken,
            "steps": [],
            "hazards_ahead": nearby,
            "route": None,
        }

    # Route intents: GO_HOME or GO_DESTINATION
    if payload.current_lat is None or payload.current_lng is None:
        return {
            "intent": intent,
            "spoken_reply": (
                "I need your live GPS location before I can calculate your route. "
                "Please enable location permission and ask again."
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "GO_HOME":
        try:
            home = _get_saved_home(user.uid)
        except FirebaseUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc))

        if not home:
            return {
                "intent": "GO_HOME_MISSING",
                "spoken_reply": (
                    "You have not saved your Home address yet. "
                    "Please open the Campa Assistant panel or your Profile to save Home first."
                ),
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        dest_lat = float(home["latitude"])
        dest_lng = float(home["longitude"])
        dest_label = home.get("label") or "Home"
    else:
        try:
            places = await geocode_place(arg, limit=1)
        except RoutingServiceError as exc:
            return {
                "intent": "ERROR",
                "spoken_reply": f"I could not look up {arg} right now. {exc}",
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        if not places:
            return {
                "intent": "NOT_FOUND",
                "spoken_reply": f"I could not find a location called {arg}. Please try a clearer place name.",
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        dest_lat = float(places[0]["lat"])
        dest_lng = float(places[0]["lng"])
        dest_label = places[0].get("display_name", arg).split(",")[0]

    # Pick supported travel category (never silently substitute two_wheeler on ORS)
    category = payload.travel_category
    if category is None:
        try:
            category = TravelCategory(user.preferred_travel_category or "pedestrian")
        except ValueError:
            category = TravelCategory.PEDESTRIAN

    try:
        route = await fetch_ors_route_with_instructions(
            origin_lat=payload.current_lat,
            origin_lng=payload.current_lng,
            dest_lat=dest_lat,
            dest_lng=dest_lng,
            travel_category=category,
        )
    except UnsupportedProfileError:
        return {
            "intent": "UNSUPPORTED_PROFILE",
            "spoken_reply": (
                f"OpenRouteService does not provide a dedicated voice routing profile for "
                f"{category.value.replace('_', ' ')}. Please switch to pedestrian, cyclist, or car mode."
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }
    except RoutingServiceError as exc:
        return {
            "intent": "ERROR",
            "spoken_reply": f"I could not fetch a live route right now. {exc}",
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    # Match verified hazards along the live route & attempt real avoid_polygons detour
    verified = _verified_hazards_for_institute(user.institute_id)
    polyline = route["coordinates"]
    on_route_hazards: List[Dict[str, Any]] = []
    for h in verified:
        try:
            hlat, hlng = float(h["latitude"]), float(h["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        dist_to_line = min_distance_to_polyline_meters(hlat, hlng, polyline)
        if dist_to_line <= 150.0:
            dist_from_user = haversine_distance_meters(
                payload.current_lat, payload.current_lng, hlat, hlng
            )
            on_route_hazards.append(
                {
                    "report_id": h.get("reportId"),
                    "category": h.get("category"),
                    "label": h.get("categoryLabel") or _hazard_label(str(h.get("category"))),
                    "location_label": h.get("locationLabel") or "",
                    "latitude": hlat,
                    "longitude": hlng,
                    "distance_from_route_meters": round(dist_to_line, 1),
                    "distance_from_user_meters": round(dist_from_user, 1),
                }
            )
    on_route_hazards.sort(key=lambda x: x["distance_from_user_meters"])

    detour_used = False
    if on_route_hazards:
        avoid_poly, _ = build_avoid_multipolygon(
            [
                {
                    "report_id": x["report_id"],
                    "status": "VERIFIED",
                    "latitude": x["latitude"],
                    "longitude": x["longitude"],
                }
                for x in on_route_hazards
                if x["distance_from_route_meters"] <= 85.0
            ],
            origin_lat=payload.current_lat,
            origin_lng=payload.current_lng,
            dest_lat=dest_lat,
            dest_lng=dest_lng,
        )
        if avoid_poly:
            try:
                detour_route = await fetch_ors_route_with_instructions(
                    origin_lat=payload.current_lat,
                    origin_lng=payload.current_lng,
                    dest_lat=dest_lat,
                    dest_lng=dest_lng,
                    travel_category=category,
                    avoid_polygons=avoid_poly,
                )
                route = detour_route
                detour_used = True
            except RoutingServiceError:
                detour_used = False

    dist_text = _fmt_distance(route["distance_meters"])
    dur_text = _fmt_duration(route["duration_seconds"])
    first_step = route["steps"][0]["instruction"] if route["steps"] else ""

    if detour_used:
        first_haz = on_route_hazards[0]
        spoken = (
            f"Caution: there is a verified {first_haz['label']} along the normal path, "
            f"so I rerouted you around it to {dest_label}. "
            f"Distance is {dist_text}, about {dur_text}."
        )
    elif on_route_hazards:
        first_haz = on_route_hazards[0]
        spoken = (
            f"Route to {dest_label} is {dist_text}, about {dur_text}. "
            f"Warning: {len(on_route_hazards)} verified hazard"
            f"{'s are' if len(on_route_hazards) != 1 else ' is'} near your path, "
            f"starting with {first_haz['label']} {_fmt_distance(first_haz['distance_from_user_meters'])} away."
        )
    else:
        spoken = (
            f"Route to {dest_label} is {dist_text}, about {dur_text}. "
            "No verified hazards are reported on this path."
        )

    if first_step:
        spoken += f" First step: {first_step}."

    return {
        "intent": intent,
        "destination_label": dest_label,
        "detour_used": detour_used,
        "spoken_reply": spoken,
        "steps": route["steps"],
        "hazards_ahead": on_route_hazards,
        "route": {
            "route_id": route["route_id"],
            "distance_meters": route["distance_meters"],
            "duration_seconds": route["duration_seconds"],
            "coordinates": route["coordinates"],
            "is_hazard_detour": route["is_hazard_detour"],
        },
        "disclaimer": (
            "Campa is an assistive voice guide. Always keep your eyes on the road and follow traffic laws."
        ),
    }
