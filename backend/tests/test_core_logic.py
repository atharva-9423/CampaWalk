import io
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image, PngImagePlugin

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pydantic import ValidationError

from app.api.assistant import _fmt_distance, _fmt_duration, _parse_intent
from app.api.panoramas import (
    _canonical_edge_key,
    _enrich_panoramas,
    _normalize_pitch,
    _normalize_yaw,
    _optimize_panorama,
    _polyline_length_meters,
    _sanitize_hotspots,
)
from app.core.constants import (
    ALLOWED_STATUS_TRANSITIONS,
    ORS_PROFILES,
    OSRM_PROFILES,
    ReportStatus,
    TravelCategory,
    UserRole,
)
from app.schemas.panorama import PanoramaCreateRequest, PanoramaHotspot, PanoramaPathSaveRequest
from app.services.ai_image_detector import inspect_image_for_ai
from app.services.analytics_service import compute_analytics, compute_dashboard_metrics
from app.services.risk_engine import (
    RiskModelMetadata,
    assess_routes,
    assess_single_route,
    select_recommended_route_id,
)
from app.utils.geo import (
    build_avoid_multipolygon,
    compass_bearing_degrees,
    haversine_distance_meters,
    is_within_bounds,
    make_avoid_polygon_ring,
    min_distance_to_polyline_meters,
)


class TestCampaWalkCoreLogic(unittest.TestCase):
    def test_exactly_two_roles_defined(self):
        self.assertEqual({r.value for r in UserRole}, {"student", "institute_admin"})

    def test_five_travel_categories_defined(self):
        self.assertEqual(
            {c.value for c in TravelCategory},
            {"pedestrian", "cyclist", "two_wheeler", "car", "heavy_vehicle"},
        )

    def test_routing_profiles_do_not_silently_substitute(self):
        # ORS does not have a dedicated two_wheeler profile
        self.assertNotIn(TravelCategory.TWO_WHEELER, ORS_PROFILES)
        self.assertEqual(ORS_PROFILES[TravelCategory.HEAVY_VEHICLE], "driving-hgv")
        # OSRM does not have dedicated heavy_vehicle or two_wheeler profiles
        self.assertNotIn(TravelCategory.HEAVY_VEHICLE, OSRM_PROFILES)
        self.assertNotIn(TravelCategory.TWO_WHEELER, OSRM_PROFILES)

    def test_strict_status_workflow_transitions(self):
        self.assertIn(ReportStatus.VERIFIED, ALLOWED_STATUS_TRANSITIONS[ReportStatus.UNDER_REVIEW])
        self.assertNotIn(ReportStatus.RESOLVED, ALLOWED_STATUS_TRANSITIONS[ReportStatus.SUBMITTED])
        self.assertEqual(ALLOWED_STATUS_TRANSITIONS[ReportStatus.RESOLVED], set())
        self.assertEqual(ALLOWED_STATUS_TRANSITIONS[ReportStatus.REJECTED], set())

    def test_geo_distance_and_bounds(self):
        d = haversine_distance_meters(25.2677, 82.9913, 25.2686, 82.9913)
        self.assertGreater(d, 90)
        self.assertLess(d, 110)

        poly = [[25.2600, 82.9900], [25.2700, 82.9900]]
        dist = min_distance_to_polyline_meters(25.2650, 82.9905, poly)
        self.assertLess(dist, 65)

        bounds = {"minLat": 25.2, "maxLat": 25.3, "minLng": 82.9, "maxLng": 83.1}
        self.assertTrue(is_within_bounds(25.26, 82.99, bounds))
        self.assertFalse(is_within_bounds(28.61, 77.20, bounds))

    def test_risk_engine_insufficient_data_honesty(self):
        route = {
            "route_id": "route-1",
            "name": "Primary route",
            "distance_meters": 1500,
            "duration_seconds": 900,
            "coordinates": [[25.2600, 82.9900], [25.2700, 82.9900]],
        }
        result = assess_single_route(route, [], TravelCategory.PEDESTRIAN)
        self.assertIsNone(result["risk_score"])
        self.assertEqual(result["risk_level"], "INSUFFICIENT_DATA")
        self.assertFalse(RiskModelMetadata.ML_MODEL_TRAINED)
        self.assertIn("not mean a route is completely safe", result["safety_disclaimer"].lower())

    def test_risk_engine_weights_verified_and_recency(self):
        now = datetime.now(timezone.utc)
        old = now - timedelta(days=45)
        route = {
            "route_id": "route-1",
            "name": "Primary route",
            "distance_meters": 1200,
            "duration_seconds": 700,
            "coordinates": [[25.2600, 82.9900], [25.2700, 82.9900]],
        }
        verified_recent = {
            "reportId": "CW-TEST1",
            "category": "unsafe_pedestrian_crossings",
            "status": "VERIFIED",
            "latitude": 25.2650,
            "longitude": 82.9901,
            "submittedAt": now.isoformat(),
        }
        verified_old = {
            "reportId": "CW-TEST2",
            "category": "unsafe_pedestrian_crossings",
            "status": "VERIFIED",
            "latitude": 25.2650,
            "longitude": 82.9901,
            "submittedAt": old.isoformat(),
        }
        res_verified = assess_single_route(route, [verified_recent], TravelCategory.PEDESTRIAN)
        res_old = assess_single_route(route, [verified_old], TravelCategory.PEDESTRIAN)
        self.assertGreater(res_verified["risk_score"], res_old["risk_score"])
        self.assertEqual(res_verified["counts"]["verified_hazards"], 1)
        self.assertEqual(res_old["counts"]["outdated_reports"], 1)

    def test_verification_gate_excludes_unverified_and_rejected(self):
        now = datetime.now(timezone.utc).isoformat()
        route = {
            "route_id": "route-1",
            "name": "Primary route",
            "distance_meters": 1200,
            "duration_seconds": 700,
            "coordinates": [[25.2600, 82.9900], [25.2700, 82.9900]],
        }
        non_verified_reports = [
            {"reportId": "CW-1", "category": "potholes", "status": "SUBMITTED", "latitude": 25.2650, "longitude": 82.9900, "submittedAt": now},
            {"reportId": "CW-2", "category": "potholes", "status": "UNDER_REVIEW", "latitude": 25.2650, "longitude": 82.9900, "submittedAt": now},
            {"reportId": "CW-3", "category": "potholes", "status": "REJECTED", "latitude": 25.2650, "longitude": 82.9900, "submittedAt": now},
            {"reportId": "CW-4", "category": "potholes", "status": "RESOLVED", "latitude": 25.2650, "longitude": 82.9900, "submittedAt": now},
        ]
        res = assess_single_route(route, non_verified_reports, TravelCategory.CAR)
        self.assertIsNone(res["risk_score"])
        self.assertEqual(res["counts"]["total_relevant_reports"], 0)
        self.assertEqual(res["matched_hazards"], [])

    def test_ai_image_detector_rejects_sd_png_metadata(self):
        arr = np.random.default_rng(7).integers(0, 255, (256, 256, 3), dtype=np.uint8)
        img = Image.fromarray(arr, mode="RGB")
        meta = PngImagePlugin.PngInfo()
        meta.add_text("parameters", "pothole on wet asphalt\nNegative prompt: blurry\nSteps: 28, Sampler: Euler a, CFG scale: 7")
        buf = io.BytesIO()
        img.save(buf, format="PNG", pnginfo=meta)
        result = inspect_image_for_ai(buf.getvalue())
        self.assertTrue(result["is_ai_detected"])
        self.assertEqual(result["verdict"], "AI_DETECTED_REJECTED")
        self.assertTrue(any("parameters" in s or "Steps/Sampler" in s for s in result["signals"]))

    def test_ai_image_detector_rejects_c2pa_iptc_marker(self):
        arr = np.random.default_rng(9).integers(0, 255, (200, 300, 3), dtype=np.uint8)
        buf = io.BytesIO()
        Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=85)
        raw = buf.getvalue() + b"jumb c2pa.actions trainedAlgorithmicMedia"
        result = inspect_image_for_ai(raw)
        self.assertTrue(result["is_ai_detected"])
        self.assertEqual(result["verdict"], "AI_DETECTED_REJECTED")

    def test_ai_image_detector_passes_genuine_camera_exif_jpeg(self):
        arr = np.random.default_rng(11).integers(20, 235, (300, 400, 3), dtype=np.uint8)
        img = Image.fromarray(arr, mode="RGB")
        exif = img.getexif()
        exif[0x010F] = "Canon"          # Make
        exif[0x0110] = "EOS R6"         # Model
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=88, exif=exif.tobytes())
        result = inspect_image_for_ai(buf.getvalue())
        self.assertFalse(result["is_ai_detected"])
        self.assertEqual(result["verdict"], "PASSED")
        self.assertTrue(result["metadata_summary"]["has_camera_exif"])

    def test_risk_engine_comparative_notes(self):
        now = datetime.now(timezone.utc).isoformat()
        routes = [
            {
                "route_id": "r1",
                "name": "Route A",
                "distance_meters": 1000,
                "duration_seconds": 600,
                "coordinates": [[25.2600, 82.9900], [25.2700, 82.9900]],
            },
            {
                "route_id": "r2",
                "name": "Route B",
                "distance_meters": 1200,
                "duration_seconds": 720,
                "coordinates": [[25.2600, 82.9950], [25.2700, 82.9950]],
            },
        ]
        reports = [
            {
                "reportId": "CW-A1",
                "category": "potholes",
                "status": "VERIFIED",
                "latitude": 25.2650,
                "longitude": 82.9900,
                "submittedAt": now,
            },
            {
                "reportId": "CW-B1",
                "category": "dangerous_road_conditions",
                "status": "VERIFIED",
                "latitude": 25.2650,
                "longitude": 82.9950,
                "submittedAt": now,
            },
            {
                "reportId": "CW-B2",
                "category": "waterlogging",
                "status": "VERIFIED",
                "latitude": 25.2660,
                "longitude": 82.9950,
                "submittedAt": now,
            },
        ]
        results = assess_routes(routes, reports, TravelCategory.TWO_WHEELER)
        self.assertLess(results[0]["risk_score"], results[1]["risk_score"])
        self.assertIn("Lowest relative", results[0]["comparative_note"])

    def test_analytics_empty_state_zero_fabrication(self):
        metrics = compute_dashboard_metrics([])
        self.assertEqual(metrics["total_reports"], 0)
        self.assertEqual(metrics["pending_reviews"], 0)
        self.assertEqual(metrics["verified_hazards"], 0)
        self.assertEqual(metrics["geographic_concentration"], [])

        analytics = compute_analytics([])
        self.assertFalse(analytics["has_data"])
        self.assertEqual(analytics["submission_trends"], [])

    def test_avoid_polygon_filters_unverified_and_endpoints(self):
        ring = make_avoid_polygon_ring(25.2650, 82.9900, radius_meters=35.0)
        self.assertEqual(ring[0], ring[-1])
        self.assertEqual(len(ring), 9)

        hazards = [
            {"report_id": "CW-UNV", "status": "SUBMITTED", "latitude": 25.2650, "longitude": 82.9900},
            {"report_id": "CW-END", "status": "VERIFIED", "latitude": 25.2600, "longitude": 82.9900},
            {"report_id": "CW-OK1", "status": "VERIFIED", "latitude": 25.2650, "longitude": 82.9900},
            {"report_id": "CW-OK2", "status": "ACTION_ASSIGNED", "latitude": 25.2665, "longitude": 82.9900},
        ]
        poly, ids = build_avoid_multipolygon(
            hazards,
            origin_lat=25.2600,
            origin_lng=82.9900,
            dest_lat=25.2700,
            dest_lng=82.9900,
            radius_meters=35.0,
            endpoint_buffer_meters=30.0,
        )
        self.assertIsNotNone(poly)
        self.assertEqual(poly["type"], "MultiPolygon")
        self.assertEqual(ids, ["CW-OK1", "CW-OK2"])

    def test_select_recommended_route_prefers_lower_exposure(self):
        assessments = [
            {
                "route_id": "route-1",
                "risk_score": 48.0,
                "duration_seconds": 600,
                "distance_meters": 2000,
                "counts": {"verified_hazards": 1},
            },
            {
                "route_id": "route-detour",
                "risk_score": None,
                "duration_seconds": 720,
                "distance_meters": 2400,
                "counts": {"verified_hazards": 0},
            },
        ]
        self.assertEqual(select_recommended_route_id(assessments), "route-detour")

        # When zero routes have any reports, pick fastest route
        no_data = [
            {"route_id": "r-slow", "risk_score": None, "duration_seconds": 900, "distance_meters": 2500, "counts": {}},
            {"route_id": "r-fast", "risk_score": None, "duration_seconds": 600, "distance_meters": 2000, "counts": {}},
        ]
        self.assertEqual(select_recommended_route_id(no_data), "r-fast")

    def test_compass_bearing_cardinal_directions(self):
        lat, lon = 21.0056, 79.0478
        north = compass_bearing_degrees(lat, lon, lat + 0.001, lon)
        east = compass_bearing_degrees(lat, lon, lat, lon + 0.001)
        south = compass_bearing_degrees(lat, lon, lat - 0.001, lon)
        west = compass_bearing_degrees(lat, lon, lat, lon - 0.001)

        self.assertLess(abs(north - 0.0), 0.5)
        self.assertLess(abs(east - 90.0), 0.5)
        self.assertLess(abs(south - 180.0), 0.5)
        self.assertLess(abs(west - 270.0), 0.5)

    def test_enrich_panoramas_computes_links_and_drops_dangling(self):
        nodes = [
            {
                "panoId": "PANO-A",
                "title": "Main Gate",
                "latitude": 21.0056,
                "longitude": 79.0478,
                "connectedTo": ["PANO-B", "PANO-MISSING"],
            },
            {
                "panoId": "PANO-B",
                "title": "Academic Block",
                "latitude": 21.0056,
                "longitude": 79.0488,
                "connectedTo": ["PANO-A"],
            },
        ]
        enriched = {n["panoId"]: n for n in _enrich_panoramas(nodes)}
        a_neighbors = enriched["PANO-A"]["neighbors"]
        self.assertEqual(len(a_neighbors), 1)
        self.assertEqual(a_neighbors[0]["panoId"], "PANO-B")
        self.assertGreater(a_neighbors[0]["distanceMeters"], 90)
        self.assertLess(a_neighbors[0]["distanceMeters"], 120)
        self.assertLess(abs(a_neighbors[0]["bearingDeg"] - 90.0), 1.0)
        self.assertEqual(enriched["PANO-A"]["imageUrl"], "/api/v1/panoramas/PANO-A/image")

    def test_optimize_panorama_and_schema_validation(self):
        arr = np.random.default_rng(19).integers(0, 255, (500, 1000, 3), dtype=np.uint8)
        buf = io.BytesIO()
        Image.fromarray(arr, mode="RGB").save(buf, format="PNG")
        original = buf.getvalue()
        preserved, w, h, mime = _optimize_panorama(original)
        self.assertEqual(preserved, original)  # 100% lossless byte-for-byte preservation
        self.assertEqual(mime, "image/png")
        self.assertEqual((w, h), (1000, 500))

        with self.assertRaises(ValidationError):
            PanoramaCreateRequest(
                image_id="panoimg-1234",
                title="Bad Lat",
                latitude=95.0,
                longitude=79.0,
                chunk_count=1,
                size_bytes=1024,
                width=2000,
                height=1000,
            )

    def test_exact_hotspots_and_starting_facing_preservation(self):
        self.assertEqual(_normalize_yaw(-15.0), 345.0)
        self.assertEqual(_normalize_yaw(372.44), 12.4)
        self.assertEqual(_normalize_pitch(92.0), 85.0)
        self.assertEqual(_normalize_pitch(-92.0), -85.0)

        sanitized = _sanitize_hotspots(
            [
                {"hotspotId": "hs-1", "targetPanoId": "PANO-B", "label": "Toward Library", "yaw": -30.0, "pitch": -12.5},
                {"hotspotId": "hs-self", "targetPanoId": "PANO-A", "label": "Self", "yaw": 0, "pitch": 0},
                {"hotspotId": "hs-bad", "targetPanoId": "PANO-GHOST", "label": "Ghost", "yaw": 0, "pitch": 0},
            ],
            valid_ids={"PANO-A", "PANO-B"},
            self_id="PANO-A",
        )
        self.assertEqual(len(sanitized), 1)
        self.assertEqual(sanitized[0]["yaw"], 330.0)
        self.assertEqual(sanitized[0]["pitch"], -12.5)

        nodes = [
            {
                "panoId": "PANO-A",
                "title": "Main Gate",
                "latitude": 21.0056,
                "longitude": 79.0478,
                "initialYaw": 142.3,
                "initialPitch": -4.5,
                "hotspots": sanitized,
                "connectedTo": [],
            },
            {
                "panoId": "PANO-B",
                "title": "Library Block",
                "latitude": 21.0056,
                "longitude": 79.0488,
                "initialYaw": 10.0,
                "initialPitch": 0.0,
                "hotspots": [],
                "connectedTo": [],
            },
        ]
        enriched = {n["panoId"]: n for n in _enrich_panoramas(nodes)}
        a = enriched["PANO-A"]
        self.assertEqual(a["initialYaw"], 142.3)
        self.assertEqual(a["initialPitch"], -4.5)
        self.assertEqual(a["connectedTo"], ["PANO-B"])
        self.assertEqual(a["hotspots"][0]["label"], "Toward Library")
        self.assertEqual(a["hotspots"][0]["targetTitle"], "Library Block")
        self.assertEqual(a["hotspots"][0]["yaw"], 330.0)
        self.assertGreater(a["hotspots"][0]["distanceMeters"], 90)

        with self.assertRaises(ValidationError):
            PanoramaHotspot(target_pano_id="PANO-B", yaw=10.0, pitch=90.0)

    def test_canonical_edge_key_and_polyline_length(self):
        k1, a1, b1 = _canonical_edge_key("PANO-B", "PANO-A")
        k2, a2, b2 = _canonical_edge_key("PANO-A", "PANO-B")
        self.assertEqual(k1, k2)
        self.assertEqual((k1, a1, b1), ("PANO-A__PANO-B", "PANO-A", "PANO-B"))
        self.assertEqual((a2, b2), ("PANO-A", "PANO-B"))

        # Two segments ~111 m each = ~222 m total
        dist = _polyline_length_meters([
            [21.0050, 79.0470],
            [21.0060, 79.0470],
            [21.0070, 79.0470],
        ])
        self.assertGreater(dist, 210)
        self.assertLess(dist, 235)

        req = PanoramaPathSaveRequest(
            from_pano_id="PANO-A",
            to_pano_id="PANO-B",
            mode="manual",
            waypoints=[[21.0055, 79.0472]],
        )
        self.assertEqual(req.mode, "manual")
        with self.assertRaises(ValidationError):
            PanoramaPathSaveRequest(
                from_pano_id="PANO-A",
                to_pano_id="PANO-B",
                mode="invalid_mode",
            )

    def test_assistant_intent_parsing_and_formatting(self):
        self.assertEqual(_parse_intent("Hey Campa, take me home"), ("GO_HOME", ""))
        self.assertEqual(_parse_intent("Ok Campa navigate to Sitabuldi"), ("GO_DESTINATION", "sitabuldi"))
        self.assertEqual(_parse_intent("Are there any potholes ahead?"), ("HAZARDS_AHEAD", ""))
        self.assertEqual(_parse_intent("Hey Campa"), ("HELP", ""))
        self.assertEqual(_parse_intent("Tell me a cricket score")[0], "OUT_OF_DOMAIN")
        self.assertEqual(_fmt_distance(420), "420 meters")
        self.assertEqual(_fmt_distance(2450), "2.5 kilometers")
        self.assertEqual(_fmt_duration(600), "10 minutes")


if __name__ == "__main__":
    unittest.main()
