"""
Controlled administrative provisioning CLI for CAMPA WALK.

Public institute administrator registration is intentionally disabled.
Use this script locally (with valid Firebase Admin credentials in backend/.env)
to register a real participating institution and provision its authorized admin.

Example:
  python scripts/provision_admin.py \
    --institute-id INST-MAIN \
    --institute-name "Your Real Institute Name" \
    --institution-code "INST2026" \
    --admin-name "Safety Administrator" \
    --admin-email "admin@your-institute.edu" \
    --admin-password "UseAStrongUniquePassword!"
"""

import argparse
import sys
import uuid
from pathlib import Path

# Allow importing app.* when executed from backend/ or backend/scripts/
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.core.constants import UserRole
from app.core.firebase import initialize_firebase, require_firebase_auth, require_firebase_db
from app.utils.geo import utc_now_iso


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision an authorized CAMPA WALK institute admin.")
    parser.add_argument("--institute-id", required=True)
    parser.add_argument("--institute-name", required=True)
    parser.add_argument("--institution-code", required=True)
    parser.add_argument("--city", default="")
    parser.add_argument("--state", default="")
    parser.add_argument("--allowed-domains", default="", help="Comma-separated allowed student email domains")
    parser.add_argument("--admin-name", required=True)
    parser.add_argument("--admin-email", required=True)
    parser.add_argument("--admin-password", required=True)
    args = parser.parse_args()

    if not initialize_firebase():
        print("ERROR: Firebase Admin SDK could not be initialized. Check backend/.env.", file=sys.stderr)
        sys.exit(1)

    fb_auth = require_firebase_auth()
    fb_db = require_firebase_db()
    now = utc_now_iso()

    email = args.admin_email.strip().lower()
    try:
        user = fb_auth.get_user_by_email(email)
        print(f"Using existing Firebase user: {user.uid}")
    except Exception:
        user = fb_auth.create_user(
            email=email,
            password=args.admin_password,
            display_name=args.admin_name.strip(),
            email_verified=True,
        )
        print(f"Created Firebase user: {user.uid}")

    admin_id = f"ADM-{uuid.uuid4().hex[:8].upper()}"
    domains = [d.strip().lower() for d in args.allowed_domains.split(",") if d.strip()]

    inst_ref = fb_db.reference(f"institutes/{args.institute_id}")
    inst_existing = inst_ref.get() or {}
    inst_ref.set(
        {
            **inst_existing,
            "instituteId": args.institute_id,
            "instituteName": args.institute_name.strip(),
            "institutionCode": args.institution_code.strip().upper(),
            "city": args.city.strip(),
            "state": args.state.strip(),
            "allowedEmailDomains": domains,
            "authorizedAdministrators": {
                **(inst_existing.get("authorizedAdministrators") or {}),
                user.uid: True,
            },
            "createdAt": inst_existing.get("createdAt") or now,
            "updatedAt": now,
        }
    )

    fb_db.reference(f"administrators/{user.uid}").set(
        {
            "adminId": admin_id,
            "firebaseUid": user.uid,
            "instituteId": args.institute_id,
            "name": args.admin_name.strip(),
            "email": email,
            "permissions": ["review", "verify", "assign", "resolve", "analytics", "settings"],
            "active": True,
            "createdAt": now,
        }
    )
    fb_auth.set_custom_user_claims(
        user.uid,
        {"role": UserRole.INSTITUTE_ADMIN.value, "instituteId": args.institute_id},
    )
    print(f"SUCCESS: Provisioned admin {admin_id} ({email}) for institute {args.institute_id}.")


if __name__ == "__main__":
    main()
