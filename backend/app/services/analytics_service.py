from collections import Counter, defaultdict
from typing import Any, Dict, List

from app.core.constants import HAZARD_CATEGORY_LABELS, HazardCategory, ReportStatus
from app.utils.geo import corridor_grid_key


def compute_dashboard_metrics(reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute real overview metrics strictly from persisted database records."""
    total = len(reports)
    status_counts = Counter(r.get("status", "") for r in reports)
    category_counts = Counter(r.get("category", "other_hazards") for r in reports)

    category_distribution = []
    for cat in HazardCategory:
        count = category_counts.get(cat.value, 0)
        if count > 0 or total == 0:
            category_distribution.append(
                {
                    "category": cat.value,
                    "label": HAZARD_CATEGORY_LABELS[cat],
                    "count": count,
                }
            )

    corridors = _compute_corridor_concentration(reports)

    return {
        "total_reports": total,
        "pending_reviews": status_counts.get(ReportStatus.SUBMITTED.value, 0)
        + status_counts.get(ReportStatus.UNDER_REVIEW.value, 0),
        "verified_hazards": status_counts.get(ReportStatus.VERIFIED.value, 0),
        "assigned_issues": status_counts.get(ReportStatus.ACTION_ASSIGNED.value, 0),
        "resolved_issues": status_counts.get(ReportStatus.RESOLVED.value, 0),
        "rejected_reports": status_counts.get(ReportStatus.REJECTED.value, 0),
        "status_breakdown": {s.value: status_counts.get(s.value, 0) for s in ReportStatus},
        "category_distribution": category_distribution,
        "geographic_concentration": corridors,
    }


def compute_analytics(reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute time-series, category, status, and corridor analytics from real records."""
    if not reports:
        return {
            "has_data": False,
            "total_reports": 0,
            "category_distribution": [],
            "submission_trends": [],
            "verification_trends": [],
            "resolution_trends": [],
            "corridor_concentration": [],
        }

    category_counts = Counter(r.get("category", "other_hazards") for r in reports)
    category_distribution = [
        {
            "category": cat,
            "label": _safe_category_label(cat),
            "count": count,
        }
        for cat, count in category_counts.most_common()
    ]

    submissions_by_date: Counter[str] = Counter()
    verifications_by_date: Counter[str] = Counter()
    resolutions_by_date: Counter[str] = Counter()

    for report in reports:
        sub_date = _iso_date_prefix(report.get("submittedAt"))
        if sub_date:
            submissions_by_date[sub_date] += 1

        verified_at = report.get("verifiedAt")
        if verified_at:
            ver_date = _iso_date_prefix(verified_at)
            if ver_date:
                verifications_by_date[ver_date] += 1

        resolved_at = report.get("resolvedAt")
        if resolved_at:
            res_date = _iso_date_prefix(resolved_at)
            if res_date:
                resolutions_by_date[res_date] += 1

    all_dates = sorted(
        set(submissions_by_date.keys())
        | set(verifications_by_date.keys())
        | set(resolutions_by_date.keys())
    )

    return {
        "has_data": True,
        "total_reports": len(reports),
        "category_distribution": category_distribution,
        "submission_trends": [
            {"date": d, "count": submissions_by_date.get(d, 0)} for d in all_dates
        ],
        "verification_trends": [
            {"date": d, "count": verifications_by_date.get(d, 0)} for d in all_dates
        ],
        "resolution_trends": [
            {"date": d, "count": resolutions_by_date.get(d, 0)} for d in all_dates
        ],
        "corridor_concentration": _compute_corridor_concentration(reports),
    }


def _compute_corridor_concentration(reports: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    buckets: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"count": 0, "verified_count": 0, "lat_sum": 0.0, "lng_sum": 0.0, "categories": Counter()}
    )
    for report in reports:
        try:
            lat = float(report["latitude"])
            lng = float(report["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        key = corridor_grid_key(lat, lng, precision=3)
        bucket = buckets[key]
        bucket["count"] += 1
        bucket["lat_sum"] += lat
        bucket["lng_sum"] += lng
        if report.get("status") in (ReportStatus.VERIFIED.value, ReportStatus.ACTION_ASSIGNED.value):
            bucket["verified_count"] += 1
        bucket["categories"][report.get("category", "other_hazards")] += 1

    results = []
    for key, b in buckets.items():
        top_cat, _ = b["categories"].most_common(1)[0]
        results.append(
            {
                "corridor_id": key,
                "center_lat": round(b["lat_sum"] / b["count"], 5),
                "center_lng": round(b["lng_sum"] / b["count"], 5),
                "report_count": b["count"],
                "verified_count": b["verified_count"],
                "dominant_category": _safe_category_label(top_cat),
            }
        )
    results.sort(key=lambda x: x["report_count"], reverse=True)
    return results[:15]


def _iso_date_prefix(value: Any) -> str | None:
    if not isinstance(value, str) or len(value) < 10:
        return None
    return value[:10]


def _safe_category_label(category_value: str) -> str:
    try:
        return HAZARD_CATEGORY_LABELS[HazardCategory(category_value)]
    except ValueError:
        return category_value.replace("_", " ").title()
