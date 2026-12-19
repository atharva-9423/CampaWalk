# CAMPA WALK

**सुरक्षित मार्गः। सुरक्षित जीवनम्।**  
*Smart Road Safety & Commute Intelligence Platform — TECHNEX 2026 (R4 Hackathon)*

CAMPA WALK is a full-stack road-safety and commute-intelligence platform built with **React + Tailwind CSS** and **Python + FastAPI**, backed by **Firebase Authentication, Realtime Database, Storage, and Cloud Messaging**, **OpenStreetMap + Leaflet**, and a real external routing provider (**OpenRouteService** or **OSRM**).

## Zero-Fabrication Integrity Policy

- No demo accounts, fake hazard reports, mock analytics, fabricated map markers, or simulated route responses exist anywhere in this codebase.
- When external service credentials (Firebase or Routing API) are missing, the UI displays honest configuration-required states and the backend returns explicit HTTP 503 / 422 responses.
- Route risk assessment uses a transparent, explainable rule-based scoring formula until sufficient validated institutional records exist to train and cross-validate a Scikit-learn model.

## Two Authorized Login Types Only

1. **Student Login** — verified students registered with a participating institution code (optional email-domain enforcement).
2. **Institute Login** — authorized administrators provisioned strictly through `backend/scripts/provision_admin.py` (no public admin registration).

## Project Structure

```
TechNex/
├── frontend/               # React + Vite + Tailwind CSS + Leaflet + Recharts
│   ├── src/
│   │   ├── components/     # Reusable UI, map, sheets, pill category bar, states
│   │   ├── contexts/       # AuthContext (Firebase Auth + backend profile RBAC)
│   │   ├── features/
│   │   │   ├── authentication/
│   │   │   ├── student/
│   │   │   └── institute/
│   │   ├── layouts/        # Mobile-first StudentLayout & InstituteLayout
│   │   ├── services/       # firebase.js & api.js
│   │   ├── styles/         # Tailwind & Leaflet styling
│   │   └── utils/          # Constants, formatters, image compression
│   ├── .env.example
│   └── vercel.json
├── backend/                # Python FastAPI REST API
│   ├── app/
│   │   ├── api/            # health, auth, routes, reports, institute, notifications
│   │   ├── core/           # config, constants, firebase, security (RBAC)
│   │   ├── middleware/     # rate_limit
│   │   ├── repositories/   # firebase_repo
│   │   ├── schemas/        # Pydantic v2 request/response contracts
│   │   ├── services/       # routing_service, risk_engine, analytics_service
│   │   └── utils/          # geo calculations & UTC timestamps
│   ├── scripts/            # Controlled admin provisioning CLI
│   ├── tests/              # Unit tests for risk engine, geo math, analytics, workflow
│   ├── .env.example
│   ├── render.yaml
│   └── requirements.txt
├── documentation/
│   ├── API_DOCUMENTATION.md
│   ├── DATABASE_STRUCTURE.md
│   └── ENVIRONMENT_SETUP.md
├── database.rules.json     # Firebase Realtime Database security rules
└── storage.rules           # Firebase Storage security rules
```

## Quick Start

See [ENVIRONMENT_SETUP.md](documentation/ENVIRONMENT_SETUP.md) for full local and cloud deployment instructions (Vercel + Render + Firebase).
