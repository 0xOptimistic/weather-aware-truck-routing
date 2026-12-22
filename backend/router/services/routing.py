"""OSRM routing service that reliably generates 3 distinct driving route options."""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import requests
from django.core.cache import cache

from .geometry import describe_corridor_direction, haversine_miles, perpendicular_waypoint
from .http import get_session, make_cache_key

logger = logging.getLogger(__name__)

OSRM_BASE_URL = "https://router.project-osrm.org/route/v1/driving"
METERS_PER_MILE = 1609.344
ROUTE_CACHE_SECONDS = 1800


def _request_osrm(
    waypoints_latlon: list[tuple[float, float]],
    alternatives: int = 3,
    timeout: tuple[float, float] = (2.5, 4.5),
) -> list[dict[str, Any]]:
    coord_str = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in waypoints_latlon)
    url = f"{OSRM_BASE_URL}/{coord_str}"
    resp = get_session().get(
        url,
        params={
            "alternatives": alternatives,
            "overview": "full",
            "geometries": "geojson",
            "steps": "false",
        },
        timeout=timeout,
    )
    resp.raise_for_status()
    payload = resp.json()
    if payload.get("code") != "Ok":
        return []
    return payload.get("routes", [])


def _parse_osrm_route(
    raw: dict[str, Any],
    origin: tuple[float, float],
    destination: tuple[float, float],
) -> dict[str, Any]:
    # GeoJSON coordinates come back as [lon, lat]; convert to [lat, lon] for Leaflet.
    coords_latlon = [(float(lat), float(lon)) for lon, lat in raw["geometry"]["coordinates"]]
    distance_miles = float(raw["distance"]) / METERS_PER_MILE
    duration_seconds = float(raw["duration"])
    midpoint = coords_latlon[len(coords_latlon) // 2] if coords_latlon else origin
    return {
        "coordinates": coords_latlon,
        "distance_miles": round(distance_miles, 1),
        "duration_seconds": round(duration_seconds),
        "summary": describe_corridor_direction(origin, destination, midpoint),
        "source": "osrm",
    }


def _is_distinct_route(candidate: dict[str, Any], existing: list[dict[str, Any]]) -> bool:
    """Reject near-duplicate routes whose midpoints and lengths are almost identical."""
    cand_coords = candidate["coordinates"]
    if not cand_coords:
        return False
    cand_mid = cand_coords[len(cand_coords) // 2]
    cand_dist = candidate["distance_miles"]

    for ex in existing:
        ex_coords = ex["coordinates"]
        ex_mid = ex_coords[len(ex_coords) // 2]
        mid_sep_mi = haversine_miles(cand_mid[0], cand_mid[1], ex_mid[0], ex_mid[1])
        dist_diff_pct = abs(cand_dist - ex["distance_miles"]) / max(ex["distance_miles"], 1.0)
        if mid_sep_mi < 8.0 and dist_diff_pct < 0.03:
            return False
    return True


def _build_synthetic_route(
    origin: tuple[float, float],
    destination: tuple[float, float],
    offset_fraction: float,
) -> dict[str, Any]:
    """Generate a smooth curved fallback corridor if OSRM is unreachable."""
    lat1, lon1 = origin
    lat2, lon2 = destination
    mid_lat, mid_lon = perpendicular_waypoint(lat1, lon1, lat2, lon2, offset_fraction)

    steps = 60
    coords: list[tuple[float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        lat = (1 - t) ** 2 * lat1 + 2 * (1 - t) * t * mid_lat + t**2 * lat2
        lon = (1 - t) ** 2 * lon1 + 2 * (1 - t) * t * mid_lon + t**2 * lon2
        coords.append((round(lat, 5), round(lon, 5)))

    raw_dist = sum(
        haversine_miles(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        for i in range(1, len(coords))
    )
    # Approximate road curvature multiplier and freight truck average speed (58 mph).
    road_dist = raw_dist * 1.12
    duration_sec = (road_dist / 58.0) * 3600.0
    midpoint = coords[len(coords) // 2]
    direction = describe_corridor_direction(origin, destination, midpoint)
    return {
        "coordinates": coords,
        "distance_miles": round(road_dist, 1),
        "duration_seconds": round(duration_sec),
        "summary": f"{direction} (estimated)",
        "source": "simulated",
    }


def _fetch_waypoint_route(
    origin: tuple[float, float],
    destination: tuple[float, float],
    offset: float,
) -> dict[str, Any] | None:
    wp = perpendicular_waypoint(origin[0], origin[1], destination[0], destination[1], offset)
    try:
        alt_raw = _request_osrm([origin, wp, destination], alternatives=1, timeout=(2.0, 4.0))
        if alt_raw:
            return _parse_osrm_route(alt_raw[0], origin, destination)
    except (requests.RequestException, ValueError, KeyError, RuntimeError) as exc:
        logger.warning("Waypoint OSRM request (offset %.2f) failed: %s", offset, exc)
    return None


def fetch_three_routes(
    origin: tuple[float, float],
    destination: tuple[float, float],
) -> list[dict[str, Any]]:
    """Return 3 distinct route options between origin and destination (lat, lon)."""
    cache_key = make_cache_key(
        "osrm",
        f"{round(origin[0], 3)},{round(origin[1], 3)}"
        f"->{round(destination[0], 3)},{round(destination[1], 3)}",
    )
    cached = cache.get(cache_key)
    if cached is not None:
        return [
            {**route, "coordinates": [list(pt) for pt in route["coordinates"]]}
            for route in cached
        ]

    routes: list[dict[str, Any]] = []
    try:
        primary_raw = _request_osrm([origin, destination], alternatives=3)
        for idx, raw in enumerate(primary_raw):
            parsed = _parse_osrm_route(raw, origin, destination)
            if idx == 0 or _is_distinct_route(parsed, routes):
                routes.append(parsed)
            if len(routes) >= 3:
                break
    except (requests.RequestException, ValueError, KeyError, RuntimeError) as exc:
        logger.warning("Primary OSRM request failed: %s", exc)

    # If OSRM returned fewer than 3 distinct routes, query 4 perpendicular detours concurrently.
    if routes and len(routes) < 3:
        offsets = [0.16, -0.16, 0.28, -0.28]
        with ThreadPoolExecutor(max_workers=4) as executor:
            futures = [
                executor.submit(_fetch_waypoint_route, origin, destination, offset)
                for offset in offsets
            ]
            for fut in futures:
                parsed = fut.result()
                if parsed and _is_distinct_route(parsed, routes):
                    routes.append(parsed)
                if len(routes) >= 3:
                    break

    # Complete fallback if upstream OSRM is unavailable or still short of 3 options.
    for offset in (0.0, 0.18, -0.18):
        if len(routes) >= 3:
            break
        candidate = _build_synthetic_route(origin, destination, offset)
        if not routes or _is_distinct_route(candidate, routes):
            routes.append(candidate)

    final_routes = routes[:3]
    for idx, route in enumerate(final_routes):
        route["id"] = f"route-{idx + 1}"
        coords = route["coordinates"]
        if len(coords) > 450:
            step = math.ceil(len(coords) / 450)
            downsampled = coords[::step]
            if downsampled[-1] != coords[-1]:
                downsampled.append(coords[-1])
            route["coordinates"] = downsampled
        route["coordinates"] = [[round(lat, 5), round(lon, 5)] for lat, lon in route["coordinates"]]

    if all(r.get("source") == "osrm" for r in final_routes):
        cache.set(cache_key, final_routes, timeout=ROUTE_CACHE_SECONDS)

    return final_routes
