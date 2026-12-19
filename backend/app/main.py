import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api import assistant, auth, health, institute, notifications, panoramas, reports, routes
from app.core.config import get_settings
from app.core.firebase import initialize_firebase
from app.middleware.rate_limit import limiter
from app.services.routing_service import close_http_client

settings = get_settings()
logging.basicConfig(
    level=logging.DEBUG if settings.APP_DEBUG else logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    initialize_firebase()
    # Pre-warm local neural AI image detector in background thread so first upload is instant
    if settings.AI_IMAGE_DETECTOR_PROVIDER.lower().strip() == "local_transformers":
        import threading
        from app.services.ai_image_detector import _get_local_pipeline

        model_id = settings.AI_IMAGE_DETECTOR_MODEL.strip() or "Ateeqq/ai-vs-human-image-detector"
        threading.Thread(
            target=lambda: _safe_prewarm(model_id),
            daemon=True,
        ).start()
    yield
    await close_http_client()


def _safe_prewarm(model_id: str) -> None:
    try:
        from app.services.ai_image_detector import _get_local_pipeline

        _get_local_pipeline(model_id)
    except Exception as exc:
        logger.warning("Optional local AI image detector pre-warm skipped: %s", exc)


app = FastAPI(
    title=settings.APP_NAME,
    version="2.0.0",
    description=(
        "Backend API for **CAMPA WALK** — Smart Road Safety & Commute Intelligence Platform.\n\n"
        "Enforces Firebase token verification, strict two-role RBAC (student vs institute_admin), "
        "institution-level data isolation, explainable rule-based route risk assessment, "
        "and real external routing integration."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# Rate limiting
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# Strict CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.exception_handler(Exception)
async def safe_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server exception: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal server error occurred. Please try again later."},
    )


# Register versioned routers
prefix = settings.API_V1_PREFIX
app.include_router(health.router, prefix=prefix)
app.include_router(auth.router, prefix=prefix)
app.include_router(routes.router, prefix=prefix)
app.include_router(reports.router, prefix=prefix)
app.include_router(institute.router, prefix=prefix)
app.include_router(notifications.router, prefix=prefix)
app.include_router(panoramas.router, prefix=prefix)
app.include_router(assistant.router, prefix=prefix)


@app.get("/", tags=["Root"])
def root():
    return {
        "name": "CAMPA WALK API",
        "tagline": "सुरक्षित मार्गः। सुरक्षित जीवनम्।",
        "version": "2.0.0",
        "docs": "/docs",
        "health": f"{prefix}/health",
    }
