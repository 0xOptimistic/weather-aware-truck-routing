"""Geodesic math helpers, checkpoint sampling, and corridor grid generation."""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any

EARTH_RADIUS_MILES = 3958.7613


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
    max_checkpoints: int = 120,
) -> list[dict[str, Any]]:
    """Sample points along a polyline every `interval_miles` with interpolated ETAs.

    Always includes mile 0 (origin) and the final destination point. If a very long
    route with a small interval exceeds `max_checkpoints`, scales the effective step
    size smoothly to protect upstream weather API latency while noting the step used.
    """
    if not coordinates_latlon:
        return []

    if len(coordinates_latlon) == 1:
        lat, lon = coordinates_latlon[0]
        return [
            {
                "index": 0,
                "mile": 0.0,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "eta": departure_dt.isoformat(),
                "eta_hours_from_start": 0.0,
            }
        ]

    # Build cumulative distance array along polyline vertices.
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

    # Generate target mile markers: 0, interval, 2*interval, ..., total_distance_miles.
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

    return checkpoints


def build_corridor_grid(
    all_routes_coords: list[list[tuple[float, float]]],
    rows: int = 5,
    cols: int = 7,
) -> list[dict[str, float]]:
    """Build a padded lat/lon grid spanning all candidate routes for the 0-48h heatmap."""
    lats: list[float] = []
    lons: list[float] = []
    for route_coords in all_routes_coords:
        # Subsample vertices to compute bounding box quickly.
        step = max(1, len(route_coords) // 200)
        for lat, lon in route_coords[::step]:
            lats.append(lat)
            lons.append(lon)

    if not lats or not lons:
        return []

    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)

    lat_span = max(max_lat - min_lat, 1.2)
    lon_span = max(max_lon - min_lon, 1.5)
    lat_pad = max(0.45, lat_span * 0.18)
    lon_pad = max(0.55, lon_span * 0.18)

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
    return points


def perpendicular_waypoint(
    lat1: float, lon1: float, lat2: float, lon2: float, offset_fraction: float
) -> tuple[float, float]:
    """Compute a waypoint offset perpendicular to the midpoint between origin and destination."""
    mid_lat = (lat1 + lat2) / 2.0
    mid_lon = (lon1 + lon2) / 2.0

    # Convert delta to roughly isotropic degrees using cos(mid_lat).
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
