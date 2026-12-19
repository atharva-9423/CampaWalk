import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.core.constants import (
    ALLOWED_STATUS_TRANSITIONS,
    ORS_PROFILES,
    OSRM_PROFILES,
    ReportStatus,
    TravelCategory,
    UserRole,
)
from app.services.analytics_service import compute_analytics, compute_dashboard_metrics
from app.services.risk_engine import RiskModelMetadata, assess_routes, assess_single_route
from app.utils.geo import (
    haversine_distance_meters,
    is_within_bounds,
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
        unverified_old = {
            "reportId": "CW-TEST2",
            "category": "unsafe_pedestrian_crossings",
            "status": "SUBMITTED",
            "latitude": 25.2650,
            "longitude": 82.9901,
            "submittedAt": old.isoformat(),
        }
        res_verified = assess_single_route(route, [verified_recent], TravelCategory.PEDESTRIAN)
        res_old = assess_single_route(route, [unverified_old], TravelCategory.PEDESTRIAN)
        self.assertGreater(res_verified["risk_score"], res_old["risk_score"])
        self.assertEqual(res_verified["counts"]["verified_hazards"], 1)
        self.assertEqual(res_old["counts"]["outdated_reports"], 1)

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


if __name__ == "__main__":
    unittest.main()
