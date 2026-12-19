from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import get_settings
from app.core.constants import ALLOWED_STATUS_TRANSITIONS, ReportStatus
from app.core.firebase import FirebaseUnavailableError, get_firebase_status, send_fcm_notification
from app.core.security import AuthenticatedUser, require_institute_admin
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.report import (
    CoverageConfigUpdateRequest,
    IssueAssignRequest,
    ReportStatusUpdateRequest,
)
from app.services.analytics_service import compute_analytics, compute_dashboard_metrics
from app.services.routing_service import get_provider_profile_support
from app.utils.geo import is_within_bounds, utc_now_iso

router = APIRouter(prefix="/institute", tags=["Institute Administration"])
repo = FirebaseRepository()


def _get_authorized_report(report_id: str, admin: AuthenticatedUser) -> dict:
    report = repo.get_report(report_id)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hazard report not found.")
    if report.get("instituteId") != admin.institute_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access reports belonging to another institution.",
        )
    return report


def _format_admin_report(report: dict, issue: Optional[dict] = None) -> dict:
    history_raw = report.get("statusHistory") or {}
    history = (
        [v for v in history_raw.values() if isinstance(v, dict)]
        if isinstance(history_raw, dict)
        else []
    )
    history.sort(key=lambda item: item.get("timestamp") or "")
    return {
        **report,
        "statusHistory": history,
        "issue": issue,
    }


@router.get("/dashboard")
def get_institute_dashboard(admin: AuthenticatedUser = Depends(require_institute_admin)):
    try:
        reports = repo.list_reports_by_institute(admin.institute_id)
        institute = repo.get_institute(admin.institute_id) or {}
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    metrics = compute_dashboard_metrics(reports)
    recent_reports = [_format_admin_report(r) for r in reports[:6]]

    return {
        "institute": {
            "instituteId": admin.institute_id,
            "instituteName": institute.get("instituteName", ""),
            "institutionCode": institute.get("institutionCode", ""),
        },
        "metrics": metrics,
        "recent_reports": recent_reports,
    }


@router.get("/reports")
def list_institute_reports(
    search: Optional[str] = Query(None, max_length=120),
    category: Optional[str] = Query(None, max_length=60),
    status_filter: Optional[str] = Query(None, alias="status", max_length=40),
    date_from: Optional[str] = Query(None, max_length=20),
    date_to: Optional[str] = Query(None, max_length=20),
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        reports = repo.list_reports_by_institute(admin.institute_id)
        issues = repo.list_issues_by_institute(admin.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    issue_by_report = {i.get("reportId"): i for i in issues if i.get("reportId")}

    filtered = []
    search_q = (search or "").strip().lower()
    for r in reports:
        if category and r.get("category") != category:
            continue
        if status_filter and r.get("status") != status_filter:
            continue
        sub_date = (r.get("submittedAt") or "")[:10]
        if date_from and sub_date and sub_date < date_from:
            continue
        if date_to and sub_date and sub_date > date_to:
            continue
        if search_q:
            haystack = " ".join(
                [
                    str(r.get("reportId", "")),
                    str(r.get("description", "")),
                    str(r.get("locationLabel", "")),
                    str(r.get("categoryLabel", "")),
                    str(r.get("studentName", "")),
                ]
            ).lower()
            if search_q not in haystack:
                continue
        filtered.append(_format_admin_report(r, issue_by_report.get(r.get("reportId"))))

    return {"reports": filtered, "total": len(filtered)}


@router.get("/reports/{report_id}")
def get_institute_report_detail(
    report_id: str,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        report = _get_authorized_report(report_id, admin)
        issue = repo.get_issue_by_report(report_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return _format_admin_report(report, issue)


@router.patch("/reports/{report_id}/status")
def update_report_status(
    report_id: str,
    payload: ReportStatusUpdateRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        report = _get_authorized_report(report_id, admin)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    try:
        current_status = ReportStatus(report.get("status", ReportStatus.SUBMITTED.value))
    except ValueError:
        current_status = ReportStatus.SUBMITTED

    target_status = payload.status
    if target_status != current_status and target_status not in ALLOWED_STATUS_TRANSITIONS[current_status]:
        allowed = [s.value for s in ALLOWED_STATUS_TRANSITIONS[current_status]]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Cannot transition report from {current_status.value} to {target_status.value}. "
                f"Allowed next states: {allowed or 'none (terminal state)'}."
            ),
        )

    effective_rejection_reason = (
        (payload.rejection_reason or "").strip()
        or (payload.admin_notes or "").strip()
        or "Rejected during institutional review."
    )

    if target_status == ReportStatus.RESOLVED and not (payload.resolution_description or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A resolution description is required before marking a hazard as resolved.",
        )

    now = utc_now_iso()
    updates = {"status": target_status.value}
    if payload.admin_notes is not None:
        updates["adminNotes"] = payload.admin_notes.strip()
    if payload.duplicate_of_report_id is not None:
        updates["duplicateOfReportId"] = payload.duplicate_of_report_id.strip() or None
    if target_status == ReportStatus.VERIFIED and not report.get("verifiedAt"):
        updates["verifiedAt"] = now
        updates["verifiedBy"] = admin.full_name
    if target_status == ReportStatus.REJECTED:
        updates["rejectionReason"] = effective_rejection_reason
        updates["rejectedAt"] = now
        updates["rejectedBy"] = admin.full_name
    if target_status == ReportStatus.RESOLVED:
        updates["resolutionDescription"] = (payload.resolution_description or "").strip()
        updates["resolvedAt"] = now
        updates["resolvedBy"] = admin.full_name

    updated = repo.update_report(report_id, updates)
    history_note = (
        (payload.admin_notes or "").strip()
        or (effective_rejection_reason if target_status == ReportStatus.REJECTED else "")
        or (payload.resolution_description or "").strip()
        or f"Status updated to {target_status.value}."
    )
    repo.append_status_history(
        report_id,
        {
            "status": target_status.value,
            "changedBy": admin.profile_id,
            "changedByName": admin.full_name,
            "changedByRole": "institute_admin",
            "note": history_note.strip(),
            "timestamp": now,
        },
    )

    if target_status == ReportStatus.RESOLVED:
        repo.upsert_issue_record(
            report_id,
            {
                "instituteId": admin.institute_id,
                "status": target_status.value,
                "resolutionDescription": updates.get("resolutionDescription"),
                "resolvedAt": now,
            },
        )

    repo.log_admin_activity(
        institute_id=admin.institute_id,
        admin_uid=admin.uid,
        admin_name=admin.full_name,
        action="REPORT_STATUS_UPDATED",
        target_id=report_id,
        details={"from": current_status.value, "to": target_status.value},
    )

    # Notify reporting student using real persisted notification (+ best-effort FCM)
    student_uid = report.get("studentUid")
    if student_uid:
        notif_title = f"Report {report_id}: {target_status.value.replace('_', ' ').title()}"
        notif_body = history_note.strip()
        repo.create_notification(
            recipient_uid=student_uid,
            title=notif_title,
            message=notif_body,
            metadata={"reportId": report_id, "status": target_status.value},
        )
        fcm_token = repo.get_fcm_token(student_uid)
        if fcm_token:
            send_fcm_notification(fcm_token, notif_title, notif_body, {"reportId": report_id})

    issue = repo.get_issue_by_report(report_id)
    return _format_admin_report(updated, issue)


@router.post("/reports/{report_id}/assign")
def assign_report_issue(
    report_id: str,
    payload: IssueAssignRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        report = _get_authorized_report(report_id, admin)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    current_status = report.get("status")
    if current_status not in (ReportStatus.VERIFIED.value, ReportStatus.ACTION_ASSIGNED.value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reports must be VERIFIED before assigning remedial action.",
        )

    now = utc_now_iso()
    issue = repo.upsert_issue_record(
        report_id,
        {
            "instituteId": admin.institute_id,
            "assignedTo": payload.assigned_to.strip(),
            "department": (payload.department or "").strip(),
            "actionNotes": (payload.action_notes or "").strip(),
            "assignedBy": admin.full_name,
            "assignedAt": now,
            "status": ReportStatus.ACTION_ASSIGNED.value,
        },
    )

    updated = repo.update_report(
        report_id,
        {
            "status": ReportStatus.ACTION_ASSIGNED.value,
            "assignedTo": payload.assigned_to.strip(),
            "assignedDepartment": (payload.department or "").strip(),
        },
    )
    repo.append_status_history(
        report_id,
        {
            "status": ReportStatus.ACTION_ASSIGNED.value,
            "changedBy": admin.profile_id,
            "changedByName": admin.full_name,
            "changedByRole": "institute_admin",
            "note": (
                f"Assigned to {payload.assigned_to.strip()}"
                + (f" ({payload.department.strip()})" if payload.department else "")
                + (f". {payload.action_notes.strip()}" if payload.action_notes else "")
            ),
            "timestamp": now,
        },
    )

    repo.log_admin_activity(
        institute_id=admin.institute_id,
        admin_uid=admin.uid,
        admin_name=admin.full_name,
        action="ISSUE_ASSIGNED",
        target_id=report_id,
        details={"assignedTo": payload.assigned_to.strip(), "department": payload.department},
    )

    student_uid = report.get("studentUid")
    if student_uid:
        notif_title = f"Report {report_id}: Action Assigned"
        notif_body = f"Assigned to {payload.assigned_to.strip()} for resolution."
        repo.create_notification(
            recipient_uid=student_uid,
            title=notif_title,
            message=notif_body,
            metadata={"reportId": report_id, "status": ReportStatus.ACTION_ASSIGNED.value},
        )
        fcm_token = repo.get_fcm_token(student_uid)
        if fcm_token:
            send_fcm_notification(fcm_token, notif_title, notif_body, {"reportId": report_id})

    return _format_admin_report(updated, issue)


@router.delete("/reports/{report_id}")
def delete_institute_report(
    report_id: str,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    """Permanently delete a hazard report, linked issues, and stored photograph."""
    try:
        report = _get_authorized_report(report_id, admin)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    image_deleted = False
    image_url = str(report.get("imageUrl") or "")
    if "/reports/images/" in image_url:
        image_id = image_url.rsplit("/", 1)[-1].split("?", 1)[0]
        if image_id:
            try:
                image_deleted = repo.delete_hazard_image_firestore(image_id)
            except Exception:
                image_deleted = False

    try:
        deleted_issues = repo.delete_report(report_id)
        repo.log_admin_activity(
            institute_id=admin.institute_id,
            admin_uid=admin.uid,
            admin_name=admin.full_name,
            action="REPORT_DELETED",
            target_id=report_id,
            details={"category": report.get("category"), "status": report.get("status"), "deletedIssues": deleted_issues},
        )
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    return {
        "deleted": True,
        "report_id": report_id,
        "deleted_issues": deleted_issues,
        "image_deleted": image_deleted,
    }


@router.get("/analytics")
def get_institute_analytics(admin: AuthenticatedUser = Depends(require_institute_admin)):
    try:
        reports = repo.list_reports_by_institute(admin.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return compute_analytics(reports)


@router.get("/hazards/map")
def get_safety_map_hazards(
    category: Optional[str] = Query(None, max_length=60),
    status_filter: Optional[str] = Query(None, alias="status", max_length=40),
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    try:
        institute = repo.get_institute(admin.institute_id) or {}
        reports = repo.list_reports_by_institute(admin.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    coverage = institute.get("coverageConfiguration")
    hazards = []
    for r in reports:
        if category and r.get("category") != category:
            continue
        if status_filter and r.get("status") != status_filter:
            continue
        try:
            lat = float(r["latitude"])
            lng = float(r["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        if not is_within_bounds(lat, lng, coverage):
            continue
        hazards.append(
            {
                "reportId": r.get("reportId"),
                "category": r.get("category"),
                "categoryLabel": r.get("categoryLabel"),
                "description": r.get("description"),
                "latitude": lat,
                "longitude": lng,
                "locationLabel": r.get("locationLabel"),
                "status": r.get("status"),
                "imageUrl": r.get("imageUrl"),
                "submittedAt": r.get("submittedAt"),
                "updatedAt": r.get("updatedAt"),
            }
        )

    return {
        "coverage_configuration": coverage,
        "hazards": hazards,
        "total": len(hazards),
    }


@router.get("/users")
def list_institution_users(admin: AuthenticatedUser = Depends(require_institute_admin)):
    try:
        students = repo.list_students_by_institute(admin.institute_id)
        administrators = repo.list_admins_by_institute(admin.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {
        "students": students,
        "administrators": administrators,
    }


@router.get("/settings")
def get_institution_settings(admin: AuthenticatedUser = Depends(require_institute_admin)):
    try:
        institute = repo.get_institute(admin.institute_id) or {}
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    settings = get_settings()
    return {
        "institute": {
            "instituteId": admin.institute_id,
            "instituteName": institute.get("instituteName", ""),
            "institutionCode": institute.get("institutionCode", ""),
            "city": institute.get("city"),
            "state": institute.get("state"),
            "coverageConfiguration": institute.get("coverageConfiguration"),
        },
        "service_status": {
            "firebase": get_firebase_status(),
            "routing": get_provider_profile_support(),
            "corridor_radius_meters": settings.RISK_CORRIDOR_RADIUS_METERS,
            "outdated_threshold_days": settings.RISK_OUTDATED_THRESHOLD_DAYS,
        },
    }


@router.patch("/settings/coverage")
def update_institution_coverage(
    payload: CoverageConfigUpdateRequest,
    admin: AuthenticatedUser = Depends(require_institute_admin),
):
    if payload.min_lat >= payload.max_lat or payload.min_lng >= payload.max_lng:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Minimum coordinates must be strictly less than maximum coordinates.",
        )
    try:
        updated = repo.update_institute_coverage(admin.institute_id, payload.model_dump())
        repo.log_admin_activity(
            institute_id=admin.institute_id,
            admin_uid=admin.uid,
            admin_name=admin.full_name,
            action="COVERAGE_CONFIG_UPDATED",
            target_id=admin.institute_id,
            details=updated,
        )
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"coverage_configuration": updated}
