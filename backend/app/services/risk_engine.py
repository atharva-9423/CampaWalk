"""
Explainable Route Risk Assessment Engine.

Per Master PRD Section 9:
- Uses a transparent, explainable rule-based scoring methodology by default.
- Never claims a Scikit-learn ML model is trained or accurate without sufficient
  validated real-world training records.
- Clearly distinguishes verified hazards, unverified reports, outdated reports,
  and insufficient data coverage.
- Never labels any route as "completely safe".
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.core.constants import (
    HAZARD_BASE_SEVERITY,
    HAZARD_CATEGORY_LABELS,
    ROAD_USER_MULTIPLIERS,
    VERIFIED_MAP_STATUSES,
    HazardCategory,
    ReportStatus,
    TravelCategory,
)
from app.utils.geo import min_distance_to_polyline_meters, parse_iso_datetime


def _get_default_risk_params() -> Tuple[float, int]:
    try:
        from app.core.config import get_settings

        settings = get_settings()
        return settings.RISK_CORRIDOR_RADIUS_METERS, settings.RISK_OUTDATED_THRESHOLD_DAYS
    except Exception:
        return 150.0, 30


class RiskModelMetadata:
    """Documents the exact scoring methodology in use."""

    MODE = "explainable_rule_based"
    ML_MODEL_TRAINED = False
    ML_NOTE = (
        "Scikit-learn inference is reserved for future use once sufficient verified, "
        "labeled institutional hazard data exists for training and cross-validation. "
        "Current assessments use a transparent rule-based formula."
    )


def _recency_weight(submitted_at: Optional[str], outdated_days: int) -> Tuple[float, bool, Optional[int]]:
    dt = parse_iso_datetime(submitted_at)
    if dt is None:
        return 0.5, True, None
    age_days = max(0, int((datetime.now(timezone.utc) - dt).total_seconds() // 86400))
    is_outdated = age_days > outdated_days
    if age_days <= 7:
        return 1.0, False, age_days
    if age_days <= outdated_days:
        return 0.78, False, age_days
    if age_days <= outdated_days * 3:
        return 0.45, True, age_days
    return 0.25, True, age_days


def _verification_weight(status_str: str) -> Tuple[float, str]:
    try:
        status_enum = ReportStatus(status_str)
    except ValueError:
        return 0.4, "unverified"

    if status_enum in (ReportStatus.VERIFIED, ReportStatus.ACTION_ASSIGNED):
        return 1.0, "verified"
    if status_enum == ReportStatus.UNDER_REVIEW:
        return 0.65, "under_review"
    if status_enum == ReportStatus.SUBMITTED:
        return 0.45, "unverified"
    return 0.0, "inactive"


def _proximity_weight(distance_meters: float, radius_meters: float) -> float:
    if distance_meters <= radius_meters * 0.25:
        return 1.0
    if distance_meters <= radius_meters * 0.6:
        return 0.75
    return 0.5


def assess_single_route(
    route: Dict[str, Any],
    all_reports: List[Dict[str, Any]],
    travel_category: TravelCategory,
    corridor_radius: Optional[float] = None,
    outdated_days: Optional[int] = None,
) -> Dict[str, Any]:
    """Assess one real route against actual active Firebase RTDB hazard records."""
    default_radius, default_outdated = _get_default_risk_params()
    corridor_radius = default_radius if corridor_radius is None else corridor_radius
    outdated_days = default_outdated if outdated_days is None else outdated_days

    coords_raw = route.get("coordinates") or []
    polyline: List[Tuple[float, float]] = [
        (float(pt[0]), float(pt[1])) for pt in coords_raw if isinstance(pt, (list, tuple)) and len(pt) >= 2
    ]

    # Sample very dense polylines conservatively only to keep distance matching responsive
    if len(polyline) > 600:
        step = max(1, len(polyline) // 600)
        sampled = polyline[::step]
        if sampled[-1] != polyline[-1]:
            sampled.append(polyline[-1])
        polyline = sampled

    # Strict verification gate: only institution-verified / action-assigned hazards affect routing
    verified_statuses = {s.value for s in VERIFIED_MAP_STATUSES}
    matched_hazards: List[Dict[str, Any]] = []
    verified_count = 0
    unverified_count = 0
    outdated_count = 0
    weighted_contributions = 0.0

    for report in all_reports:
        status_str = str(report.get("status", ""))
        if status_str not in verified_statuses:
            continue

        try:
            lat = float(report["latitude"])
            lng = float(report["longitude"])
        except (KeyError, TypeError, ValueError):
            continue

        distance = min_distance_to_polyline_meters(lat, lng, polyline)
        if distance > corridor_radius:
            continue

        try:
            cat_enum = HazardCategory(report.get("category", "other_hazards"))
        except ValueError:
            cat_enum = HazardCategory.OTHER

        base_severity = HAZARD_BASE_SEVERITY.get(cat_enum, 5.0)
        user_mult = ROAD_USER_MULTIPLIERS.get(travel_category, {}).get(cat_enum, 1.0)
        ver_weight, ver_group = _verification_weight(status_str)
        rec_weight, is_outdated, age_days = _recency_weight(report.get("submittedAt"), outdated_days)
        prox_weight = _proximity_weight(distance, corridor_radius)

        contribution = base_severity * user_mult * ver_weight * rec_weight * prox_weight
        weighted_contributions += contribution

        if ver_group == "verified":
            verified_count += 1
        else:
            unverified_count += 1
        if is_outdated:
            outdated_count += 1

        matched_hazards.append(
            {
                "report_id": report.get("reportId"),
                "category": cat_enum.value,
                "category_label": HAZARD_CATEGORY_LABELS.get(cat_enum, cat_enum.value),
                "status": status_str,
                "verification_state": ver_group,
                "is_outdated": is_outdated,
                "age_days": age_days,
                "distance_to_route_meters": round(distance, 1),
                "latitude": lat,
                "longitude": lng,
                "location_label": report.get("locationLabel"),
                "contribution_score": round(contribution, 2),
                "submitted_at": report.get("submittedAt"),
            }
        )

    matched_hazards.sort(key=lambda h: h["contribution_score"], reverse=True)

    total_matched = len(matched_hazards)
    distance_km = max(0.2, float(route.get("distance_meters", 0.0)) / 1000.0)

    if total_matched == 0:
        return {
            "route_id": route.get("route_id"),
            "name": route.get("name"),
            "distance_meters": route.get("distance_meters"),
            "duration_seconds": route.get("duration_seconds"),
            "risk_score": None,
            "risk_level": "INSUFFICIENT_DATA",
            "data_coverage": "No reported hazards found along this corridor within the database.",
            "confidence": "limited",
            "safety_disclaimer": (
                "No hazards are currently recorded within "
                f"{int(corridor_radius)} m of this route. Absence of reports does not mean "
                "a route is completely safe; always stay alert to real-world road conditions."
            ),
            "methodology": {
                "mode": RiskModelMetadata.MODE,
                "ml_model_trained": RiskModelMetadata.ML_MODEL_TRAINED,
                "note": RiskModelMetadata.ML_NOTE,
                "corridor_radius_meters": corridor_radius,
            },
            "counts": {
                "total_relevant_reports": 0,
                "verified_hazards": 0,
                "unverified_reports": 0,
                "outdated_reports": 0,
            },
            "explanatory_factors": [
                f"Checked all institution-verified hazards within {int(corridor_radius)} m of the route.",
                "Zero verified hazards matched this corridor. Pending or rejected reports are excluded until approved.",
            ],
            "matched_hazards": [],
        }

    # Normalize transparently onto 0..100 scale combining cumulative load & density per km
    density_factor = weighted_contributions / max(1.0, distance_km ** 0.5)
    raw_score = min(100.0, round(density_factor * 4.2, 1))

    if raw_score >= 65:
        risk_level = "ELEVATED_HIGH"
    elif raw_score >= 35:
        risk_level = "MODERATE"
    else:
        risk_level = "LOWER_RELATIVE"

    if verified_count >= 2 and outdated_count < total_matched:
        confidence = "moderate"
        coverage_text = (
            f"Based on {verified_count} verified and {unverified_count} unverified/under-review "
            f"record(s) within {int(corridor_radius)} m."
        )
    else:
        confidence = "limited"
        coverage_text = (
            f"Limited evidence: {verified_count} verified, {unverified_count} unverified/under-review"
            + (f", {outdated_count} outdated (>{outdated_days} days)" if outdated_count else "")
            + "."
        )

    factors: List[str] = [
        f"Evaluated for travel category: {travel_category.value.replace('_', ' ').title()}.",
        f"Matched {total_matched} active report(s) within {int(corridor_radius)} m of the route.",
    ]
    if verified_count:
        factors.append(f"{verified_count} hazard(s) are administrator-verified (weighted higher than unverified reports).")
    if unverified_count:
        factors.append(f"{unverified_count} report(s) are still unverified or under review (weighted conservatively).")
    if outdated_count:
        factors.append(f"{outdated_count} report(s) are older than {outdated_days} days and may no longer reflect current conditions.")
    top_hazard = matched_hazards[0]
    factors.append(
        f"Highest contributing factor: {top_hazard['category_label']} "
        f"({top_hazard['distance_to_route_meters']} m from route, status: {top_hazard['status']})."
    )

    return {
        "route_id": route.get("route_id"),
        "name": route.get("name"),
        "distance_meters": route.get("distance_meters"),
        "duration_seconds": route.get("duration_seconds"),
        "risk_score": raw_score,
        "risk_level": risk_level,
        "data_coverage": coverage_text,
        "confidence": confidence,
        "safety_disclaimer": (
            "This assessment is an informational aid derived solely from recorded reports, "
            "not a guarantee of safety. Never describe or treat any route as completely safe."
        ),
        "methodology": {
            "mode": RiskModelMetadata.MODE,
            "ml_model_trained": RiskModelMetadata.ML_MODEL_TRAINED,
            "note": RiskModelMetadata.ML_NOTE,
            "corridor_radius_meters": corridor_radius,
            "outdated_threshold_days": outdated_days,
        },
        "counts": {
            "total_relevant_reports": total_matched,
            "verified_hazards": verified_count,
            "unverified_reports": unverified_count,
            "outdated_reports": outdated_count,
        },
        "explanatory_factors": factors,
        "matched_hazards": matched_hazards,
    }


def assess_routes(
    routes: List[Dict[str, Any]],
    all_reports: List[Dict[str, Any]],
    travel_category: TravelCategory,
) -> List[Dict[str, Any]]:
    assessments = [assess_single_route(route, all_reports, travel_category) for route in routes]
    route_meta = {r.get("route_id"): r for r in routes}

    # Add comparative ordering hint without falsely claiming absolute safety
    scored = [a for a in assessments if a["risk_score"] is not None]
    any_verified_hazard = any((a.get("counts") or {}).get("verified_hazards", 0) > 0 for a in assessments)

    if len(assessments) >= 2:
        if scored:
            min_score = min(a["risk_score"] for a in scored)
            for a in assessments:
                if a["risk_score"] is None:
                    a["comparative_note"] = (
                        "Zero active hazard reports recorded along this option (data coverage limited; "
                        "does not guarantee complete safety)."
                        if any_verified_hazard
                        else "No hazard reports recorded along this option (data insufficient)."
                    )
                elif a["risk_score"] == min_score:
                    a["comparative_note"] = (
                        "Lowest relative recorded-hazard exposure among scored routes."
                    )
                else:
                    diff = round(a["risk_score"] - min_score, 1)
                    a["comparative_note"] = (
                        f"+{diff} higher relative score than the lowest-exposure option."
                    )

    for a in assessments:
        meta = route_meta.get(a.get("route_id")) or {}
        if meta.get("is_hazard_detour"):
            a["is_hazard_detour"] = True
            a["avoided_hazard_count"] = meta.get("avoided_hazard_count", 0)
    return assessments


def select_recommended_route_id(assessments: List[Dict[str, Any]]) -> Optional[str]:
    """
    Pick the route with the lowest recorded-hazard exposure (tie-broken by shortest duration).
    When one route has recorded hazards and another has zero matched reports (None / INSUFFICIENT_DATA),
    prefer the zero-recorded-hazard option ONLY as a lower-exposure comparison — callers must still
    display the honest data-coverage disclaimer.
    """
    if not assessments:
        return None
    if len(assessments) == 1:
        return assessments[0].get("route_id")

    any_has_score = any(a.get("risk_score") is not None for a in assessments)
    if not any_has_score:
        # No hazard records on any route — default to the fastest route
        best = min(
            assessments,
            key=lambda a: (float(a.get("duration_seconds") or float("inf")), float(a.get("distance_meters") or float("inf"))),
        )
        return best.get("route_id")

    def rank_key(a: Dict[str, Any]) -> Tuple[float, int, float]:
        score = 0.0 if a.get("risk_score") is None else float(a["risk_score"])
        verified = int((a.get("counts") or {}).get("verified_hazards", 0))
        duration = float(a.get("duration_seconds") or float("inf"))
        return (score, verified, duration)

    best = min(assessments, key=rank_key)
    return best.get("route_id")
