# CAMPA WALK — Environment Setup & Deployment Guide

## 1. Prerequisites

- **Node.js 18+** and `npm` (for the React + Vite frontend)
- **Python 3.11+** (for the FastAPI backend)
- **Firebase Project** with Authentication (Email/Password), Realtime Database, and Storage enabled
- **Routing API Key**: OpenRouteService free API key (https://openrouteservice.org/) or a self-hosted OSRM URL

## 2. Backend Setup (FastAPI)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate      # Windows (or source .venv/bin/activate on macOS/Linux)
pip install -r requirements.txt
copy .env.example .env      # Fill in Firebase + Routing variables
uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI/Swagger documentation will be available at:
- `http://localhost:8000/docs`
- `http://localhost:8000/redoc`

### Provisioning a Participating Institution & Authorized Admin

Public institute administrator registration is disabled. Run:

```bash
cd backend
python scripts/provision_admin.py \
  --institute-id INST-MAIN \
  --institute-name "Your Real Institution Name" \
  --institution-code "INST2026" \
  --city "Your City" \
  --state "Your State" \
  --admin-name "Campus Safety Lead" \
  --admin-email "admin@your-institute.edu" \
  --admin-password "StrongUniquePassword123!"
```

## 3. Frontend Setup (React + Vite + Tailwind CSS)

```bash
cd frontend
npm install
copy .env.example .env      # Fill in VITE_FIREBASE_* and VITE_API_BASE_URL
npm run dev
```

Open `http://localhost:5173`.

## 4. Firebase Security Rules

Deploy the security rules from the repository root in the Firebase Console (or via Firebase CLI):
- **Realtime Database → Rules**: [database.rules.json](../database.rules.json) (primary database)
- **Cloud Firestore → Rules**: [firestore.rules](../firestore.rules) (compressed hazard photos when `IMAGE_STORAGE_BACKEND=firestore` on Spark plan — strict deny-all for clients; FastAPI Admin SDK handles RBAC reads/writes)
- **Firebase Storage → Rules**: [storage.rules](../storage.rules) (only needed if upgrading to Blaze plan and setting `IMAGE_STORAGE_BACKEND=firebase_storage`)

All sensitive writes flow exclusively through the authenticated FastAPI backend using the Firebase Admin SDK.

## 5. Deployment Preparation

### Backend on Render
- Connect your repository and use `backend/render.yaml`.
- Set environment variables: `CORS_ALLOWED_ORIGINS`, `FIREBASE_SERVICE_ACCOUNT_JSON` (raw JSON string), `FIREBASE_DATABASE_URL`, `FIREBASE_STORAGE_BUCKET`, `OPENROUTESERVICE_API_KEY`, and `GEOCODING_USER_AGENT`.

### Frontend on Vercel
- Set root directory to `frontend`.
- `frontend/vercel.json` handles SPA routing and security headers.
- Set `VITE_API_BASE_URL` to your deployed Render backend URL and supply the client-safe `VITE_FIREBASE_*` variables.
