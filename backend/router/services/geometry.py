"""Geodesic math helpers, checkpoint sampling, and corridor grid generation."""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any

EARTH_RADIUS_MILES = 3958.7613
MILES_PER_DEGREE_LAT = 69.0


def haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in statute miles between two WGS84 coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(a)))


def sample_route_checkpoints(
    coordinates_latlon: list[tuple[float, float]],
    total_distance_miles: float,
    total_duration_seconds: float,
    departure_dt: datetime,
    interval_miles: int,
    max_checkpoints: int = 150,
) -> tuple[list[dict[str, Any]], int]:
    """Sample points along a polyline every `interval_miles` with interpolated ETAs.

    Always includes mile 0 (origin) and the final destination point. If a very long
    route with a small interval exceeds `max_checkpoints`, scales the effective step
    size smoothly to protect upstream weather API latency and returns the step used.
    """
    if not coordinates_latlon:
        return [], int(interval_miles)

    if len(coordinates_latlon) == 1:
        lat, lon = coordinates_latlon[0]
        return (
            [
                {
                    "index": 0,
                    "mile": 0.0,
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "eta": departure_dt.isoformat(),
                    "eta_hours_from_start": 0.0,
                }
            ],
            int(interval_miles),
        )

    cum_miles = [0.0]
    for i in range(1, len(coordinates_latlon)):
        p_lat, p_lon = coordinates_latlon[i - 1]
        c_lat, c_lon = coordinates_latlon[i]
        cum_miles.append(cum_miles[-1] + haversine_miles(p_lat, p_lon, c_lat, c_lon))

    poly_total = cum_miles[-1]
    if poly_total <= 0:
        poly_total = max(total_distance_miles, 0.1)

    distance_scale = total_distance_miles / poly_total if poly_total > 0 else 1.0
    effective_interval = float(interval_miles)
    if total_distance_miles / effective_interval > max_checkpoints:
        effective_interval = math.ceil(total_distance_miles / max_checkpoints / 5.0) * 5.0

    targets: list[float] = [0.0]
    next_m = effective_interval
    while next_m < total_distance_miles - (effective_interval * 0.15):
        targets.append(next_m)
        next_m += effective_interval
    targets.append(total_distance_miles)

    checkpoints: list[dict[str, Any]] = []
    seg_idx = 0
    for cp_idx, mile in enumerate(targets):
        poly_target = mile / distance_scale if distance_scale > 0 else mile
        while seg_idx < len(cum_miles) - 2 and cum_miles[seg_idx + 1] < poly_target:
            seg_idx += 1

        seg_start = cum_miles[seg_idx]
        seg_end = cum_miles[seg_idx + 1]
        seg_len = seg_end - seg_start
        t = (poly_target - seg_start) / seg_len if seg_len > 1e-9 else 0.0
        t = max(0.0, min(1.0, t))

        lat1, lon1 = coordinates_latlon[seg_idx]
        lat2, lon2 = coordinates_latlon[seg_idx + 1]
        lat = lat1 + (lat2 - lat1) * t
        lon = lon1 + (lon2 - lon1) * t

        progress = mile / total_distance_miles if total_distance_miles > 0 else 0.0
        elapsed_sec = total_duration_seconds * progress
        eta = departure_dt + timedelta(seconds=elapsed_sec)

        checkpoints.append(
            {
                "index": cp_idx,
                "mile": round(mile, 1),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "eta": eta.isoformat(),
                "eta_hours_from_start": round(elapsed_sec / 3600.0, 2),
            }
        )

    return checkpoints, int(effective_interval)


def build_corridor_grid(
    all_routes_coords: list[list[tuple[float, float]]],
    rows: int = 6,
    cols: int = 8,
) -> dict[str, Any]:
    """Build a structured padded lat/lon grid spanning all candidate routes.

    Points are ordered row-major: row 0 = min_lat (South) .. rows-1 = max_lat (North),
    col 0 = min_lon (West) .. cols-1 = max_lon (East).
    """
    lats: list[float] = []
    lons: list[float] = []
    for route_coords in all_routes_coords:
        step = max(1, len(route_coords) // 200)
        for lat, lon in route_coords[::step]:
            lats.append(lat)
            lons.append(lon)

    if not lats or not lons:
        return {
            "rows": 0,
            "cols": 0,
            "bounds": {"min_lat": 0.0, "max_lat": 0.0, "min_lon": 0.0, "max_lon": 0.0},
            "points": [],
        }

    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)

    mid_lat = (min_lat + max_lat) / 2.0
    cos_mid = max(0.25, math.cos(math.radians(mid_lat)))
    lat_span = max(max_lat - min_lat, 1.2)
    lon_span = max(max_lon - min_lon, 1.5)
    major_span = max(lat_span, lon_span * cos_mid)
    pad_deg = max(1.1, min(3.2, major_span * 0.14))
    lat_pad = max(pad_deg, lat_span * 0.28)
    lon_pad = max(pad_deg / cos_mid, lon_span * 0.16)

    min_lat -= lat_pad
    max_lat += lat_pad
    min_lon -= lon_pad
    max_lon += lon_pad

    points: list[dict[str, float]] = []
    for r in range(rows):
        lat = min_lat + (max_lat - min_lat) * (r / max(1, rows - 1))
        for c in range(cols):
            lon = min_lon + (max_lon - min_lon) * (c / max(1, cols - 1))
            points.append({"lat": round(lat, 4), "lon": round(lon, 4)})

    return {
        "rows": rows,
        "cols": cols,
        "bounds": {
            "min_lat": round(min_lat, 4),
            "max_lat": round(max_lat, 4),
            "min_lon": round(min_lon, 4),
            "max_lon": round(max_lon, 4),
        },
        "points": points,
    }


def perpendicular_waypoint(
    lat1: float, lon1: float, lat2: float, lon2: float, offset_fraction: float
) -> tuple[float, float]:
    """Compute a waypoint offset perpendicular to the midpoint between origin and destination."""
    mid_lat = (lat1 + lat2) / 2.0
    mid_lon = (lon1 + lon2) / 2.0

    cos_lat = max(0.25, math.cos(math.radians(mid_lat)))
    dx = (lon2 - lon1) * cos_lat
    dy = lat2 - lat1
    length = math.hypot(dx, dy)
    if length < 1e-6:
        return (mid_lat + 0.1, mid_lon)

    perp_x = -dy / length
    perp_y = dx / length

    offset_dist = length * offset_fraction
    wp_lat = mid_lat + perp_y * offset_dist
    wp_lon = mid_lon + (perp_x * offset_dist) / cos_lat
    return (wp_lat, wp_lon)


def describe_corridor_direction(
    origin: tuple[float, float],
    destination: tuple[float, float],
    midpoint: tuple[float, float],
) -> str:
    """Classify a route's corridor orientation relative to the origin-destination chord."""
    lat1, lon1 = origin
    lat2, lon2 = destination
    mid_lat, mid_lon = midpoint

    chord_mid_lat = (lat1 + lat2) / 2.0
    chord_mid_lon = (lon1 + lon2) / 2.0
    cos_lat = max(0.25, math.cos(math.radians(chord_mid_lat)))

    dx = (lon2 - lon1) * cos_lat
    dy = lat2 - lat1
    chord_len = math.hypot(dx, dy)
    if chord_len < 1e-6:
        return "Direct Corridor"

    # Perpendicular distance from midpoint to origin->destination chord in approximate miles.
    px = (mid_lon - lon1) * cos_lat
    py = mid_lat - lat1
    cross_deg = abs(dx * py - dy * px) / chord_len
    perp_miles = cross_deg * MILES_PER_DEGREE_LAT
    if perp_miles < 22.0:
        return "Direct Corridor"

    if abs(dx) >= abs(dy):
        return "Northern Corridor" if mid_lat > chord_mid_lat else "Southern Corridor"
    return "Eastern Corridor" if mid_lon > chord_mid_lon else "Western Corridor"
