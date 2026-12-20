from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ENV_FILE = Path(__file__).resolve().parent.parent.parent / ".env"


class Settings(BaseSettings):
    """Typed application settings loaded strictly from environment variables."""

    model_config = SettingsConfigDict(
        env_file=str(_BACKEND_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    APP_NAME: str = "CAMPA WALK API"
    APP_ENV: str = "development"
    APP_DEBUG: bool = False
    API_V1_PREFIX: str = "/api/v1"

    CORS_ALLOWED_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Firebase Admin Configuration
    FIREBASE_SERVICE_ACCOUNT_PATH: str = ""
    FIREBASE_SERVICE_ACCOUNT_JSON: str = ""
    FIREBASE_DATABASE_URL: str = ""
    FIREBASE_STORAGE_BUCKET: str = ""
    FIREBASE_PROJECT_ID: str = ""

    # Routing Configuration
    ROUTING_PROVIDER: str = "openrouteservice"
    OPENROUTESERVICE_API_KEY: str = ""
    ROUTING_BASE_URL: str = "https://api.heigit.org/openrouteservice/v2"
    OSRM_BASE_URL: str = ""

    # Geocoding (OpenStreetMap Nominatim)
    GEOCODING_BASE_URL: str = "https://nominatim.openstreetmap.org"
    GEOCODING_USER_AGENT: str = "CAMPA-WALK/2.0 (configure-contact-email)"

    # Risk Engine Parameters
    RISK_CORRIDOR_RADIUS_METERS: float = 150.0
    RISK_OUTDATED_THRESHOLD_DAYS: int = 30

    # Image Storage Backend: "firestore" (free Spark plan, compressed <=600KB) or "firebase_storage" (Blaze plan)
    IMAGE_STORAGE_BACKEND: str = "firestore"
    MAX_IMAGE_UPLOAD_BYTES: int = 5 * 1024 * 1024  # 5 MB raw upload accepted before optimization
    MAX_FIRESTORE_IMAGE_BYTES: int = 600 * 1024  # 600 KB persisted in Firestore (<1 MiB doc limit with base64)

    # Optional Neural AI-Image Detection API (for catching metadata-stripped AI images)
    # Supported: "huggingface" (using HUGGINGFACE_API_TOKEN) or empty (local metadata/forensic checks only)
    AI_IMAGE_DETECTOR_PROVIDER: str = ""
    HUGGINGFACE_API_TOKEN: str = ""
    AI_IMAGE_DETECTOR_MODEL: str = "Ateeqq/ai-vs-human-image-detector"
    AI_IMAGE_REJECT_THRESHOLD: float = 0.72

    # Optional ElevenLabs Multilingual TTS (English / Hindi / Marathi natural voice)
    ELEVENLABS_API_KEY: str = ""
    ELEVENLABS_VOICE_ID: str = "pFZP5JQG7iQjIQuC4Bku"  # Lily (clean multilingual) — override via env
    ELEVENLABS_MODEL_ID: str = "eleven_multilingual_v2"

    # Rate Limiting
    RATE_LIMIT_DEFAULT: str = "60/minute"
    RATE_LIMIT_AUTH: str = "10/minute"
    RATE_LIMIT_REPORTS: str = "15/minute"

    @property
    def cors_origins_list(self) -> List[str]:
        origins = [origin.strip() for origin in self.CORS_ALLOWED_ORIGINS.split(",") if origin.strip()]
        # Always allow bundled Capacitor WebView origins for the native Android/iOS APK
        for mobile_origin in ("https://localhost", "capacitor://localhost"):
            if mobile_origin not in origins:
                origins.append(mobile_origin)
        return origins

    @property
    def is_firebase_credentials_configured(self) -> bool:
        return bool(self.FIREBASE_SERVICE_ACCOUNT_PATH.strip() or self.FIREBASE_SERVICE_ACCOUNT_JSON.strip())

    @property
    def is_firebase_db_configured(self) -> bool:
        return bool(self.is_firebase_credentials_configured and self.FIREBASE_DATABASE_URL.strip())

    @property
    def is_firebase_storage_configured(self) -> bool:
        return bool(self.is_firebase_credentials_configured and self.FIREBASE_STORAGE_BUCKET.strip())

    @property
    def is_routing_configured(self) -> bool:
        provider = self.ROUTING_PROVIDER.lower().strip()
        if provider == "openrouteservice":
            return bool(self.OPENROUTESERVICE_API_KEY.strip())
        if provider == "osrm":
            return bool(self.OSRM_BASE_URL.strip())
        return False

    @property
    def is_elevenlabs_configured(self) -> bool:
        return bool(self.ELEVENLABS_API_KEY.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
