"""Weather risk classification, load-weight rules, and route recommendation engine.

Implements the exact thresholds specified in the Spotter Full Stack Developer
assessment:

| Condition | Low (0)     | Moderate (1) | High (2)    | Severe (3)  | No Travel (4) |
|-----------|-------------|--------------|-------------|-------------|---------------|
| Wind      | <25 mph     | 25-34        | 35-44       | 45-54       | >=55 mph      |
| Rain      | <0.10 in/hr | 0.10-0.25    | 0.25-0.50   | 0.50-1.00   | >1.00         |
| Snow      | <0.5 in/hr  | 0.5-1.0      | 1.0-2.0     | 2.0-3.0     | >3.0          |

Load rules (wind speed overrides):
- >= 55 mph -> No Travel for any load
- 45-54 mph + > 30,000 lb -> No Travel
- 35-44 mph + > 40,000 lb -> Severe

Route recommendation priority:
1. Fewest No Travel miles (critical safety gate)
2. Fewest Severe miles
3. Fewest High miles
4. Lowest average risk
5. Shortest travel time
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum
from typing import Any


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


RISK_LABELS: dict[RiskLevel, str] = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}


@dataclass(frozen=True)
class CheckpointRisk:
    wind_risk: RiskLevel
    wind_risk_base: RiskLevel
    rain_risk: RiskLevel
    snow_risk: RiskLevel
    overall_risk: RiskLevel
    load_rule_applied: str | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": int(self.overall_risk),
            "level": RISK_LABELS[self.overall_risk],
            "wind_risk": RISK_LABELS[self.wind_risk],
            "wind_risk_score": int(self.wind_risk),
            "wind_risk_base": RISK_LABELS[self.wind_risk_base],
            "rain_risk": RISK_LABELS[self.rain_risk],
            "rain_risk_score": int(self.rain_risk),
            "snow_risk": RISK_LABELS[self.snow_risk],
            "snow_risk_score": int(self.snow_risk),
            "load_rule_applied": self.load_rule_applied,
        }


def classify_wind(wind_mph: float) -> RiskLevel:
    if wind_mph >= 55.0:
        return RiskLevel.NO_TRAVEL
    if wind_mph >= 45.0:
        return RiskLevel.SEVERE
    if wind_mph >= 35.0:
        return RiskLevel.HIGH
    if wind_mph >= 25.0:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_rain(rain_in_hr: float) -> RiskLevel:
    if rain_in_hr > 1.00:
        return RiskLevel.NO_TRAVEL
    if rain_in_hr >= 0.50:
        return RiskLevel.SEVERE
    if rain_in_hr >= 0.25:
        return RiskLevel.HIGH
    if rain_in_hr >= 0.10:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_snow(snow_in_hr: float) -> RiskLevel:
    if snow_in_hr > 3.0:
        return RiskLevel.NO_TRAVEL
    if snow_in_hr >= 2.0:
        return RiskLevel.SEVERE
    if snow_in_hr >= 1.0:
        return RiskLevel.HIGH
    if snow_in_hr >= 0.5:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def apply_load_rules(
    wind_mph: float, load_weight_lb: float
) -> tuple[RiskLevel, RiskLevel, str | None]:
    """Apply truck load weight rules to wind risk classification."""
    base = classify_wind(wind_mph)
    if wind_mph >= 55.0:
        return base, RiskLevel.NO_TRAVEL, "Wind ≥55 mph → No Travel (any load)"
    if 45.0 <= wind_mph < 55.0 and load_weight_lb > 30_000:
        return (
            base,
            RiskLevel.NO_TRAVEL,
            f"Wind 45–54 mph + load {int(load_weight_lb):,} lb (>30,000 lb) → No Travel",
        )
    if 35.0 <= wind_mph < 45.0 and load_weight_lb > 40_000:
        return (
            base,
            RiskLevel.SEVERE,
            f"Wind 35–44 mph + load {int(load_weight_lb):,} lb (>40,000 lb) → Severe",
        )
    return base, base, None


def evaluate_checkpoint_risk(
    wind_mph: float,
    rain_in_hr: float,
    snow_in_hr: float,
    load_weight_lb: float,
) -> CheckpointRisk:
    wind_base, wind_final, load_rule = apply_load_rules(wind_mph, load_weight_lb)
    rain_risk = classify_rain(rain_in_hr)
    snow_risk = classify_snow(snow_in_hr)
    overall = max(wind_final, rain_risk, snow_risk)
    return CheckpointRisk(
        wind_risk=wind_final,
        wind_risk_base=wind_base,
        rain_risk=rain_risk,
        snow_risk=snow_risk,
        overall_risk=overall,
        load_rule_applied=load_rule,
    )


def summarize_route_risk(
    checkpoints: list[dict[str, Any]], total_distance_miles: float
) -> dict[str, Any]:
    """Aggregate checkpoint risk scores into mileage buckets and summary stats."""
    bucket_miles: dict[str, float] = {
        "Low": 0.0,
        "Moderate": 0.0,
        "High": 0.0,
        "Severe": 0.0,
        "No Travel": 0.0,
    }

    if not checkpoints:
        return {
            "average_risk_score": 0.0,
            "max_risk_score": 0,
            "max_risk_level": "Low",
            "miles_by_risk": bucket_miles,
            "low_miles": 0.0,
            "moderate_miles": 0.0,
            "high_miles": 0.0,
            "severe_miles": 0.0,
            "no_travel_miles": 0.0,
            "load_escalations": 0,
            "is_safe_to_travel": True,
        }

    # Each checkpoint represents the segment from halfway to the previous checkpoint
    # to halfway to the next checkpoint, so mileage sums exactly to total_distance_miles.
    weighted_risk_sum = 0.0
    max_score = 0
    load_escalations = 0

    for idx, cp in enumerate(checkpoints):
        if len(checkpoints) == 1:
            segment_miles = total_distance_miles
        elif idx == 0:
            next_m = checkpoints[1]["mile"]
            segment_miles = (next_m - cp["mile"]) / 2.0
        elif idx == len(checkpoints) - 1:
            prev_m = checkpoints[idx - 1]["mile"]
            segment_miles = (total_distance_miles - prev_m) / 2.0
        else:
            prev_m = checkpoints[idx - 1]["mile"]
            next_m = checkpoints[idx + 1]["mile"]
            segment_miles = (next_m - prev_m) / 2.0

        segment_miles = max(0.0, segment_miles)
        risk_info = cp["risk"]
        score = int(risk_info["score"])
        level = risk_info["level"]

        bucket_miles[level] = bucket_miles.get(level, 0.0) + segment_miles
        weighted_risk_sum += score * segment_miles
        max_score = max(max_score, score)
        if risk_info.get("load_rule_applied"):
            load_escalations += 1

    avg_score = (
        weighted_risk_sum / total_distance_miles
        if total_distance_miles > 0
        else sum(cp["risk"]["score"] for cp in checkpoints) / len(checkpoints)
    )

    rounded_buckets = {k: round(v, 1) for k, v in bucket_miles.items()}

    return {
        "average_risk_score": round(avg_score, 3),
        "max_risk_score": max_score,
        "max_risk_level": RISK_LABELS[RiskLevel(max_score)],
        "miles_by_risk": rounded_buckets,
        "low_miles": rounded_buckets["Low"],
        "moderate_miles": rounded_buckets["Moderate"],
        "high_miles": rounded_buckets["High"],
        "severe_miles": rounded_buckets["Severe"],
        "no_travel_miles": rounded_buckets["No Travel"],
        "load_escalations": load_escalations,
        "is_safe_to_travel": rounded_buckets["No Travel"] == 0.0,
    }


def route_sort_key(route: dict[str, Any]) -> tuple[float, float, float, float, float]:
    """Ranking key implementing the assessment recommendation priority."""
    summary = route["risk_summary"]
    return (
        summary["no_travel_miles"],
        summary["severe_miles"],
        summary["high_miles"],
        summary["average_risk_score"],
        route["duration_seconds"],
    )


def rank_and_recommend_routes(routes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sort routes best-to-worst, assign Route A/B/C labels, and annotate rationale."""
    if not routes:
        return []

    ranked = sorted(routes, key=route_sort_key)

    # Assign labels in rank order first so comparison prose always references "Route B".
    for rank_idx, route in enumerate(ranked, start=1):
        route["rank"] = rank_idx
        route["label"] = f"Route {chr(64 + rank_idx)}"
        route["is_recommended"] = rank_idx == 1
        if rank_idx == 1:
            has_no_travel = route["risk_summary"]["no_travel_miles"] > 0
            route["recommendation_badge"] = (
                "Lowest Exposure · Delay Advised" if has_no_travel else "Recommended"
            )
        else:
            route["recommendation_badge"] = None

    winner = ranked[0]
    runner_up = ranked[1] if len(ranked) > 1 else None
    for rank_idx, route in enumerate(ranked, start=1):
        route["recommendation_reason"] = (
            _build_reason(winner, runner_up) if rank_idx == 1 else None
        )

    return ranked


def _build_reason(winner: dict[str, Any], runner_up: dict[str, Any] | None) -> str:
    ws = winner["risk_summary"]
    if ws["no_travel_miles"] > 0:
        return (
            f"All options contain No Travel conditions. {winner['label']} minimizes "
            f"No Travel exposure ({ws['no_travel_miles']} mi). Consider delaying departure."
        )
    if runner_up is None:
        return "Only available route option evaluated."

    rs = runner_up["risk_summary"]
    if ws["no_travel_miles"] < rs["no_travel_miles"]:
        return (
            f"Avoids {round(rs['no_travel_miles'] - ws['no_travel_miles'], 1)} mi of "
            f"No Travel conditions compared to {runner_up['label']}."
        )
    if ws["severe_miles"] < rs["severe_miles"]:
        return (
            f"Fewest Severe miles ({ws['severe_miles']} mi vs {rs['severe_miles']} mi "
            f"on {runner_up['label']})."
        )
    if ws["high_miles"] < rs["high_miles"]:
        return (
            f"Fewest High-risk miles ({ws['high_miles']} mi vs {rs['high_miles']} mi "
            f"on {runner_up['label']})."
        )
    if ws["average_risk_score"] < rs["average_risk_score"]:
        return (
            f"Lowest average weather risk score ({ws['average_risk_score']:.2f} vs "
            f"{rs['average_risk_score']:.2f} on {runner_up['label']})."
        )
    time_diff_min = max(
        0,
        round(runner_up["duration_seconds"] / 60) - round(winner["duration_seconds"] / 60),
    )
    return (
        f"Comparable weather risk with the shortest travel time "
        f"({time_diff_min} min faster than {runner_up['label']})."
    )
