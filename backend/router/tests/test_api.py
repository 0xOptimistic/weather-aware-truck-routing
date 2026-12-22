from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import requests
from django.core.cache import cache
from django.test import SimpleTestCase
from rest_framework.test import APIClient


def _mock_osrm_response():
    """Return 3 realistic drivable Chicago -> Omaha test polylines."""
    def _route(mid_lat, dist_m, dur_s):
        return {
            "distance": dist_m,
            "duration": dur_s,
            "geometry": {
                "coordinates": [
                    [-87.6298, 41.8781],
                    [-91.5, mid_lat],
                    [-95.9345, 41.2565],
                ]
            },
        }

    class _Resp:
        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            return {
                "code": "Ok",
                "routes": [
                    _route(41.6, 740_000, 25_000),
                    _route(42.4, 790_000, 27_500),
                    _route(40.7, 810_000, 28_400),
                ],
            }

    return _Resp()


class _MockOSRMSession:
    def get(self, *args, **kwargs):
        return _mock_osrm_response()


class _NoRouteOSRMSession:
    def get(self, *args, **kwargs):
        class _Resp:
            status_code = 400

            def raise_for_status(self):
                raise AssertionError("Should handle OSRM NoRoute cleanly")

            def json(self):
                return {"code": "NoRoute", "message": "Impossible route between points"}

        return _Resp()


class _FailingSession:
    def get(self, *args, **kwargs):
        raise requests.ConnectionError("offline")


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

    def test_plan_routes_rejects_unroutable_ocean_pair_with_422(self):
        with patch(
            "router.services.routing.get_session",
            side_effect=lambda: _NoRouteOSRMSession(),
        ):
            resp = self.client.post(
                "/api/routes/plan/",
                {
                    "origin": "New York, NY",
                    "destination": "London, UK",
                    "departure_time": "2026-12-22T12:00:00Z",
                    "load_weight_lb": 40000,
                    "sampling_interval_miles": 25,
                    "origin_coords": [40.7128, -74.0060],
                    "destination_coords": [51.5072, -0.1276],
                },
                format="json",
            )
        self.assertEqual(resp.status_code, 422)
        self.assertIn("No drivable road route", resp.json()["error"])

    def test_plan_routes_returns_503_when_routing_service_down(self):
        with patch(
            "router.services.routing.get_session",
            side_effect=lambda: _FailingSession(),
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
        self.assertEqual(resp.status_code, 503)

    def test_plan_routes_warns_loudly_on_simulated_weather_and_zero_load(self):
        far_future = (datetime.now(UTC) + timedelta(days=20)).isoformat()
        with (
            patch(
                "router.services.routing.get_session",
                side_effect=lambda: _MockOSRMSession(),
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
                    "load_weight_lb": 0,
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

        joined_warnings = " ".join(payload["warnings"])
        self.assertIn("SIMULATED", joined_warnings.upper())
        self.assertIn("0 lb", joined_warnings)
        self.assertIn("14 days", joined_warnings)

        hm = payload["heatmap"]
        self.assertEqual(hm["rows"], 6)
        self.assertEqual(hm["cols"], 8)
        self.assertEqual(len(hm["points"]), 48)
        self.assertEqual(len(hm["frames"]), 49)
        self.assertIn("min_lat", hm["bounds"])
        self.assertIn("max_lon", hm["bounds"])

    def test_describe_condition_matches_risk_thresholds(self):
        from router.services.weather import describe_condition

        # WMO 75 (heavy snow code) with only 0.386 in/hr must NOT say "Heavy snow".
        self.assertEqual(describe_condition(75, snow_in_hr=0.386, rain_in_hr=0.0), "Light snow")
        self.assertEqual(describe_condition(73, snow_in_hr=0.75, rain_in_hr=0.0), "Moderate snow")
        self.assertEqual(describe_condition(75, snow_in_hr=1.5, rain_in_hr=0.0), "Steady snow")
        self.assertEqual(describe_condition(75, snow_in_hr=2.5, rain_in_hr=0.0), "Heavy snow")
        self.assertEqual(describe_condition(75, snow_in_hr=3.5, rain_in_hr=0.0), "Extreme snow")
        self.assertEqual(describe_condition(65, snow_in_hr=0.0, rain_in_hr=0.12), "Moderate rain")
        self.assertEqual(describe_condition(61, snow_in_hr=0.0, rain_in_hr=0.02), "Light rain")
        self.assertEqual(describe_condition(75, snow_in_hr=0.0, rain_in_hr=0.0), "Snow flurries")

    def test_reverse_geocode_endpoint_and_validation(self):
        bad = self.client.get("/api/reverse-geocode/?lat=abc&lon=-87.6")
        self.assertEqual(bad.status_code, 400)
        oob = self.client.get("/api/reverse-geocode/?lat=95&lon=-87.6")
        self.assertEqual(oob.status_code, 400)

        with patch(
            "router.services.geocoding.get_session",
            side_effect=lambda: _FailingSession(),
        ):
            resp = self.client.get("/api/reverse-geocode/?lat=41.8781&lon=-87.6298")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("display_name", data)
        self.assertAlmostEqual(data["lat"], 41.8781, places=4)
        self.assertAlmostEqual(data["lon"], -87.6298, places=4)

