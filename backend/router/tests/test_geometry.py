from datetime import UTC, datetime

from django.test import SimpleTestCase

from router.services.geometry import (
    build_corridor_grid,
    describe_corridor_direction,
    haversine_miles,
    sample_route_checkpoints,
)


class GeometryHelpersTests(SimpleTestCase):
    def test_haversine_chicago_to_denver(self):
        dist = haversine_miles(41.8781, -87.6298, 39.7392, -104.9903)
        self.assertGreater(dist, 900.0)
        self.assertLess(dist, 940.0)

    def test_sampling_10_25_50_miles_and_monotonic_eta(self):
        coords = [(41.8781, -87.6298), (41.5, -91.0), (41.2565, -95.9345)]
        dep = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
        for interval in (10, 25, 50):
            cps, effective = sample_route_checkpoints(
                coords,
                total_distance_miles=460.0,
                total_duration_seconds=28800,
                departure_dt=dep,
                interval_miles=interval,
            )
            self.assertEqual(effective, interval)
            self.assertEqual(cps[0]["mile"], 0.0)
            self.assertEqual(cps[-1]["mile"], 460.0)
            etas = [cp["eta_hours_from_start"] for cp in cps]
            self.assertEqual(etas, sorted(etas))
            self.assertGreater(len(cps), 460 // interval - 1)

    def test_sampling_auto_scales_when_exceeding_max_checkpoints(self):
        coords = [(40.7128, -74.0060), (34.0522, -118.2437)]
        dep = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
        cps, effective = sample_route_checkpoints(
            coords,
            total_distance_miles=2800.0,
            total_duration_seconds=150000,
            departure_dt=dep,
            interval_miles=10,
            max_checkpoints=150,
        )
        self.assertGreater(effective, 10)
        self.assertLessEqual(len(cps), 155)
        self.assertEqual(cps[-1]["mile"], 2800.0)

    def test_build_corridor_grid_structure_and_ordering(self):
        routes = [
            [(41.8, -87.6), (39.7, -104.9)],
            [(42.5, -88.0), (40.5, -96.0), (39.7, -104.9)],
        ]
        grid = build_corridor_grid(routes, rows=6, cols=8)
        self.assertEqual(grid["rows"], 6)
        self.assertEqual(grid["cols"], 8)
        self.assertEqual(len(grid["points"]), 48)
        bounds = grid["bounds"]
        self.assertLess(bounds["min_lat"], 39.7)
        self.assertGreater(bounds["max_lat"], 42.5)
        self.assertLess(bounds["min_lon"], -104.9)
        self.assertGreater(bounds["max_lon"], -87.6)
        # Row-major check: point 0 is South-West, last point is North-East.
        self.assertAlmostEqual(grid["points"][0]["lat"], bounds["min_lat"], places=4)
        self.assertAlmostEqual(grid["points"][0]["lon"], bounds["min_lon"], places=4)
        self.assertAlmostEqual(grid["points"][-1]["lat"], bounds["max_lat"], places=4)
        self.assertAlmostEqual(grid["points"][-1]["lon"], bounds["max_lon"], places=4)

    def test_describe_corridor_direction(self):
        # East-West route: Chicago -> Denver
        chi = (41.8781, -87.6298)
        den = (39.7392, -104.9903)
        self.assertEqual(describe_corridor_direction(chi, den, (40.8, -96.3)), "Direct Corridor")
        self.assertEqual(describe_corridor_direction(chi, den, (42.8, -96.3)), "Northern Corridor")
        self.assertEqual(describe_corridor_direction(chi, den, (38.5, -96.3)), "Southern Corridor")

        # North-South route: Dallas -> Minneapolis
        dal = (32.7767, -96.7970)
        msp = (44.9778, -93.2650)
        self.assertEqual(describe_corridor_direction(dal, msp, (38.9, -91.5)), "Eastern Corridor")
        self.assertEqual(describe_corridor_direction(dal, msp, (38.9, -98.5)), "Western Corridor")
