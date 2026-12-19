# CAMPA WALK — API Documentation

Base URL prefix: `/api/v1`  
Interactive Swagger UI: `/docs` | ReDoc: `/redoc` | OpenAPI JSON: `/openapi.json`

All protected endpoints require `Authorization: Bearer <Firebase ID Token>`. Roles and `instituteId` are always verified server-side from Firebase Realtime Database — never trusted from client request bodies.

## System Health
- `GET /api/v1/health` — Returns service health and boolean integration readiness flags (never exposes secrets).

## Authentication & Profiles
- `GET /api/v1/institutes` — Public list of participating institutions (safe metadata only).
- `POST /api/v1/students/register` — Registers a verified student bound to a valid `institution_code` (rate-limited).
- `GET /api/v1/users/me` — Returns the authenticated student or administrator profile.
- `PATCH /api/v1/users/me` — Student-only update for `full_name` and `preferred_travel_category`.

## Route Services (Student Only, except `/capabilities`)
- `GET /api/v1/routes/capabilities` — Reports exact travel profiles genuinely supported by the configured routing provider.
- `POST /api/v1/routes/geocode` — Queries OpenStreetMap Nominatim for real location candidates.
- `POST /api/v1/routes/search` — Retrieves real routes and computes explainable corridor risk assessments against active RTDB hazards. Refuses unsupported profiles (e.g., returns HTTP 422 rather than silently substituting another profile).
- `POST /api/v1/routes/assess` — Evaluates submitted route geometries against real hazard records.
- `GET /api/v1/routes/assessments/{assessment_id}` — Fetches a saved assessment owned by the student.

## Hazard Reporting (Student Only)
- `POST /api/v1/reports/upload-image` — Validates MIME/size/image integrity via Pillow and uploads to Firebase Storage.
- `POST /api/v1/reports` — Persists a new hazard report with server-generated `CW-XXXXXXXX` ID and initial `SUBMITTED` history entry.
- `GET /api/v1/reports/my` — Lists only the authenticated student's own reports.
- `GET /api/v1/reports/nearby` — Returns anonymized active hazard markers scoped to the student's institution.
- `GET /api/v1/reports/{report_id}` — Returns full detail for a report owned by the authenticated student.

## Institute Administration (Institute Admin Only, Institution-Isolated)
- `GET /api/v1/institute/dashboard` — Live KPIs, category distribution, corridor concentration, and recent reports.
- `GET /api/v1/institute/reports` — Searchable/filterable report listing (`search`, `category`, `status`, `date_from`, `date_to`).
- `GET /api/v1/institute/reports/{report_id}` — Full report detail with issue assignment and audit history.
- `PATCH /api/v1/institute/reports/{report_id}/status` — Enforces strict state machine transitions (`SUBMITTED → UNDER_REVIEW → VERIFIED → ACTION_ASSIGNED → RESOLVED`, plus separate `REJECTED` requiring a reason).
- `POST /api/v1/institute/reports/{report_id}/assign` — Assigns a verified report to a person/department and triggers a real notification.
- `GET /api/v1/institute/analytics` — Real category, submission, verification, resolution trends, and corridor aggregates.
- `GET /api/v1/institute/hazards/map` — Authorized geographic hazards filtered by institution coverage bounds.
- `GET /api/v1/institute/users` — Lists enrolled students and authorized admins for the institution.
- `GET /api/v1/institute/settings` — Institution metadata + boolean external-service readiness flags.
- `PATCH /api/v1/institute/settings/coverage` — Updates geographic bounding box for the Safety Map.

## Notifications
- `GET /api/v1/notifications` — Lists authenticated user's real notifications.
- `PATCH /api/v1/notifications/{notification_id}/read` — Marks one notification read.
- `POST /api/v1/notifications/read-all` — Marks all unread notifications read.
- `POST /api/v1/notifications/fcm-token` — Persists Web Push FCM token for real status-change delivery.
