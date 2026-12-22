"""Open-Meteo weather forecasting service for checkpoints and 0-48h corridor heatmaps.

Uses Open-Meteo's free batched forecast API (no API key required) to fetch hourly
wind_speed_10m (mph), rain (in/hr), and snowfall (converted from cm/hr to in/hr).
Falls back cleanly to a clearly labeled deterministic weather simulation when the
upstream API is unreachable so development and demos stay smooth.
"""

from __future__ import annotations

import logging
import math
from datetime import datetime, timedelta, timezone
from typing import Any

import requests
from django.core.cache import cache

from .risk import evaluate_checkpoint_risk

logger = logging.getLogger(__name__)

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
CM_TO_INCHES = 0.3937007874
BATCH_SIZE = 40


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _fetch_open_meteo_batch(
    coords: list[tuple[float, float]], forecast_days: int = 3
) -> list[dict[str, Any]]:
    lats = ",".join(f"{lat:.4f}" for lat, _ in coords)
    lons = ",".join(f"{lon:.4f}" for _, lon in coords)
    resp = requests.get(
        OPEN_METEO_URL,
        params={
            "latitude": lats,
            "longitude": lons,
            "hourly": "wind_speed_10m,rain,snowfall,temperature_2m,weather_code",
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "temperature_unit": "fahrenheit",
            "forecast_days": forecast_days,
            "timezone": "UTC",
        },
        timeout=12,
    )
    resp.raise_for_status()
    data = resp.json()
    if isinstance(data, dict):
        return [data]
    return data


def _extract_hourly_arrays(location_payload: dict[str, Any]) -> dict[str, Any]:
    hourly = location_payload.get("hourly", {})
    times = hourly.get("time", [])
    wind = hourly.get("wind_speed_10m", [])
    rain = hourly.get("rain", [])
    snow_raw = hourly.get("snowfall", [])
    temp = hourly.get("temperature_2m", [])

    # Open-Meteo documents snowfall as cm even with precipitation_unit=inch in some versions;
    # check hourly_units explicitly so conversions are always exact.
    snow_unit = location_payload.get("hourly_units", {}).get("snowfall", "cm")
    snow_factor = 1.0 if "inch" in snow_unit.lower() else CM_TO_INCHES

    return {
        "times": times,
        "wind_mph": [float(v) if v is not None else 0.0 for v in wind],
        "rain_in_hr": [float(v) if v is not None else 0.0 for v in rain],
        "snow_in_hr": [
            round((float(v) if v is not None else 0.0) * snow_factor, 3) for v in snow_raw
        ],
        "temp_f": [float(v) if v is not None else 50.0 for v in temp],
    }


def _simulated_hourly_series(
    lat: float, lon: float, base_dt: datetime, hours: int = 72
) -> dict[str, Any]:
    """Deterministic storm-band simulator used only if Open-Meteo is unreachable."""
    times: list[str] = []
    wind_mph: list[float] = []
    rain_in_hr: list[float] = []
    snow_in_hr: list[float] = []
    temp_f: list[float] = []

    base_hour = _ensure_utc(base_dt).replace(minute=0, second=0, microsecond=0)
    phase = (lat * 0.43 + lon * 0.29) % (2 * math.pi)

    for h in range(hours):
        dt = base_hour + timedelta(hours=h)
        times.append(dt.strftime("%Y-%m-%dT%H:00"))
        # Moving weather wave across longitude over time.
        wave = math.sin(phase + h * 0.14 - lon * 0.18)
        gust = math.cos(lat * 0.55 - h * 0.09 + lon * 0.12)
        wind = max(6.0, 19.0 + 21.0 * max(0.0, wave) + 12.0 * max(0.0, gust))
        temp = 48.0 - (lat - 35.0) * 1.15 - 6.0 * math.sin((h / 24.0) * 2 * math.pi)
        precip = max(0.0, (wave + gust - 0.55) * 0.45)

        if temp <= 33.0:
            rain = 0.0
            snow = precip * 3.1
        else:
            rain = precip
            snow = 0.0

        wind_mph.append(round(wind, 1))
        rain_in_hr.append(round(rain, 3))
        snow_in_hr.append(round(snow, 3))
        temp_f.append(round(temp, 1))

    return {
        "times": times,
        "wind_mph": wind_mph,
        "rain_in_hr": rain_in_hr,
        "snow_in_hr": snow_in_hr,
        "temp_f": temp_f,
    }


def fetch_hourly_series_for_points(
    points: list[tuple[float, float]],
    base_dt: datetime,
    forecast_days: int = 3,
) -> tuple[list[dict[str, Any]], str]:
    """Fetch hourly forecast arrays for a list of (lat, lon) coordinates."""
    if not points:
        return [], "open-meteo"

    cache_key = (
        f"om:{forecast_days}:"
        + "|".join(f"{round(lat, 2)},{round(lon, 2)}" for lat, lon in points[:12])
        + f":{len(points)}"
    )
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    results: list[dict[str, Any]] = []
    source = "open-meteo"

    try:
        for start in range(0, len(points), BATCH_SIZE):
            chunk = points[start : start + BATCH_SIZE]
            raw_list = _fetch_open_meteo_batch(chunk, forecast_days=forecast_days)
            if len(raw_list) != len(chunk):
                raise RuntimeError("Open-Meteo batch size mismatch")
            for item in raw_list:
                results.append(_extract_hourly_arrays(item))
    except Exception as exc:
        logger.warning("Open-Meteo API failed (%s); using deterministic simulation", exc)
        source = "simulated"
        results = [
            _simulated_hourly_series(lat, lon, base_dt, hours=forecast_days * 24)
            for lat, lon in points
        ]

    payload = (results, source)
    cache.set(cache_key, payload, timeout=600)
    return payload


def _pick_hour_index(times: list[str], target_dt: datetime) -> int:
    if not times:
        return 0
    target_utc = _ensure_utc(target_dt)
    target_str = target_utc.strftime("%Y-%m-%dT%H:00")
    try:
        return times.index(target_str)
    except ValueError:
        pass

    # Nearest timestamp fallback if target ETA is outside exact forecast window.
    best_idx = 0
    best_diff = float("inf")
    for idx, ts in enumerate(times):
        try:
            dt = datetime.fromisoformat(ts).replace(tzinfo=timezone.utc)
            diff = abs((dt - target_utc).total_seconds())
            if diff < best_diff:
                best_diff = diff
                best_idx = idx
        except ValueError:
            continue
    return best_idx


def enrich_checkpoints_with_weather(
    checkpoints: list[dict[str, Any]],
    load_weight_lb: float,
    departure_dt: datetime,
) -> tuple[list[dict[str, Any]], str]:
    """Populate weather metrics and risk evaluations at each checkpoint's ETA."""
    if not checkpoints:
        return checkpoints, "open-meteo"

    coords = [(cp["lat"], cp["lon"]) for cp in checkpoints]
    # Ensure forecast covers trips longer than 48 hours as well.
    max_hours = max(cp["eta_hours_from_start"] for cp in checkpoints)
    forecast_days = max(3, min(10, math.ceil((max_hours + 12) / 24.0)))

    series_list, source = fetch_hourly_series_for_points(
        coords, base_dt=departure_dt, forecast_days=forecast_days
    )

    for cp, series in zip(checkpoints, series_list):
        eta_dt = datetime.fromisoformat(cp["eta"])
        idx = _pick_hour_index(series["times"], eta_dt)
        wind = round(series["wind_mph"][idx], 1) if series["wind_mph"] else 0.0
        rain = round(series["rain_in_hr"][idx], 3) if series["rain_in_hr"] else 0.0
        snow = round(series["snow_in_hr"][idx], 3) if series["snow_in_hr"] else 0.0
        temp = round(series["temp_f"][idx], 1) if series["temp_f"] else 50.0

        risk = evaluate_checkpoint_risk(
            wind_mph=wind,
            rain_in_hr=rain,
            snow_in_hr=snow,
            load_weight_lb=load_weight_lb,
        )

        cp["weather"] = {
            "wind_mph": wind,
            "rain_in_hr": rain,
            "snow_in_hr": snow,
            "temp_f": temp,
            "forecast_time": series["times"][idx] if series["times"] else cp["eta"],
        }
        cp["risk"] = risk.to_dict()

    return checkpoints, source


def build_heatmap_timeline(
    grid_points: list[dict[str, float]],
    departure_dt: datetime,
    load_weight_lb: float,
    hours: int = 49,
) -> dict[str, Any]:
    """Fetch 0..48h hourly weather for corridor grid points for smooth heatmap scrubbing."""
    if not grid_points:
        return {"times": [], "points": [], "hours": [], "source": "open-meteo"}

    coords = [(p["lat"], p["lon"]) for p in grid_points]
    series_list, source = fetch_hourly_series_for_points(
        coords, base_dt=departure_dt, forecast_days=4
    )

    dep_utc = _ensure_utc(departure_dt).replace(minute=0, second=0, microsecond=0)
    hour_timestamps: list[str] = []
    hourly_frames: list[list[list[float]]] = []

    for h in range(hours):
        target_dt = dep_utc + timedelta(hours=h)
        hour_timestamps.append(target_dt.isoformat())
        # Compact tuple per grid point: [wind_mph, rain_in_hr, snow_in_hr, risk_score]
        frame: list[list[float]] = []
        for series in series_list:
            idx = _pick_hour_index(series["times"], target_dt)
            wind = round(series["wind_mph"][idx], 1) if series["wind_mph"] else 0.0
            rain = round(series["rain_in_hr"][idx], 3) if series["rain_in_hr"] else 0.0
            snow = round(series["snow_in_hr"][idx], 3) if series["snow_in_hr"] else 0.0
            risk = evaluate_checkpoint_risk(wind, rain, snow, load_weight_lb)
            frame.append([wind, rain, snow, float(risk.overall_risk)])
        hourly_frames.append(frame)

    return {
        "times": hour_timestamps,
        "points": grid_points,
        "frames": hourly_frames,
        "source": source,
    }
