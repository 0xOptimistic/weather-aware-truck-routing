"""Open-Meteo weather forecasting service for checkpoints and 0-48h corridor heatmaps.

Uses Open-Meteo's free batched forecast API (no API key required) to fetch hourly
wind_speed_10m (mph), rain (in/hr), snowfall (converted from cm/hr to in/hr),
temperature_2m (F), and WMO weather_code. Deduplicates coordinates across routes
and corridor heatmap grid points into minimal batches to stay fast and avoid
burst throttling. Falls back cleanly to a clearly labeled deterministic
simulation when the upstream API is unreachable.
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any

import requests
from django.core.cache import cache

from .http import get_session, make_cache_key
from .risk import evaluate_checkpoint_risk

logger = logging.getLogger(__name__)

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
CM_TO_INCHES = 0.3937007874
BATCH_SIZE = 90

WMO_DESCRIPTIONS: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Heavy freezing drizzle",
    61: "Light rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow (see in/hr rate)",
    77: "Snow grains",
    80: "Light rain showers",
    81: "Rain showers",
    82: "Violent rain showers",
    85: "Light snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm w/ hail",
    99: "Severe thunderstorm",
}


def describe_wmo_code(code: int | float | None) -> str:
    if code is None:
        return "Clear"
    return WMO_DESCRIPTIONS.get(int(code), "Mixed conditions")


SNOW_WMO_CODES = {71, 73, 75, 77, 85, 86}
RAIN_WMO_CODES = {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82}


def describe_condition(
    wmo_code: int | float | None,
    snow_in_hr: float,
    rain_in_hr: float,
) -> str:
    """Label conditions by measured precipitation rate so wording matches risk thresholds."""
    if snow_in_hr > 3.0:
        return "Extreme snow"
    if snow_in_hr >= 2.0:
        return "Heavy snow"
    if snow_in_hr >= 1.0:
        return "Steady snow"
    if snow_in_hr >= 0.5:
        return "Moderate snow"
    if snow_in_hr > 0:
        return "Light snow"
    if rain_in_hr > 1.00:
        return "Extreme rain"
    if rain_in_hr >= 0.50:
        return "Heavy rain"
    if rain_in_hr >= 0.25:
        return "Steady rain"
    if rain_in_hr >= 0.10:
        return "Moderate rain"
    if rain_in_hr > 0:
        return "Light rain"

    code = int(wmo_code) if wmo_code is not None else 0
    if code in SNOW_WMO_CODES:
        return "Snow flurries"
    if code in RAIN_WMO_CODES:
        return "Light drizzle"
    return describe_wmo_code(code)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _fetch_open_meteo_batch(
    coords: list[tuple[float, float]], forecast_days: int = 3
) -> list[dict[str, Any]]:
    lats = ",".join(f"{lat:.4f}" for lat, _ in coords)
    lons = ",".join(f"{lon:.4f}" for _, lon in coords)
    params = {
        "latitude": lats,
        "longitude": lons,
        "hourly": "wind_speed_10m,rain,snowfall,temperature_2m,weather_code",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "temperature_unit": "fahrenheit",
        "forecast_days": forecast_days,
        "timezone": "UTC",
    }

    resp = get_session().get(OPEN_METEO_URL, params=params, timeout=(2.5, 6.0))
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
    codes = hourly.get("weather_code", [])

    # Check hourly_units explicitly because snowfall is returned in cm even when
    # precipitation_unit=inch on some Open-Meteo model blends.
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
        "weather_code": [int(v) if v is not None else 0 for v in codes],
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
    weather_code: list[int] = []

    base_hour = _ensure_utc(base_dt).replace(minute=0, second=0, microsecond=0)
    phase = (lat * 0.43 + lon * 0.29) % (2 * math.pi)

    for h in range(hours):
        dt = base_hour + timedelta(hours=h)
        times.append(dt.strftime("%Y-%m-%dT%H:00"))
        wave = math.sin(phase + h * 0.14 - lon * 0.18)
        gust = math.cos(lat * 0.55 - h * 0.09 + lon * 0.12)
        wind = max(6.0, 19.0 + 21.0 * max(0.0, wave) + 12.0 * max(0.0, gust))
        temp = 48.0 - (lat - 35.0) * 1.15 - 6.0 * math.sin((h / 24.0) * 2 * math.pi)
        precip = max(0.0, (wave + gust - 0.55) * 0.45)

        if temp <= 33.0:
            rain = 0.0
            snow = precip * 3.1
            code = 75 if snow >= 2.0 else 73 if snow >= 1.0 else 71 if snow >= 0.2 else 2
        else:
            rain = precip
            snow = 0.0
            code = 65 if rain >= 0.5 else 63 if rain >= 0.25 else 61 if rain >= 0.05 else 1

        wind_mph.append(round(wind, 1))
        rain_in_hr.append(round(rain, 3))
        snow_in_hr.append(round(snow, 3))
        temp_f.append(round(temp, 1))
        weather_code.append(code)

    return {
        "times": times,
        "wind_mph": wind_mph,
        "rain_in_hr": rain_in_hr,
        "snow_in_hr": snow_in_hr,
        "temp_f": temp_f,
        "weather_code": weather_code,
    }


def fetch_hourly_series_for_points(
    points: list[tuple[float, float]],
    base_dt: datetime,
    forecast_days: int = 3,
) -> tuple[list[dict[str, Any]], str]:
    """Fetch hourly forecast arrays for a list of (lat, lon) coordinates.

    Deduplicates coordinates rounded to 0.01 deg before calling Open-Meteo and
    maps results back to the original input ordering.
    """
    if not points:
        return [], "open-meteo"

    unique_points: list[tuple[float, float]] = []
    coord_to_idx: dict[tuple[float, float], int] = {}
    point_indices: list[int] = []
    for lat, lon in points:
        key = (round(lat, 2), round(lon, 2))
        idx = coord_to_idx.get(key)
        if idx is None:
            idx = len(unique_points)
            coord_to_idx[key] = idx
            unique_points.append(key)
        point_indices.append(idx)

    hour_bucket = datetime.now(UTC).strftime("%Y%m%d%H")
    coords_sig = "|".join(f"{lat},{lon}" for lat, lon in unique_points)
    cache_key = make_cache_key("om", f"{hour_bucket}:{forecast_days}:{coords_sig}")
    cached = cache.get(cache_key)
    if cached is not None:
        unique_results, source = cached
        return [unique_results[i] for i in point_indices], source

    chunks = [
        unique_points[start : start + BATCH_SIZE]
        for start in range(0, len(unique_points), BATCH_SIZE)
    ]
    unique_results: list[dict[str, Any]] = []
    source = "open-meteo"

    try:
        if len(chunks) == 1:
            batch_responses = [_fetch_open_meteo_batch(chunks[0], forecast_days=forecast_days)]
        else:
            with ThreadPoolExecutor(max_workers=2) as executor:
                futures = [
                    executor.submit(_fetch_open_meteo_batch, chunk, forecast_days)
                    for chunk in chunks
                ]
                batch_responses = [fut.result() for fut in futures]

        for chunk, raw_list in zip(chunks, batch_responses, strict=True):
            if len(raw_list) != len(chunk):
                raise RuntimeError("Open-Meteo batch size mismatch")
            for item in raw_list:
                unique_results.append(_extract_hourly_arrays(item))
    except (requests.RequestException, ValueError, KeyError, RuntimeError) as exc:
        logger.warning("Open-Meteo API failed (%s); using deterministic simulation", exc)
        source = "simulated"
        unique_results = [
            _simulated_hourly_series(lat, lon, base_dt, hours=forecast_days * 24)
            for lat, lon in unique_points
        ]

    cache.set(cache_key, (unique_results, source), timeout=600 if source == "open-meteo" else 120)
    return [unique_results[i] for i in point_indices], source


def _pick_hour_index(times: list[str], target_dt: datetime) -> int:
    if not times:
        return 0
    target_utc = _ensure_utc(target_dt)
    target_str = target_utc.strftime("%Y-%m-%dT%H:00")
    try:
        return times.index(target_str)
    except ValueError:
        pass

    best_idx = 0
    best_diff = float("inf")
    for idx, ts in enumerate(times):
        try:
            dt = datetime.fromisoformat(ts).replace(tzinfo=UTC)
            diff = abs((dt - target_utc).total_seconds())
            if diff < best_diff:
                best_diff = diff
                best_idx = idx
        except ValueError:
            continue
    return best_idx


def _apply_series_to_checkpoints(
    checkpoints: list[dict[str, Any]],
    series_list: list[dict[str, Any]],
    load_weight_lb: float,
) -> list[dict[str, Any]]:
    for cp, series in zip(checkpoints, series_list, strict=True):
        eta_dt = datetime.fromisoformat(cp["eta"])
        idx = _pick_hour_index(series["times"], eta_dt)
        wind = round(series["wind_mph"][idx], 1) if series["wind_mph"] else 0.0
        rain = round(series["rain_in_hr"][idx], 3) if series["rain_in_hr"] else 0.0
        snow = round(series["snow_in_hr"][idx], 3) if series["snow_in_hr"] else 0.0
        temp = round(series["temp_f"][idx], 1) if series["temp_f"] else 50.0
        wmo = series["weather_code"][idx] if series.get("weather_code") else 0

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
            "weather_code": wmo,
            "condition": describe_condition(wmo, snow, rain),
            "forecast_time": series["times"][idx] if series["times"] else cp["eta"],
        }
        cp["risk"] = risk.to_dict()

    return checkpoints


def _assemble_heatmap(
    corridor_grid: dict[str, Any],
    series_list: list[dict[str, Any]],
    departure_dt: datetime,
    load_weight_lb: float,
    source: str,
    hours: int = 49,
) -> dict[str, Any]:
    grid_points: list[dict[str, float]] = corridor_grid.get("points", [])
    rows = int(corridor_grid.get("rows", 0))
    cols = int(corridor_grid.get("cols", 0))
    bounds = corridor_grid.get(
        "bounds", {"min_lat": 0.0, "max_lat": 0.0, "min_lon": 0.0, "max_lon": 0.0}
    )

    if not grid_points:
        return {
            "rows": 0,
            "cols": 0,
            "bounds": bounds,
            "times": [],
            "points": [],
            "frames": [],
            "source": source,
        }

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
        "rows": rows,
        "cols": cols,
        "bounds": bounds,
        "times": hour_timestamps,
        "points": grid_points,
        "frames": hourly_frames,
        "source": source,
    }


def fetch_weather_for_routes_and_heatmap(
    route_checkpoints: list[list[dict[str, Any]]],
    corridor_grid: dict[str, Any],
    departure_dt: datetime,
    load_weight_lb: float,
    hours: int = 49,
) -> tuple[list[list[dict[str, Any]]], dict[str, Any], str]:
    """Fetch weather for all 3 routes and the 0-48h heatmap in one deduplicated pass."""
    all_points: list[tuple[float, float]] = []
    route_slices: list[tuple[int, int]] = []
    max_eta_hours = 0.0

    for cps in route_checkpoints:
        start = len(all_points)
        for cp in cps:
            all_points.append((cp["lat"], cp["lon"]))
            max_eta_hours = max(max_eta_hours, float(cp["eta_hours_from_start"]))
        route_slices.append((start, len(all_points)))

    grid_points: list[dict[str, float]] = corridor_grid.get("points", [])
    grid_start = len(all_points)
    for p in grid_points:
        all_points.append((p["lat"], p["lon"]))
    grid_end = len(all_points)

    dep_utc = _ensure_utc(departure_dt)
    now_utc = datetime.now(UTC)
    lead_hours = max(0.0, (dep_utc - now_utc).total_seconds() / 3600.0)
    horizon_hours = max(48.0, lead_hours + max(float(hours - 1), max_eta_hours) + 6.0)
    forecast_days = max(4, min(16, math.ceil(horizon_hours / 24.0)))
    all_series, source = fetch_hourly_series_for_points(
        all_points, base_dt=departure_dt, forecast_days=forecast_days
    )

    enriched_routes: list[list[dict[str, Any]]] = []
    for cps, (start, end) in zip(route_checkpoints, route_slices, strict=True):
        enriched_routes.append(
            _apply_series_to_checkpoints(cps, all_series[start:end], load_weight_lb)
        )

    heatmap = _assemble_heatmap(
        corridor_grid=corridor_grid,
        series_list=all_series[grid_start:grid_end],
        departure_dt=departure_dt,
        load_weight_lb=load_weight_lb,
        source=source,
        hours=hours,
    )
    return enriched_routes, heatmap, source


def enrich_checkpoints_with_weather(
    checkpoints: list[dict[str, Any]],
    load_weight_lb: float,
    departure_dt: datetime,
) -> tuple[list[dict[str, Any]], str]:
    """Populate weather metrics, condition label, and risk evaluation at each checkpoint's ETA."""
    if not checkpoints:
        return checkpoints, "open-meteo"
    coords = [(cp["lat"], cp["lon"]) for cp in checkpoints]
    max_hours = max(cp["eta_hours_from_start"] for cp in checkpoints)
    dep_utc = _ensure_utc(departure_dt)
    now_utc = datetime.now(UTC)
    lead_hours = max(0.0, (dep_utc - now_utc).total_seconds() / 3600.0)
    horizon_hours = max(48.0, lead_hours + max_hours + 6.0)
    forecast_days = max(3, min(16, math.ceil(horizon_hours / 24.0)))
    series_list, source = fetch_hourly_series_for_points(
        coords, base_dt=departure_dt, forecast_days=forecast_days
    )
    return _apply_series_to_checkpoints(checkpoints, series_list, load_weight_lb), source


def build_heatmap_timeline(
    corridor_grid: dict[str, Any],
    departure_dt: datetime,
    load_weight_lb: float,
    hours: int = 49,
) -> dict[str, Any]:
    """Fetch 0..48h hourly weather for the structured corridor grid."""
    grid_points: list[dict[str, float]] = corridor_grid.get("points", [])
    coords = [(p["lat"], p["lon"]) for p in grid_points]
    dep_utc = _ensure_utc(departure_dt)
    now_utc = datetime.now(UTC)
    lead_hours = max(0.0, (dep_utc - now_utc).total_seconds() / 3600.0)
    horizon_hours = max(48.0, lead_hours + float(hours - 1) + 6.0)
    forecast_days = max(4, min(16, math.ceil(horizon_hours / 24.0)))
    series_list, source = fetch_hourly_series_for_points(
        coords, base_dt=departure_dt, forecast_days=forecast_days
    )
    return _assemble_heatmap(
        corridor_grid=corridor_grid,
        series_list=series_list,
        departure_dt=departure_dt,
        load_weight_lb=load_weight_lb,
        source=source,
        hours=hours,
    )
