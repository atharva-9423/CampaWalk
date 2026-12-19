import base64
import io
import logging
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import Response
from PIL import Image, UnidentifiedImageError

logger = logging.getLogger(__name__)

from app.core.config import get_settings
from app.core.constants import (
    ALLOWED_IMAGE_MIME_TYPES,
    HAZARD_CATEGORY_LABELS,
    IMAGE_EXTENSION_MAP,
    ReportStatus,
    UserRole,
    VERIFIED_MAP_STATUSES,
)
from app.core.firebase import FirebaseUnavailableError
from app.core.security import AuthenticatedUser, get_current_user, require_student
from app.middleware.rate_limit import limiter
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.report import ReportCreateRequest
from app.services.ai_image_detector import inspect_image_full
from app.utils.geo import utc_now_iso

router = APIRouter(prefix="/reports", tags=["Hazard Reporting"])
repo = FirebaseRepository()
settings = get_settings()


def _compress_for_firestore(data: bytes, max_bytes: int) -> tuple[bytes, str]:
    """Optimize verified image bytes so base64 storage fits safely inside Firestore's 1 MiB doc limit."""
    with Image.open(io.BytesIO(data)) as img:
        if img.mode in ("RGBA", "LA", "P"):
            background = Image.new("RGB", img.size, (255, 255, 255))
            converted = img.convert("RGBA")
            background.paste(converted, mask=converted.split()[-1])
            work = background
        else:
            work = img.convert("RGB")

        for max_dim in (1280, 1024, 800, 640, 480):
            candidate = work.copy()
            candidate.thumbnail((max_dim, max_dim))
            for quality in (80, 68, 56, 44, 34):
                buf = io.BytesIO()
                candidate.save(buf, format="JPEG", quality=quality, optimize=True)
                out = buf.getvalue()
                if len(out) <= max_bytes:
                    return out, "image/jpeg"

    raise HTTPException(
        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
        detail="Photograph could not be compressed under the 600 KB Firestore limit. Try a smaller photo.",
    )


@router.post("/upload-image", status_code=status.HTTP_201_CREATED)
@limiter.limit(settings.RATE_LIMIT_REPORTS)
async def upload_report_image(
    request: Request,
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_student),
):
    """
    Validate, verify image integrity, and store hazard photograph using the configured
    backend (`firestore` for Spark plan or `firebase_storage` for Blaze plan).
    """
    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPEG, PNG, and WebP images are permitted.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    # Verify the bytes actually represent a valid image
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
    except (UnidentifiedImageError, Exception):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file could not be verified as a valid image.",
        )

    # AI-Generated Image Metadata + optional Neural Vision Gate — run BEFORE compression/storage
    ai_report = await inspect_image_full(data, content_type=content_type)
    if ai_report["is_ai_detected"]:
        reasons = "; ".join(ai_report["signals"][:3]) or "AI-generated footprints detected."
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Upload automatically rejected: AI-generated image detected ({reasons}). "
                "Please upload a genuine real-world photograph."
            ),
        )

    backend = settings.IMAGE_STORAGE_BACKEND.lower().strip()
    report_ref = f"img-{uuid.uuid4().hex[:12]}"

    if backend == "firestore":
        final_bytes = data
        final_type = content_type
        if len(final_bytes) > settings.MAX_FIRESTORE_IMAGE_BYTES:
            final_bytes, final_type = _compress_for_firestore(
                data, settings.MAX_FIRESTORE_IMAGE_BYTES
            )
        try:
            repo.save_hazard_image_firestore(
                image_id=report_ref,
                institute_id=user.institute_id,
                student_uid=user.uid,
                content=final_bytes,
                content_type=final_type,
            )
        except FirebaseUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Image upload to Cloud Firestore failed. Verify Firestore is enabled and try again.",
            )
        return {
            "image_id": report_ref,
            "image_url": f"{settings.API_V1_PREFIX}/reports/images/{report_ref}",
            "storage_backend": "firestore",
            "size_bytes": len(final_bytes),
            "content_type": final_type,
            "ai_check": ai_report,
        }

    # Firebase Storage backend (Blaze plan)
    extension = IMAGE_EXTENSION_MAP[content_type]
    try:
        image_url = repo.upload_hazard_image(
            institute_id=user.institute_id,
            report_ref=report_ref,
            content=data,
            content_type=content_type,
            extension=extension,
        )
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Image upload to Firebase Storage failed. Please try again.",
        )

    return {
        "image_id": report_ref,
        "image_url": image_url,
        "storage_backend": "firebase_storage",
        "size_bytes": len(data),
        "content_type": content_type,
        "ai_check": ai_report,
    }


@router.post("/inspect-image")
@limiter.limit(settings.RATE_LIMIT_REPORTS)
async def inspect_report_image(
    request: Request,
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Run AI-generated image metadata & forensic tests without storing the image."""
    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPEG, PNG, and WebP images are permitted.",
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
    except (UnidentifiedImageError, Exception):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid image file.")
    res = await inspect_image_full(data, content_type=content_type)
    logger.info(
        "AI inspect file=%s verdict=%s score=%s neural_ai=%s signals=%s",
        file.filename,
        res.get("verdict"),
        res.get("risk_score"),
        res.get("neural_ai_probability"),
        res.get("signals"),
    )
    return res


@router.get("/images/{image_id}")
def get_report_image(
    image_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Serve a Firestore-backed hazard photograph with strict RBAC and institution isolation."""
    if not image_id or len(image_id) > 64 or not image_id.replace("-", "").isalnum():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid image ID.")

    try:
        doc = repo.get_hazard_image_firestore(image_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hazard image not found.")

    # Only the owning student OR an authorized admin of the same institution may view the image
    if user.role == UserRole.STUDENT and doc.get("studentUid") != user.uid:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to view this image.")
    if user.role == UserRole.INSTITUTE_ADMIN and doc.get("instituteId") != user.institute_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to view this image.")

    try:
        raw_bytes = base64.b64decode(doc["dataBase64"])
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Stored image data is corrupted.")

    return Response(
        content=raw_bytes,
        media_type=doc.get("contentType", "image/jpeg"),
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.post("", status_code=status.HTTP_201_CREATED)
@limiter.limit(settings.RATE_LIMIT_REPORTS)
def create_hazard_report(
    request: Request,
    payload: ReportCreateRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """Persist a new student hazard report scoped to the student's verified institution."""
    report_id = f"CW-{uuid.uuid4().hex[:8].upper()}"
    now = utc_now_iso()

    # Validate optional image URL belongs to Firebase Storage or our authenticated Firestore endpoint
    image_url = payload.image_url.strip() if payload.image_url else None
    valid_storage_url = bool(
        image_url and image_url.startswith("https://firebasestorage.googleapis.com/")
    )
    valid_firestore_url = bool(
        image_url and image_url.startswith(f"{settings.API_V1_PREFIX}/reports/images/")
    )
    if image_url and not (valid_storage_url or valid_firestore_url):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image URL. Photographs must be uploaded through the CAMPA WALK upload endpoint.",
        )

    report_doc = {
        "reportId": report_id,
        "studentUid": user.uid,
        "studentId": user.profile_id,
        "studentName": user.full_name,
        "instituteId": user.institute_id,
        "category": payload.category.value,
        "categoryLabel": HAZARD_CATEGORY_LABELS[payload.category],
        "description": payload.description.strip(),
        "latitude": round(payload.latitude, 6),
        "longitude": round(payload.longitude, 6),
        "locationLabel": (payload.location_label or "").strip(),
        "imageUrl": image_url,
        "status": ReportStatus.SUBMITTED.value,
        "submittedAt": now,
        "updatedAt": now,
        "statusHistory": {
            "initial": {
                "status": ReportStatus.SUBMITTED.value,
                "changedBy": user.profile_id,
                "changedByRole": "student",
                "note": "Hazard report submitted by verified student.",
                "timestamp": now,
            }
        },
    }

    try:
        saved = repo.create_report(report_doc)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to store hazard report in database.",
        )

    return _serialize_report_for_student(saved)


@router.get("/my")
def list_my_reports(user: AuthenticatedUser = Depends(require_student)):
    """Return only hazard reports submitted by the authenticated student."""
    try:
        reports = repo.list_reports_by_student(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"reports": [_serialize_report_for_student(r) for r in reports]}


@router.get("/nearby")
def list_institution_active_hazards(user: AuthenticatedUser = Depends(require_student)):
    """
    Return ONLY institution-verified (`VERIFIED` / `ACTION_ASSIGNED`) hazard markers
    for the main student app and map. Pending/rejected reports never appear here.
    """
    try:
        reports = repo.list_reports_by_institute(user.institute_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    verified_set = {s.value for s in VERIFIED_MAP_STATUSES}
    markers = []
    for r in reports:
        if r.get("status") not in verified_set:
            continue
        markers.append(
            {
                "reportId": r.get("reportId"),
                "category": r.get("category"),
                "categoryLabel": r.get("categoryLabel"),
                "latitude": r.get("latitude"),
                "longitude": r.get("longitude"),
                "locationLabel": r.get("locationLabel"),
                "status": r.get("status"),
                "submittedAt": r.get("submittedAt"),
            }
        )
    return {"hazards": markers, "total": len(markers)}


@router.get("/{report_id}")
def get_my_report_detail(
    report_id: str,
    user: AuthenticatedUser = Depends(require_student),
):
    try:
        report = repo.get_report(report_id)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hazard report not found.")
    if report.get("studentUid") != user.uid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Students may only view their own hazard reports.",
        )

    return _serialize_report_for_student(report)


def _serialize_report_for_student(report: dict) -> dict:
    history_raw = report.get("statusHistory") or {}
    history = [v for v in history_raw.values() if isinstance(v, dict)] if isinstance(history_raw, dict) else []
    history.sort(key=lambda item: item.get("timestamp") or "")

    return {
        "reportId": report.get("reportId"),
        "category": report.get("category"),
        "categoryLabel": report.get("categoryLabel"),
        "description": report.get("description"),
        "latitude": report.get("latitude"),
        "longitude": report.get("longitude"),
        "locationLabel": report.get("locationLabel"),
        "imageUrl": report.get("imageUrl"),
        "status": report.get("status"),
        "adminNotes": report.get("adminNotes"),
        "rejectionReason": report.get("rejectionReason"),
        "resolutionDescription": report.get("resolutionDescription"),
        "assignedDepartment": report.get("assignedDepartment"),
        "submittedAt": report.get("submittedAt"),
        "updatedAt": report.get("updatedAt"),
        "resolvedAt": report.get("resolvedAt"),
        "statusHistory": history,
    }
