import base64
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from app.core.firebase import (
    require_firebase_db,
    require_firebase_firestore,
    require_firebase_storage,
)
from app.utils.geo import utc_now_iso

_repo_lock = threading.Lock()
_repo_cache: Dict[str, Tuple[float, Any]] = {}
_INSTITUTES_TTL = 120.0
_REPORTS_TTL = 5.0


def _cache_get(key: str) -> Any:
    now = time.monotonic()
    with _repo_lock:
        entry = _repo_cache.get(key)
        if entry and entry[0] > now:
            return entry[1]
    return None


def _cache_set(key: str, value: Any, ttl: float) -> Any:
    with _repo_lock:
        _repo_cache[key] = (time.monotonic() + ttl, value)
    return value


def _cache_invalidate(*keys: str) -> None:
    with _repo_lock:
        for k in keys:
            _repo_cache.pop(k, None)


class FirebaseRepository:
    """Authoritative data access layer for Firebase Realtime Database and Storage."""

    def _get_all_reports_cached(self) -> Dict[str, Any]:
        cached = _cache_get("hazardReports:all")
        if cached is not None:
            return cached
        db = require_firebase_db()
        raw = db.reference("hazardReports").get() or {}
        return _cache_set("hazardReports:all", raw if isinstance(raw, dict) else {}, _REPORTS_TTL)

    def _get_all_institutes_cached(self) -> Dict[str, Any]:
        cached = _cache_get("institutes:all")
        if cached is not None:
            return cached
        db = require_firebase_db()
        raw = db.reference("institutes").get() or {}
        return _cache_set("institutes:all", raw if isinstance(raw, dict) else {}, _INSTITUTES_TTL)

    # ------------------------------------------------------------------
    # Institutes
    # ------------------------------------------------------------------
    def list_institutes(self) -> List[Dict[str, Any]]:
        raw = self._get_all_institutes_cached()
        items: List[Dict[str, Any]] = []
        for institute_id, record in raw.items():
            if not isinstance(record, dict):
                continue
            items.append(
                {
                    "institute_id": record.get("instituteId", institute_id),
                    "institute_name": record.get("instituteName", ""),
                    "institution_code": record.get("institutionCode", ""),
                    "city": record.get("city"),
                    "state": record.get("state"),
                    "coverage_configuration": record.get("coverageConfiguration"),
                    "created_at": record.get("createdAt"),
                }
            )
        items.sort(key=lambda x: x["institute_name"].lower())
        return items

    def get_institute(self, institute_id: str) -> Optional[Dict[str, Any]]:
        raw = self._get_all_institutes_cached()
        record = raw.get(institute_id)
        return record if isinstance(record, dict) else None

    def find_institute_by_code(self, institution_code: str) -> Optional[Dict[str, Any]]:
        target = institution_code.strip().upper()
        raw = self._get_all_institutes_cached()
        for institute_id, record in raw.items():
            if not isinstance(record, dict):
                continue
            code = str(record.get("institutionCode", "")).strip().upper()
            if code and code == target:
                return {**record, "instituteId": record.get("instituteId", institute_id)}
        return None

    def update_institute_coverage(self, institute_id: str, coverage: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        payload = {
            "minLat": coverage["min_lat"],
            "maxLat": coverage["max_lat"],
            "minLng": coverage["min_lng"],
            "maxLng": coverage["max_lng"],
            "label": coverage.get("label") or "",
            "updatedAt": utc_now_iso(),
        }
        db.reference(f"institutes/{institute_id}/coverageConfiguration").set(payload)
        _cache_invalidate("institutes:all")
        return payload

    # ------------------------------------------------------------------
    # Students & Administrators
    # ------------------------------------------------------------------
    def create_student_profile(self, uid: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        db.reference(f"students/{uid}").set(payload)
        return payload

    def get_student(self, uid: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        record = db.reference(f"students/{uid}").get()
        return record if isinstance(record, dict) else None

    def update_student(self, uid: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        updates["updatedAt"] = utc_now_iso()
        db.reference(f"students/{uid}").update(updates)
        return self.get_student(uid) or {}

    def enrollment_exists_in_institute(self, institute_id: str, enrollment_number: str) -> bool:
        target = enrollment_number.strip().upper()
        db = require_firebase_db()
        raw = db.reference("students").get() or {}
        for record in raw.values():
            if not isinstance(record, dict):
                continue
            if (
                record.get("instituteId") == institute_id
                and str(record.get("enrollmentNumber", "")).strip().upper() == target
            ):
                return True
        return False

    def list_students_by_institute(self, institute_id: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference("students").get() or {}
        students: List[Dict[str, Any]] = []
        for uid, record in raw.items():
            if isinstance(record, dict) and record.get("instituteId") == institute_id:
                students.append(
                    {
                        "studentId": record.get("studentId", uid),
                        "firebaseUid": uid,
                        "fullName": record.get("fullName", ""),
                        "email": record.get("email", ""),
                        "enrollmentNumber": record.get("enrollmentNumber", ""),
                        "preferredTravelCategory": record.get("preferredTravelCategory", "pedestrian"),
                        "createdAt": record.get("createdAt"),
                    }
                )
        students.sort(key=lambda x: x.get("createdAt") or "", reverse=True)
        return students

    def list_admins_by_institute(self, institute_id: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference("administrators").get() or {}
        admins: List[Dict[str, Any]] = []
        for uid, record in raw.items():
            if isinstance(record, dict) and record.get("instituteId") == institute_id:
                admins.append(
                    {
                        "adminId": record.get("adminId", uid),
                        "firebaseUid": uid,
                        "name": record.get("name", ""),
                        "email": record.get("email", ""),
                        "permissions": record.get("permissions", []),
                        "active": record.get("active", True),
                    }
                )
        return admins

    # ------------------------------------------------------------------
    # Hazard Reports & Issue Management
    # ------------------------------------------------------------------
    def create_report(self, report_data: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        report_id = report_data["reportId"]
        db.reference(f"hazardReports/{report_id}").set(report_data)
        _cache_invalidate("hazardReports:all")
        return report_data

    def get_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        record = db.reference(f"hazardReports/{report_id}").get()
        return record if isinstance(record, dict) else None

    def list_reports_by_student(self, student_uid: str) -> List[Dict[str, Any]]:
        raw = self._get_all_reports_cached()
        items = [
            record
            for record in raw.values()
            if isinstance(record, dict) and record.get("studentUid") == student_uid
        ]
        items.sort(key=lambda r: r.get("submittedAt") or "", reverse=True)
        return items

    def list_reports_by_institute(self, institute_id: str) -> List[Dict[str, Any]]:
        raw = self._get_all_reports_cached()
        items = [
            record
            for record in raw.values()
            if isinstance(record, dict) and record.get("instituteId") == institute_id
        ]
        items.sort(key=lambda r: r.get("submittedAt") or "", reverse=True)
        return items

    def update_report(self, report_id: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        updates["updatedAt"] = utc_now_iso()
        db.reference(f"hazardReports/{report_id}").update(updates)
        _cache_invalidate("hazardReports:all")
        return self.get_report(report_id) or {}

    def append_status_history(self, report_id: str, entry: Dict[str, Any]) -> None:
        db = require_firebase_db()
        db.reference(f"hazardReports/{report_id}/statusHistory").push(entry)
        _cache_invalidate("hazardReports:all")

    def upsert_issue_record(self, report_id: str, issue_data: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        existing = self.get_issue_by_report(report_id)
        issue_id = existing["issueId"] if existing else f"ISS-{uuid.uuid4().hex[:10].upper()}"
        record = {
            **(existing or {}),
            **issue_data,
            "issueId": issue_id,
            "reportId": report_id,
            "updatedAt": utc_now_iso(),
        }
        db.reference(f"issueManagement/{issue_id}").set(record)
        return record

    def get_issue_by_report(self, report_id: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference("issueManagement").get() or {}
        for record in raw.values():
            if isinstance(record, dict) and record.get("reportId") == report_id:
                return record
        return None

    def list_issues_by_institute(self, institute_id: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference("issueManagement").get() or {}
        return [
            record
            for record in raw.values()
            if isinstance(record, dict) and record.get("instituteId") == institute_id
        ]

    def delete_report(self, report_id: str) -> int:
        """Permanently delete a hazard report and linked issueManagement entries from RTDB."""
        db = require_firebase_db()
        db.reference(f"hazardReports/{report_id}").delete()
        deleted_issues = 0
        raw_issues = db.reference("issueManagement").get() or {}
        if isinstance(raw_issues, dict):
            for issue_id, record in raw_issues.items():
                if isinstance(record, dict) and record.get("reportId") == report_id:
                    db.reference(f"issueManagement/{issue_id}").delete()
                    deleted_issues += 1
        _cache_invalidate("hazardReports:all")
        return deleted_issues

    def delete_hazard_image_firestore(self, image_id: str) -> bool:
        """Delete a Firestore-backed hazard photograph document if it exists."""
        client = require_firebase_firestore()
        doc_ref = client.collection("hazardImages").document(image_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.delete()
        return True

    # ------------------------------------------------------------------
    # 360° Campus Photo Spheres (RTDB metadata + chunked Firestore bytes)
    # ------------------------------------------------------------------
    def save_panorama_chunks(
        self,
        image_id: str,
        institute_id: str,
        raw_bytes: bytes,
        content_type: str,
        chunk_size_bytes: int = 600 * 1024,
    ) -> int:
        """Store an original full-resolution 360° photo sphere across <=600 KB raw Firestore chunks.

        Commits in safe batches of 8 chunks (~6.4 MB base64/batch) to stay safely under
        Firestore's 10 MiB write-request limit even for 20-30 MB original panoramas.
        """
        client = require_firebase_firestore()
        total_chunks = max(1, (len(raw_bytes) + chunk_size_bytes - 1) // chunk_size_bytes)
        batch_size = 8
        for start in range(0, total_chunks, batch_size):
            batch = client.batch()
            for idx in range(start, min(total_chunks, start + batch_size)):
                piece = raw_bytes[idx * chunk_size_bytes : (idx + 1) * chunk_size_bytes]
                encoded = base64.b64encode(piece).decode("ascii")
                doc_ref = client.collection("panoramaChunks").document(f"{image_id}__{idx}")
                batch.set(
                    doc_ref,
                    {
                        "imageId": image_id,
                        "instituteId": institute_id,
                        "index": idx,
                        "totalChunks": total_chunks,
                        "contentType": content_type,
                        "dataBase64": encoded,
                    },
                )
            batch.commit()
        return total_chunks

    def load_panorama_bytes(self, image_id: str, chunk_count: int) -> Optional[bytes]:
        client = require_firebase_firestore()
        col = client.collection("panoramaChunks")

        def _fetch(idx: int) -> Optional[bytes]:
            snap = col.document(f"{image_id}__{idx}").get()
            if not snap.exists:
                return None
            doc = snap.to_dict() or {}
            return base64.b64decode(doc["dataBase64"])

        if chunk_count <= 1:
            return _fetch(0)

        with ThreadPoolExecutor(max_workers=min(8, chunk_count)) as pool:
            parts = list(pool.map(_fetch, range(chunk_count)))
        if any(p is None for p in parts):
            return None
        return b"".join(parts)  # type: ignore[arg-type]

    def delete_panorama_chunks(self, image_id: str, chunk_count: int) -> int:
        client = require_firebase_firestore()
        batch_size = 20
        for start in range(0, chunk_count, batch_size):
            batch = client.batch()
            for idx in range(start, min(chunk_count, start + batch_size)):
                batch.delete(client.collection("panoramaChunks").document(f"{image_id}__{idx}"))
            batch.commit()
        return chunk_count

    def list_panoramas_by_institute(self, institute_id: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference(f"panoramas/{institute_id}").get() or {}
        items = [v for v in raw.values() if isinstance(v, dict)]
        items.sort(key=lambda x: x.get("createdAt") or "", reverse=True)
        return items

    def get_panorama(self, institute_id: str, pano_id: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        record = db.reference(f"panoramas/{institute_id}/{pano_id}").get()
        return record if isinstance(record, dict) else None

    def create_panorama(self, institute_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        pano_id = payload["panoId"]
        db.reference(f"panoramas/{institute_id}/{pano_id}").set(payload)
        return payload

    def update_panorama(self, institute_id: str, pano_id: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        updates["updatedAt"] = utc_now_iso()
        db.reference(f"panoramas/{institute_id}/{pano_id}").update(updates)
        return self.get_panorama(institute_id, pano_id) or {}

    def delete_panorama(self, institute_id: str, pano_id: str) -> None:
        db = require_firebase_db()
        db.reference(f"panoramas/{institute_id}/{pano_id}").delete()
        # Clean dangling links & exact 360° path hotspots in neighboring nodes
        all_nodes = self.list_panoramas_by_institute(institute_id)
        for node in all_nodes:
            node_updates: Dict[str, Any] = {}
            links = node.get("connectedTo") or []
            if pano_id in links:
                node_updates["connectedTo"] = [pid for pid in links if pid != pano_id]
            hotspots = node.get("hotspots") or []
            if hotspots:
                cleaned_hs = [h for h in hotspots if isinstance(h, dict) and h.get("targetPanoId") != pano_id]
                if len(cleaned_hs) != len(hotspots):
                    node_updates["hotspots"] = cleaned_hs
            if node_updates:
                db.reference(f"panoramas/{institute_id}/{node['panoId']}").update(node_updates)
        # Clean any stored 2D path geometry referencing this panorama
        paths = self.list_panorama_paths(institute_id)
        for edge in paths:
            if edge.get("fromPanoId") == pano_id or edge.get("toPanoId") == pano_id:
                edge_key = edge.get("edgeKey")
                if edge_key:
                    db.reference(f"panoramaPaths/{institute_id}/{edge_key}").delete()

    def list_panorama_paths(self, institute_id: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference(f"panoramaPaths/{institute_id}").get() or {}
        return [v for v in raw.values() if isinstance(v, dict)]

    def save_panorama_path(self, institute_id: str, edge: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        edge_key = edge["edgeKey"]
        db.reference(f"panoramaPaths/{institute_id}/{edge_key}").set(edge)
        return edge

    def delete_panorama_path(self, institute_id: str, edge_key: str) -> None:
        db = require_firebase_db()
        db.reference(f"panoramaPaths/{institute_id}/{edge_key}").delete()

    # ------------------------------------------------------------------
    # Route Assessments
    # ------------------------------------------------------------------
    def save_route_assessment(self, assessment_data: Dict[str, Any]) -> Dict[str, Any]:
        db = require_firebase_db()
        assessment_id = assessment_data["assessmentId"]
        db.reference(f"routeAssessments/{assessment_id}").set(assessment_data)
        return assessment_data

    def get_route_assessment(self, assessment_id: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        record = db.reference(f"routeAssessments/{assessment_id}").get()
        return record if isinstance(record, dict) else None

    # ------------------------------------------------------------------
    # Notifications & FCM Tokens
    # ------------------------------------------------------------------
    def create_notification(
        self,
        recipient_uid: str,
        title: str,
        message: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        db = require_firebase_db()
        notification_id = f"NTF-{uuid.uuid4().hex[:10].upper()}"
        record = {
            "notificationId": notification_id,
            "recipientId": recipient_uid,
            "title": title,
            "message": message,
            "readStatus": False,
            "metadata": metadata or {},
            "createdAt": utc_now_iso(),
        }
        db.reference(f"notifications/{recipient_uid}/{notification_id}").set(record)
        return record

    def list_notifications(self, recipient_uid: str) -> List[Dict[str, Any]]:
        db = require_firebase_db()
        raw = db.reference(f"notifications/{recipient_uid}").get() or {}
        items = [r for r in raw.values() if isinstance(r, dict)]
        items.sort(key=lambda r: r.get("createdAt") or "", reverse=True)
        return items

    def mark_notification_read(self, recipient_uid: str, notification_id: str) -> Optional[Dict[str, Any]]:
        db = require_firebase_db()
        ref = db.reference(f"notifications/{recipient_uid}/{notification_id}")
        existing = ref.get()
        if not isinstance(existing, dict):
            return None
        ref.update({"readStatus": True, "readAt": utc_now_iso()})
        existing["readStatus"] = True
        return existing

    def mark_all_notifications_read(self, recipient_uid: str) -> int:
        db = require_firebase_db()
        raw = db.reference(f"notifications/{recipient_uid}").get() or {}
        count = 0
        now = utc_now_iso()
        updates: Dict[str, Any] = {}
        for nid, record in raw.items():
            if isinstance(record, dict) and not record.get("readStatus"):
                updates[f"{nid}/readStatus"] = True
                updates[f"{nid}/readAt"] = now
                count += 1
        if updates:
            db.reference(f"notifications/{recipient_uid}").update(updates)
        return count

    def save_fcm_token(self, uid: str, token: str) -> None:
        db = require_firebase_db()
        db.reference(f"fcmTokens/{uid}").set({"token": token, "updatedAt": utc_now_iso()})

    def get_fcm_token(self, uid: str) -> Optional[str]:
        db = require_firebase_db()
        record = db.reference(f"fcmTokens/{uid}").get()
        if isinstance(record, dict):
            return record.get("token")
        return None

    # ------------------------------------------------------------------
    # Administrative Audit Log
    # ------------------------------------------------------------------
    def log_admin_activity(
        self,
        institute_id: str,
        admin_uid: str,
        admin_name: str,
        action: str,
        target_id: str,
        details: Optional[Dict[str, Any]] = None,
    ) -> None:
        db = require_firebase_db()
        log_id = f"LOG-{uuid.uuid4().hex[:10].upper()}"
        db.reference(f"adminActivityLogs/{institute_id}/{log_id}").set(
            {
                "logId": log_id,
                "instituteId": institute_id,
                "adminUid": admin_uid,
                "adminName": admin_name,
                "action": action,
                "targetId": target_id,
                "details": details or {},
                "timestamp": utc_now_iso(),
            }
        )

    # ------------------------------------------------------------------
    # Hazard Image Persistence (Cloud Firestore or Firebase Storage)
    # ------------------------------------------------------------------
    def upload_hazard_image(
        self,
        institute_id: str,
        report_ref: str,
        content: bytes,
        content_type: str,
        extension: str,
    ) -> str:
        storage = require_firebase_storage()
        bucket = storage.bucket()
        blob_path = f"hazard-reports/{institute_id}/{report_ref}{extension}"
        blob = bucket.blob(blob_path)
        token = str(uuid.uuid4())
        blob.metadata = {"firebaseStorageDownloadTokens": token}
        blob.upload_from_string(content, content_type=content_type)
        encoded_path = blob_path.replace("/", "%2F")
        return f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{encoded_path}?alt=media&token={token}"

    def save_hazard_image_firestore(
        self,
        image_id: str,
        institute_id: str,
        student_uid: str,
        content: bytes,
        content_type: str,
    ) -> str:
        client = require_firebase_firestore()
        encoded = base64.b64encode(content).decode("ascii")
        client.collection("hazardImages").document(image_id).set(
            {
                "imageId": image_id,
                "instituteId": institute_id,
                "studentUid": student_uid,
                "contentType": content_type,
                "sizeBytes": len(content),
                "dataBase64": encoded,
                "createdAt": utc_now_iso(),
            }
        )
        return image_id

    def get_hazard_image_firestore(self, image_id: str) -> Optional[Dict[str, Any]]:
        client = require_firebase_firestore()
        snap = client.collection("hazardImages").document(image_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()
