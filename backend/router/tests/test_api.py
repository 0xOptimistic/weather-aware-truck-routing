from unittest.mock import patch

from django.test import SimpleTestCase
from rest_framework.test import APIClient


class RoutePlanAPITests(SimpleTestCase):
    def setUp(self):
        self.client = APIClient()

    def test_health_endpoint(self):
        resp = self.client.get("/api/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

    def test_geocode_fallback_returns_major_city(self):
        with patch("router.services.geocoding.requests.get", side_effect=RuntimeError("offline")):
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

    def test_plan_routes_returns_three_ranked_routes_and_heatmap(self):
        with (
            patch("router.services.routing.requests.get", side_effect=RuntimeError("offline")),
            patch("router.services.weather.requests.get", side_effect=RuntimeError("offline")),
        ):
            resp = self.client.post(
                "/api/routes/plan/",
                {
                    "origin": "Chicago, IL",
                    "destination": "Omaha, NE",
                    "departure_time": "2026-12-22T12:00:00Z",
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
        self.assertEqual(sum(1 for r in payload["routes"] if r["is_recommended"]), 1)
        self.assertEqual(len(payload["heatmap"]["frames"]), 49)
        self.assertGreater(len(payload["routes"][0]["checkpoints"]), 2)
