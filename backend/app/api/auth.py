import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.core.config import get_settings
from app.core.constants import TravelCategory, UserRole
from app.core.firebase import FirebaseUnavailableError, require_firebase_auth
from app.core.security import AuthenticatedUser, get_current_user, invalidate_user_cache
from app.middleware.rate_limit import limiter
from app.repositories.firebase_repo import FirebaseRepository
from app.schemas.auth import (
    InstitutePublicResponse,
    StudentRegisterRequest,
    UserProfileResponse,
    UserProfileUpdateRequest,
)
from app.utils.geo import utc_now_iso

router = APIRouter(tags=["Authentication & Profiles"])
repo = FirebaseRepository()
settings = get_settings()


@router.get("/institutes", response_model=List[InstitutePublicResponse])
def list_participating_institutes():
    """Return participating institutions safe for student registration selection."""
    try:
        institutes = repo.list_institutes()
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return [
        InstitutePublicResponse(
            institute_id=item["institute_id"],
            institute_name=item["institute_name"],
            institution_code=item["institution_code"],
            city=item.get("city"),
            state=item.get("state"),
        )
        for item in institutes
    ]


@router.post("/students/register", status_code=status.HTTP_201_CREATED)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def register_student(request: Request, payload: StudentRegisterRequest):
    """
    Register a verified student account bound to a real participating institution.
    Never trusts arbitrary institute names; validates institutionCode against RTDB.
    """
    if payload.password != payload.confirm_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password and confirmation password do not match.",
        )

    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a valid email address.",
        )

    try:
        fb_auth = require_firebase_auth()
        institute = repo.find_institute_by_code(payload.institution_code)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if not institute:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Invalid institution code. Only students belonging to a participating "
                "institution registered in CAMPA WALK can create an account."
            ),
        )

    institute_id = institute["instituteId"]

    # Optional domain restriction enforced if the institution configured allowedEmailDomains
    allowed_domains = institute.get("allowedEmailDomains")
    if isinstance(allowed_domains, list) and allowed_domains:
        user_domain = email.split("@")[-1].lower()
        normalized_allowed = [str(d).strip().lower().lstrip("@") for d in allowed_domains if d]
        if normalized_allowed and user_domain not in normalized_allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Registration for {institute.get('instituteName')} requires an institutional "
                    f"email ending with: {', '.join(normalized_allowed)}."
                ),
            )

    if repo.enrollment_exists_in_institute(institute_id, payload.enrollment_number):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This enrollment number is already registered with the selected institution.",
        )

    # Create real Firebase Auth user
    try:
        fb_user = fb_auth.create_user(
            email=email,
            password=payload.password,
            display_name=payload.full_name.strip(),
            email_verified=False,
        )
    except Exception as exc:
        msg = str(exc)
        if "EMAIL_EXISTS" in msg or "already exists" in msg.lower():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email address already exists.",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to create Firebase authentication account. Check password policy and try again.",
        )

    student_id = f"STU-{uuid.uuid4().hex[:10].upper()}"
    now = utc_now_iso()
    student_doc = {
        "studentId": student_id,
        "firebaseUid": fb_user.uid,
        "fullName": payload.full_name.strip(),
        "email": email,
        "enrollmentNumber": payload.enrollment_number.strip().upper(),
        "instituteId": institute_id,
        "instituteName": institute.get("instituteName", ""),
        "preferredTravelCategory": payload.preferred_travel_category.value,
        "role": UserRole.STUDENT.value,
        "createdAt": now,
        "updatedAt": now,
    }

    try:
        repo.create_student_profile(fb_user.uid, student_doc)
        fb_auth.set_custom_user_claims(
            fb_user.uid,
            {"role": UserRole.STUDENT.value, "instituteId": institute_id},
        )
    except Exception:
        # Clean up orphaned Auth user if RTDB write fails
        try:
            fb_auth.delete_user(fb_user.uid)
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to persist student profile. Please try again.",
        )

    return {
        "student_id": student_id,
        "uid": fb_user.uid,
        "email": email,
        "institute_id": institute_id,
        "institute_name": institute.get("instituteName", ""),
        "message": (
            "Student account created. Please sign in and complete email verification "
            "using the link sent to your inbox."
        ),
    }


@router.get("/users/me", response_model=UserProfileResponse)
def get_my_profile(user: AuthenticatedUser = Depends(get_current_user)):
    institute_name = None
    try:
        inst = repo.get_institute(user.institute_id)
        if inst:
            institute_name = inst.get("instituteName")
    except FirebaseUnavailableError:
        pass

    preferred = None
    if user.preferred_travel_category:
        try:
            preferred = TravelCategory(user.preferred_travel_category)
        except ValueError:
            preferred = TravelCategory.PEDESTRIAN

    return UserProfileResponse(
        uid=user.uid,
        profile_id=user.profile_id,
        email=user.email,
        email_verified=user.email_verified,
        role=user.role,
        institute_id=user.institute_id,
        institute_name=institute_name,
        full_name=user.full_name,
        enrollment_number=user.enrollment_number,
        preferred_travel_category=preferred,
        permissions=user.permissions,
    )


@router.patch("/users/me")
def update_my_profile(
    payload: UserProfileUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    if user.role != UserRole.STUDENT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator profile updates must be performed through controlled provisioning.",
        )

    updates = {}
    if payload.full_name is not None:
        updates["fullName"] = payload.full_name.strip()
    if payload.preferred_travel_category is not None:
        updates["preferredTravelCategory"] = payload.preferred_travel_category.value

    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No profile fields provided for update.",
        )

    try:
        updated = repo.update_student(user.uid, updates)
        invalidate_user_cache(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    return {
        "full_name": updated.get("fullName"),
        "preferred_travel_category": updated.get("preferredTravelCategory"),
        "updated_at": updated.get("updatedAt"),
    }
