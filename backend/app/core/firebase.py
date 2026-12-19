import json
import logging
import os
from typing import Any, Optional

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_firebase_initialized = False
_firebase_init_error: Optional[str] = None

try:
    import firebase_admin
    from firebase_admin import auth as fb_auth
    from firebase_admin import (
        credentials,
        db as fb_db,
        firestore as fb_firestore,
        messaging as fb_messaging,
        storage as fb_storage,
    )
except ImportError:  # pragma: no cover - surfaced clearly at runtime
    firebase_admin = None
    credentials = None
    fb_auth = None
    fb_db = None
    fb_firestore = None
    fb_messaging = None
    fb_storage = None


class FirebaseUnavailableError(RuntimeError):
    """Raised whenever Firebase Admin is not configured or unavailable."""


def initialize_firebase() -> bool:
    """Initialize Firebase Admin SDK once using explicit environment credentials."""
    global _firebase_initialized, _firebase_init_error

    if _firebase_initialized:
        return True

    settings = get_settings()

    if firebase_admin is None:
        _firebase_init_error = "firebase-admin Python package is not installed."
        logger.warning(_firebase_init_error)
        return False

    if firebase_admin._apps:
        _firebase_initialized = True
        _firebase_init_error = None
        return True

    cred_obj = None
    try:
        if settings.FIREBASE_SERVICE_ACCOUNT_JSON.strip():
            service_account_info = json.loads(settings.FIREBASE_SERVICE_ACCOUNT_JSON)
            cred_obj = credentials.Certificate(service_account_info)
        elif settings.FIREBASE_SERVICE_ACCOUNT_PATH.strip():
            raw_path = settings.FIREBASE_SERVICE_ACCOUNT_PATH.strip()
            path = raw_path
            if not os.path.isfile(path) and not os.path.isabs(raw_path):
                backend_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
                candidate = os.path.join(backend_root, raw_path)
                if os.path.isfile(candidate):
                    path = candidate
            if not os.path.isfile(path):
                _firebase_init_error = "Configured FIREBASE_SERVICE_ACCOUNT_PATH does not exist."
                logger.warning(_firebase_init_error)
                return False
            cred_obj = credentials.Certificate(path)
        else:
            _firebase_init_error = (
                "Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_PATH "
                "or FIREBASE_SERVICE_ACCOUNT_JSON in backend/.env."
            )
            logger.info(_firebase_init_error)
            return False

        options: dict[str, Any] = {}
        if settings.FIREBASE_DATABASE_URL.strip():
            options["databaseURL"] = settings.FIREBASE_DATABASE_URL.strip()
        if settings.FIREBASE_STORAGE_BUCKET.strip():
            options["storageBucket"] = settings.FIREBASE_STORAGE_BUCKET.strip()
        if settings.FIREBASE_PROJECT_ID.strip():
            options["projectId"] = settings.FIREBASE_PROJECT_ID.strip()

        firebase_admin.initialize_app(cred_obj, options)
        _firebase_initialized = True
        _firebase_init_error = None
        logger.info("Firebase Admin SDK initialized successfully.")
        return True
    except Exception as exc:
        _firebase_init_error = f"Failed to initialize Firebase Admin SDK: {type(exc).__name__}"
        logger.error("Firebase initialization failed: %s", exc)
        return False


def get_firebase_status() -> dict[str, Any]:
    settings = get_settings()
    ready = _firebase_initialized or (firebase_admin is not None and bool(firebase_admin._apps))
    image_backend = settings.IMAGE_STORAGE_BACKEND.lower().strip()
    storage_ready = ready and bool(settings.FIREBASE_STORAGE_BUCKET.strip())
    firestore_ready = ready and fb_firestore is not None
    return {
        "initialized": ready,
        "database_configured": ready and bool(settings.FIREBASE_DATABASE_URL.strip()),
        "firestore_configured": firestore_ready,
        "storage_configured": storage_ready,
        "image_storage_backend": image_backend,
        "image_storage_ready": firestore_ready if image_backend == "firestore" else storage_ready,
        "error": None if ready else _firebase_init_error,
    }


def require_firebase_auth():
    if not initialize_firebase():
        raise FirebaseUnavailableError(
            _firebase_init_error or "Firebase Authentication service is not configured."
        )
    return fb_auth


def require_firebase_db():
    settings = get_settings()
    if not initialize_firebase():
        raise FirebaseUnavailableError(
            _firebase_init_error or "Firebase Realtime Database service is not configured."
        )
    if not settings.FIREBASE_DATABASE_URL.strip():
        raise FirebaseUnavailableError(
            "FIREBASE_DATABASE_URL is not configured in backend environment variables."
        )
    return fb_db


def require_firebase_firestore():
    if not initialize_firebase():
        raise FirebaseUnavailableError(
            _firebase_init_error or "Cloud Firestore service is not configured."
        )
    if fb_firestore is None:
        raise FirebaseUnavailableError("firebase-admin firestore module is not available.")
    return fb_firestore.client()


def require_firebase_storage():
    settings = get_settings()
    if not initialize_firebase():
        raise FirebaseUnavailableError(
            _firebase_init_error or "Firebase Storage service is not configured."
        )
    if not settings.FIREBASE_STORAGE_BUCKET.strip():
        raise FirebaseUnavailableError(
            "FIREBASE_STORAGE_BUCKET is not configured in backend environment variables."
        )
    return fb_storage


def send_fcm_notification(token: str, title: str, body: str, data: Optional[dict[str, str]] = None) -> bool:
    """Best-effort real FCM push notification. Returns False if unavailable."""
    if not token or not initialize_firebase() or fb_messaging is None:
        return False
    try:
        message = fb_messaging.Message(
            notification=fb_messaging.Notification(title=title, body=body),
            data=data or {},
            token=token,
        )
        fb_messaging.send(message)
        return True
    except Exception as exc:
        logger.warning("FCM delivery failed: %s", exc)
        return False
