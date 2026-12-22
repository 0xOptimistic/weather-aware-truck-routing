from django.test import SimpleTestCase

from router.services.risk import (
    RiskLevel,
    classify_rain,
    classify_snow,
    classify_wind,
    evaluate_checkpoint_risk,
    rank_and_recommend_routes,
    summarize_route_risk,
)


class RiskRulesTests(SimpleTestCase):
    def test_wind_thresholds(self):
        self.assertEqual(classify_wind(0), RiskLevel.LOW)
        self.assertEqual(classify_wind(24.9), RiskLevel.LOW)
        self.assertEqual(classify_wind(25), RiskLevel.MODERATE)
        self.assertEqual(classify_wind(34.9), RiskLevel.MODERATE)
        self.assertEqual(classify_wind(35), RiskLevel.HIGH)
        self.assertEqual(classify_wind(44.9), RiskLevel.HIGH)
        self.assertEqual(classify_wind(45), RiskLevel.SEVERE)
        self.assertEqual(classify_wind(54.9), RiskLevel.SEVERE)
        self.assertEqual(classify_wind(55), RiskLevel.NO_TRAVEL)
        self.assertEqual(classify_wind(70), RiskLevel.NO_TRAVEL)

    def test_rain_thresholds(self):
        self.assertEqual(classify_rain(0.05), RiskLevel.LOW)
        self.assertEqual(classify_rain(0.10), RiskLevel.MODERATE)
        self.assertEqual(classify_rain(0.24), RiskLevel.MODERATE)
        self.assertEqual(classify_rain(0.25), RiskLevel.HIGH)
        self.assertEqual(classify_rain(0.49), RiskLevel.HIGH)
        self.assertEqual(classify_rain(0.50), RiskLevel.SEVERE)
        self.assertEqual(classify_rain(1.00), RiskLevel.SEVERE)
        self.assertEqual(classify_rain(1.01), RiskLevel.NO_TRAVEL)

    def test_snow_thresholds(self):
        self.assertEqual(classify_snow(0.2), RiskLevel.LOW)
        self.assertEqual(classify_snow(0.5), RiskLevel.MODERATE)
        self.assertEqual(classify_snow(0.99), RiskLevel.MODERATE)
        self.assertEqual(classify_snow(1.0), RiskLevel.HIGH)
        self.assertEqual(classify_snow(1.99), RiskLevel.HIGH)
        self.assertEqual(classify_snow(2.0), RiskLevel.SEVERE)
        self.assertEqual(classify_snow(3.0), RiskLevel.SEVERE)
        self.assertEqual(classify_snow(3.1), RiskLevel.NO_TRAVEL)

    def test_load_rule_55_mph_no_travel_for_any_load(self):
        res = evaluate_checkpoint_risk(wind_mph=55, rain_in_hr=0, snow_in_hr=0, load_weight_lb=0)
        self.assertEqual(res.overall_risk, RiskLevel.NO_TRAVEL)
        self.assertIsNotNone(res.load_rule_applied)

    def test_load_rule_45_to_54_mph_over_30000_lb(self):
        light = evaluate_checkpoint_risk(
            wind_mph=48, rain_in_hr=0, snow_in_hr=0, load_weight_lb=30_000
        )
        self.assertEqual(light.overall_risk, RiskLevel.SEVERE)
        self.assertIsNone(light.load_rule_applied)

        heavy = evaluate_checkpoint_risk(
            wind_mph=48, rain_in_hr=0, snow_in_hr=0, load_weight_lb=30_001
        )
        self.assertEqual(heavy.overall_risk, RiskLevel.NO_TRAVEL)
        self.assertIsNotNone(heavy.load_rule_applied)

    def test_load_rule_35_to_44_mph_over_40000_lb(self):
        medium = evaluate_checkpoint_risk(
            wind_mph=38, rain_in_hr=0, snow_in_hr=0, load_weight_lb=40_000
        )
        self.assertEqual(medium.overall_risk, RiskLevel.HIGH)
        self.assertIsNone(medium.load_rule_applied)

        heavy = evaluate_checkpoint_risk(
            wind_mph=38, rain_in_hr=0, snow_in_hr=0, load_weight_lb=40_001
        )
        self.assertEqual(heavy.overall_risk, RiskLevel.SEVERE)
        self.assertIsNotNone(heavy.load_rule_applied)

    def test_overall_risk_takes_worst_condition(self):
        res = evaluate_checkpoint_risk(
            wind_mph=10, rain_in_hr=0.0, snow_in_hr=2.5, load_weight_lb=20_000
        )
        self.assertEqual(res.overall_risk, RiskLevel.SEVERE)
        self.assertEqual(res.wind_risk, RiskLevel.LOW)
        self.assertEqual(res.snow_risk, RiskLevel.SEVERE)

    def test_summarize_route_risk_mileage_adds_up(self):
        checkpoints = [
            {"mile": 0, "risk": {"score": 0, "level": "Low", "load_rule_applied": None}},
            {"mile": 50, "risk": {"score": 3, "level": "Severe", "load_rule_applied": "Wind rule"}},
            {"mile": 100, "risk": {"score": 0, "level": "Low", "load_rule_applied": None}},
        ]
        summary = summarize_route_risk(checkpoints, total_distance_miles=100.0)
        self.assertAlmostEqual(summary["low_miles"], 50.0)
        self.assertAlmostEqual(summary["severe_miles"], 50.0)
        self.assertEqual(summary["load_escalations"], 1)
        self.assertAlmostEqual(summary["average_risk_score"], 1.5)

    def test_recommendation_priority_and_rank_labels(self):
        routes = [
            {
                "id": "r1",
                "duration_seconds": 10000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 25,
                    "high_miles": 0,
                    "average_risk_score": 0.5,
                },
            },
            {
                "id": "r2",
                "duration_seconds": 14000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 50,
                    "average_risk_score": 1.1,
                },
            },
            {
                "id": "r3",
                "duration_seconds": 9000,
                "risk_summary": {
                    "no_travel_miles": 10,
                    "severe_miles": 0,
                    "high_miles": 0,
                    "average_risk_score": 0.4,
                },
            },
        ]
        ranked = rank_and_recommend_routes(routes)
        self.assertEqual([r["id"] for r in ranked], ["r2", "r1", "r3"])
        self.assertEqual([r["label"] for r in ranked], ["Route A", "Route B", "Route C"])
        self.assertTrue(ranked[0]["is_recommended"])
        self.assertEqual(ranked[0]["recommendation_badge"], "Recommended")
        self.assertIn("Severe", ranked[0]["recommendation_reason"])
        self.assertIn("Route B", ranked[0]["recommendation_reason"])

    def test_tie_breaking_high_avg_and_time(self):
        routes = [
            {
                "id": "slower",
                "duration_seconds": 15000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 10,
                    "average_risk_score": 0.4,
                },
            },
            {
                "id": "faster",
                "duration_seconds": 12000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 10,
                    "average_risk_score": 0.4,
                },
            },
            {
                "id": "more-high",
                "duration_seconds": 9000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 20,
                    "average_risk_score": 0.2,
                },
            },
        ]
        ranked = rank_and_recommend_routes(routes)
        self.assertEqual([r["id"] for r in ranked], ["faster", "slower", "more-high"])
        self.assertIn("50 min faster than Route B", ranked[0]["recommendation_reason"])

        # Average risk tie-breaker when severe and high miles match.
        avg_routes = [
            {
                "id": "higher-avg",
                "duration_seconds": 9000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 0,
                    "average_risk_score": 0.8,
                },
            },
            {
                "id": "lower-avg",
                "duration_seconds": 11000,
                "risk_summary": {
                    "no_travel_miles": 0,
                    "severe_miles": 0,
                    "high_miles": 0,
                    "average_risk_score": 0.3,
                },
            },
        ]
        avg_ranked = rank_and_recommend_routes(avg_routes)
        self.assertEqual(avg_ranked[0]["id"], "lower-avg")
        self.assertIn("average weather risk", avg_ranked[0]["recommendation_reason"])

    def test_all_no_travel_badge_advises_delay(self):
        routes = [
            {
                "id": "nt-heavy",
                "duration_seconds": 9000,
                "risk_summary": {
                    "no_travel_miles": 80,
                    "severe_miles": 0,
                    "high_miles": 0,
                    "average_risk_score": 2.0,
                },
            },
            {
                "id": "nt-light",
                "duration_seconds": 10000,
                "risk_summary": {
                    "no_travel_miles": 20,
                    "severe_miles": 0,
                    "high_miles": 0,
                    "average_risk_score": 1.2,
                },
            },
        ]
        ranked = rank_and_recommend_routes(routes)
        self.assertEqual(ranked[0]["id"], "nt-light")
        self.assertEqual(ranked[0]["recommendation_badge"], "Lowest Exposure · Delay Advised")
        self.assertIn("delaying", ranked[0]["recommendation_reason"].lower())
