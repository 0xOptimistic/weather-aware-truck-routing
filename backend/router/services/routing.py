"""OSRM routing service returning real drivable road route options."""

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


class NoDrivingRouteError(ValueError):
    """Raised when no drivable road route exists between origin and destination."""


class RoutingServiceUnavailableError(RuntimeError):
    """Raised when the upstream routing API cannot be reached or fails."""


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
    # OSRM returns HTTP 400 with code "NoRoute" / "NoSegment" for unroutable pairs (e.g. ocean).
    if resp.status_code == 400:
        try:
            body = resp.json()
        except ValueError:
            body = {}
        if body.get("code") in {"NoRoute", "NoSegment", "InvalidQuery"}:
            return []
    resp.raise_for_status()
    payload = resp.json()
    if payload.get("code") != "Ok":
        return []
    return payload.get("routes", [])


MAX_ENDPOINT_SNAP_MILES = 50.0


def _parse_osrm_route(
    raw: dict[str, Any],
    origin: tuple[float, float],
    destination: tuple[float, float],
) -> dict[str, Any] | None:
    # GeoJSON coordinates come back as [lon, lat]; convert to [lat, lon] for Leaflet.
    coords_latlon = [(float(lat), float(lon)) for lon, lat in raw["geometry"]["coordinates"]]
    if not coords_latlon:
        return None

    # Public OSRM snaps unreachable points across oceans (e.g. NYC -> Lisbon).
    start_snap = haversine_miles(origin[0], origin[1], coords_latlon[0][0], coords_latlon[0][1])
    end_snap = haversine_miles(
        destination[0], destination[1], coords_latlon[-1][0], coords_latlon[-1][1]
    )
    if start_snap > MAX_ENDPOINT_SNAP_MILES or end_snap > MAX_ENDPOINT_SNAP_MILES:
        logger.info(
            "Rejecting OSRM route due to excessive endpoint snap (start=%.1f mi, end=%.1f mi)",
            start_snap,
            end_snap,
        )
        return None

    distance_miles = float(raw["distance"]) / METERS_PER_MILE
    straight_line = haversine_miles(origin[0], origin[1], destination[0], destination[1])
    if distance_miles < straight_line * 0.85:
        logger.info(
            "Rejecting OSRM route shorter than straight-line distance (%.1f < %.1f mi)",
            distance_miles,
            straight_line,
        )
        return None

    duration_seconds = float(raw["duration"])
    midpoint = coords_latlon[len(coords_latlon) // 2]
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
    """Return up to 3 distinct real driving route options between origin and destination.

    Never fabricates synthetic routes across oceans or unroutable terrain.
    """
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
    primary_failed = False
    try:
        primary_raw = _request_osrm([origin, destination], alternatives=3)
        for raw in primary_raw:
            parsed = _parse_osrm_route(raw, origin, destination)
            if not parsed:
                continue
            if not routes or _is_distinct_route(parsed, routes):
                routes.append(parsed)
            if len(routes) >= 3:
                break
    except (requests.RequestException, ValueError, KeyError, RuntimeError) as exc:
        logger.warning("Primary OSRM request failed: %s", exc)
        primary_failed = True

    if not routes:
        if primary_failed:
            raise RoutingServiceUnavailableError(
                "The routing service is temporarily unavailable. Please try again in a moment."
            )
        raise NoDrivingRouteError(
            "No drivable road route exists between these locations."
        )

    # If OSRM returned fewer than 3 distinct routes, query 4 perpendicular detours concurrently.
    if len(routes) < 3:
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
