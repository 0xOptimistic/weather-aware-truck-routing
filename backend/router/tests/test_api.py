from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase
from rest_framework.test import APIClient


class RoutePlanAPITests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def test_health_endpoint(self):
        resp = self.client.get("/api/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

    def test_geocode_fallback_returns_major_city(self):
        with patch(
            "router.services.geocoding.get_session",
            side_effect=lambda: _FailingSession(),
        ):
            resp = self.client.get("/api/geocode/?q=Chicago")
        self.assertEqual(resp.status_code, 200)
        results = resp.json()["results"]
        self.assertGreaterEqual(len(results), 1)
        self.assertIn("Chicago", results[0]["display_name"])

    def test_plan_routes_validation_rejects_invalid_interval(self):
        resp = self.client.post(
            "/api/routes/plan/",
            {
                "origin": "Chicago, IL",
                "destination": "Denver, CO",
                "departure_time": "2026-12-22T12:00:00Z",
                "load_weight_lb": 42000,
                "sampling_interval_miles": 15,
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_plan_routes_rejects_origin_too_close_to_destination(self):
        resp = self.client.post(
            "/api/routes/plan/",
            {
                "origin": "Chicago, IL",
                "destination": "Chicago Downtown",
                "departure_time": "2026-12-22T12:00:00Z",
                "load_weight_lb": 35000,
                "sampling_interval_miles": 25,
                "origin_coords": [41.8781, -87.6298],
                "destination_coords": [41.8820, -87.6278],
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIn("5 miles", resp.json()["error"])

    def test_plan_routes_returns_three_ranked_routes_and_structured_heatmap(self):
        far_future = (datetime.now(UTC) + timedelta(days=20)).isoformat()
        with (
            patch(
                "router.services.routing.get_session",
                side_effect=lambda: _FailingSession(),
            ),
            patch(
                "router.services.weather.get_session",
                side_effect=lambda: _FailingSession(),
            ),
        ):
            resp = self.client.post(
                "/api/routes/plan/",
                {
                    "origin": "Chicago, IL",
                    "destination": "Omaha, NE",
                    "departure_time": far_future,
                    "load_weight_lb": 45000,
                    "sampling_interval_miles": 50,
                    "origin_coords": [41.8781, -87.6298],
                    "destination_coords": [41.2565, -95.9345],
                },
                format="json",
            )
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(len(payload["routes"]), 3)
        self.assertEqual(
            [r["label"] for r in payload["routes"]],
            ["Route A", "Route B", "Route C"],
        )
        self.assertEqual(sum(1 for r in payload["routes"] if r["is_recommended"]), 1)
        self.assertIn("effective_interval_miles", payload["routes"][0])
        self.assertIn("condition", payload["routes"][0]["checkpoints"][0]["weather"])
        self.assertIn("timing_ms", payload["meta"])
        self.assertGreaterEqual(len(payload["warnings"]), 1)

        hm = payload["heatmap"]
        self.assertEqual(hm["rows"], 6)
        self.assertEqual(hm["cols"], 8)
        self.assertEqual(len(hm["points"]), 48)
        self.assertEqual(len(hm["frames"]), 49)
        self.assertIn("min_lat", hm["bounds"])
        self.assertIn("max_lon", hm["bounds"])


class _FailingSession:
    def get(self, *args, **kwargs):
        import requests

        raise requests.ConnectionError("offline")
