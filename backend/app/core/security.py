import hashlib
import threading
import time
from dataclasses import dataclass
from typing import Optional, Tuple

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.constants import UserRole
from app.core.firebase import FirebaseUnavailableError, require_firebase_auth, require_firebase_db

bearer_scheme = HTTPBearer(auto_error=False)

# Short-lived in-memory caches to avoid 3x remote round-trips per API request
_TOKEN_CACHE_TTL_SECONDS = 45.0
_PROFILE_CACHE_TTL_SECONDS = 60.0
_MAX_CACHE_ENTRIES = 512

_cache_lock = threading.Lock()
_token_cache: dict[str, Tuple[float, dict]] = {}
_profile_cache: dict[str, Tuple[float, "AuthenticatedUser"]] = {}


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


def invalidate_user_cache(uid: str) -> None:
    """Evict cached profile immediately when user data changes."""
    with _cache_lock:
        _profile_cache.pop(uid, None)


def _prune_if_needed(cache: dict, now: float) -> None:
    if len(cache) < _MAX_CACHE_ENTRIES:
        return
    expired = [k for k, (exp, _) in cache.items() if exp <= now]
    for k in expired:
        cache.pop(k, None)
    if len(cache) >= _MAX_CACHE_ENTRIES:
        # Remove oldest entry
        cache.pop(next(iter(cache)), None)


def verify_firebase_id_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    raw_token = credentials.credentials
    token_key = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now = time.monotonic()

    with _cache_lock:
        cached = _token_cache.get(token_key)
        if cached and cached[0] > now:
            return cached[1]

    try:
        fb_auth = require_firebase_auth()
        decoded = fb_auth.verify_id_token(raw_token, check_revoked=True)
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

    # Cache strictly up to min(TTL, token exp) so expired tokens are never served
    token_exp_wall = float(decoded.get("exp") or 0)
    remaining_wall = max(0.0, token_exp_wall - time.time()) if token_exp_wall else _TOKEN_CACHE_TTL_SECONDS
    ttl = min(_TOKEN_CACHE_TTL_SECONDS, remaining_wall)
    if ttl > 1.0:
        with _cache_lock:
            _prune_if_needed(_token_cache, now)
            _token_cache[token_key] = (now + ttl, decoded)

    return decoded


def get_current_user(decoded_token: dict = Depends(verify_firebase_id_token)) -> AuthenticatedUser:
    """Resolve authenticated user's authoritative role and institution from RTDB (with short TTL cache)."""
    uid = decoded_token.get("uid")
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated token is missing user identifier.",
        )

    now = time.monotonic()
    with _cache_lock:
        cached = _profile_cache.get(uid)
        if cached and cached[0] > now:
            return cached[1]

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
        user_obj = AuthenticatedUser(
            uid=uid,
            email=decoded_token.get("email") or admin_record.get("email", ""),
            email_verified=bool(decoded_token.get("email_verified", False)),
            role=UserRole.INSTITUTE_ADMIN,
            institute_id=institute_id,
            profile_id=admin_record.get("adminId", uid),
            full_name=admin_record.get("name", "Administrator"),
            permissions=admin_record.get("permissions", ["all"]),
        )
        with _cache_lock:
            _prune_if_needed(_profile_cache, now)
            _profile_cache[uid] = (now + _PROFILE_CACHE_TTL_SECONDS, user_obj)
        return user_obj

    # Check Student record
    student_record = fb_db.reference(f"students/{uid}").get()
    if isinstance(student_record, dict):
        institute_id = student_record.get("instituteId", "")
        if not institute_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Student account is missing institutional association.",
            )
        user_obj = AuthenticatedUser(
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
        with _cache_lock:
            _prune_if_needed(_profile_cache, now)
            _profile_cache[uid] = (now + _PROFILE_CACHE_TTL_SECONDS, user_obj)
        return user_obj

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
