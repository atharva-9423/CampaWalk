from fastapi import APIRouter

from app.core.config import get_settings
from app.core.firebase import get_firebase_status
from app.services.risk_engine import RiskModelMetadata
from app.services.routing_service import get_provider_profile_support

router = APIRouter(tags=["System Health"])


@router.get("/health")
def health_check():
    """Return service health and non-sensitive integration readiness flags."""
    settings = get_settings()
    fb_status = get_firebase_status()
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "environment": settings.APP_ENV,
        "integrations": {
            "firebase_auth": fb_status["initialized"],
            "firebase_database": fb_status["database_configured"],
            "firebase_firestore": fb_status["firestore_configured"],
            "firebase_storage": fb_status["storage_configured"],
            "image_storage_backend": fb_status["image_storage_backend"],
            "image_storage_ready": fb_status["image_storage_ready"],
            "routing": get_provider_profile_support(),
            "risk_engine": {
                "mode": RiskModelMetadata.MODE,
                "ml_model_trained": RiskModelMetadata.ML_MODEL_TRAINED,
            },
            "voice_tts": {
                "provider": "elevenlabs" if settings.is_elevenlabs_configured else "device_fallback",
                "elevenlabs_configured": settings.is_elevenlabs_configured,
                "model": settings.ELEVENLABS_MODEL_ID,
            },
        },
        "configuration_notices": _collect_notices(fb_status, settings),
    }


def _collect_notices(fb_status: dict, settings) -> list[str]:
    notices: list[str] = []
    if not fb_status["initialized"]:
        notices.append("Firebase Admin credentials are not configured yet.")
    if not settings.FIREBASE_DATABASE_URL.strip():
        notices.append("FIREBASE_DATABASE_URL is not configured.")
    if (
        settings.IMAGE_STORAGE_BACKEND.lower().strip() == "firebase_storage"
        and not settings.FIREBASE_STORAGE_BUCKET.strip()
    ):
        notices.append("FIREBASE_STORAGE_BUCKET is not configured for firebase_storage backend.")
    if not settings.is_routing_configured:
        notices.append(
            f"Routing provider '{settings.ROUTING_PROVIDER}' credentials are not configured."
        )
    return notices
