from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.constants import UserRole
from app.core.firebase import FirebaseUnavailableError, require_firebase_auth, require_firebase_db

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    """Server-verified identity loaded exclusively from Firebase token + RTDB profile."""

    uid: str
    email: str
    email_verified: bool
    role: UserRole
    institute_id: str
    profile_id: str
    full_name: str
    enrollment_number: Optional[str] = None
    preferred_travel_category: Optional[str] = None
    permissions: Optional[list[str]] = None


def verify_firebase_id_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        fb_auth = require_firebase_auth()
        decoded = fb_auth.verify_id_token(credentials.credentials, check_revoked=True)
        return decoded
    except FirebaseUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid, expired, or revoked authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def get_current_user(decoded_token: dict = Depends(verify_firebase_id_token)) -> AuthenticatedUser:
    """Resolve authenticated user's authoritative role and institution from RTDB."""
    uid = decoded_token.get("uid")
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated token is missing user identifier.",
        )

    try:
        fb_db = require_firebase_db()
    except FirebaseUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )

    # Check Administrator record first (server-controlled provisioning only)
    admin_record = fb_db.reference(f"administrators/{uid}").get()
    if isinstance(admin_record, dict) and admin_record.get("active", True):
        institute_id = admin_record.get("instituteId", "")
        if not institute_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator account is not bound to an authorized institution.",
            )
        return AuthenticatedUser(
            uid=uid,
            email=decoded_token.get("email") or admin_record.get("email", ""),
            email_verified=bool(decoded_token.get("email_verified", False)),
            role=UserRole.INSTITUTE_ADMIN,
            institute_id=institute_id,
            profile_id=admin_record.get("adminId", uid),
            full_name=admin_record.get("name", "Administrator"),
            permissions=admin_record.get("permissions", ["all"]),
        )

    # Check Student record
    student_record = fb_db.reference(f"students/{uid}").get()
    if isinstance(student_record, dict):
        institute_id = student_record.get("instituteId", "")
        if not institute_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Student account is missing institutional association.",
            )
        return AuthenticatedUser(
            uid=uid,
            email=decoded_token.get("email") or student_record.get("email", ""),
            email_verified=bool(decoded_token.get("email_verified", False)),
            role=UserRole.STUDENT,
            institute_id=institute_id,
            profile_id=student_record.get("studentId", uid),
            full_name=student_record.get("fullName", "Student"),
            enrollment_number=student_record.get("enrollmentNumber"),
            preferred_travel_category=student_record.get("preferredTravelCategory", "pedestrian"),
        )

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            "No authorized CAMPA WALK student or institute administrator profile "
            "exists for this account."
        ),
    )


def require_student(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
    if user.role != UserRole.STUDENT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is restricted to verified student accounts.",
        )
    return user


def require_institute_admin(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
    if user.role != UserRole.INSTITUTE_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is restricted to authorized institute administrators.",
        )
    return user
