"""OSRM routing service that reliably generates 3 distinct driving route options."""

from __future__ import annotations

import logging
import math
from typing import Any

import requests

from .geometry import haversine_miles, perpendicular_waypoint

logger = logging.getLogger(__name__)

OSRM_BASE_URL = "https://router.project-osrm.org/route/v1/driving"
METERS_PER_MILE = 1609.344

ROUTE_LABELS = ["Route A", "Route B", "Route C"]


def _request_osrm(
    waypoints_latlon: list[tuple[float, float]],
    alternatives: int = 3,
) -> list[dict[str, Any]]:
    coord_str = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in waypoints_latlon)
    url = f"{OSRM_BASE_URL}/{coord_str}"
    resp = requests.get(
        url,
        params={
            "alternatives": alternatives,
            "overview": "full",
            "geometries": "geojson",
            "steps": "false",
        },
        timeout=10,
    )
    resp.raise_for_status()
    payload = resp.json()
    if payload.get("code") != "Ok":
        return []
    return payload.get("routes", [])


def _parse_osrm_route(raw: dict[str, Any], variant_name: str = "Primary") -> dict[str, Any]:
    # GeoJSON coordinates come back as [lon, lat]; convert to [lat, lon] for Leaflet.
    coords_latlon = [(float(lat), float(lon)) for lon, lat in raw["geometry"]["coordinates"]]
    distance_miles = float(raw["distance"]) / METERS_PER_MILE
    duration_seconds = float(raw["duration"])
    return {
        "coordinates": coords_latlon,
        "distance_miles": round(distance_miles, 1),
        "duration_seconds": round(duration_seconds),
        "summary": variant_name,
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
    variant_name: str,
) -> dict[str, Any]:
    """Generate a smooth curved fallback corridor if OSRM is unreachable."""
    lat1, lon1 = origin
    lat2, lon2 = destination
    mid_lat, mid_lon = perpendicular_waypoint(lat1, lon1, lat2, lon2, offset_fraction)

    steps = 60
    coords: list[tuple[float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        # Quadratic Bezier curve through the perpendicular waypoint.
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
    return {
        "coordinates": coords,
        "distance_miles": round(road_dist, 1),
        "duration_seconds": round(duration_sec),
        "summary": variant_name,
        "source": "simulated",
    }


def fetch_three_routes(
    origin: tuple[float, float],
    destination: tuple[float, float],
) -> list[dict[str, Any]]:
    """Return 3 distinct route options between origin and destination (lat, lon)."""
    routes: list[dict[str, Any]] = []

    try:
        primary_raw = _request_osrm([origin, destination], alternatives=3)
        for idx, raw in enumerate(primary_raw):
            parsed = _parse_osrm_route(
                raw, variant_name="Direct corridor" if idx == 0 else f"OSRM alternative {idx}"
            )
            if idx == 0 or _is_distinct_route(parsed, routes):
                routes.append(parsed)
            if len(routes) >= 3:
                break
    except Exception as exc:
        logger.warning("Primary OSRM request failed: %s", exc)

    # If OSRM returned fewer than 3 distinct routes, request perpendicular via-waypoints.
    if routes and len(routes) < 3:
        waypoint_specs = [
            (0.16, "Northern/left bypass"),
            (-0.16, "Southern/right bypass"),
            (0.28, "Wide northern/left detour"),
            (-0.28, "Wide southern/right detour"),
        ]
        for offset, label in waypoint_specs:
            if len(routes) >= 3:
                break
            wp = perpendicular_waypoint(origin[0], origin[1], destination[0], destination[1], offset)
            try:
                alt_raw = _request_osrm([origin, wp, destination], alternatives=1)
                if alt_raw:
                    parsed = _parse_osrm_route(alt_raw[0], variant_name=label)
                    if _is_distinct_route(parsed, routes):
                        routes.append(parsed)
            except Exception as exc:
                logger.warning("Waypoint OSRM request (%s) failed: %s", label, exc)

    # Complete fallback if upstream OSRM is unavailable or still short of 3 options.
    fallback_specs = [
        (0.0, "Direct corridor (estimated)"),
        (0.18, "Alternate corridor A (estimated)"),
        (-0.18, "Alternate corridor B (estimated)"),
    ]
    for offset, label in fallback_specs:
        if len(routes) >= 3:
            break
        candidate = _build_synthetic_route(origin, destination, offset, label)
        if not routes or _is_distinct_route(candidate, routes):
            routes.append(candidate)

    # Trim to 3 and attach stable display metadata.
    final_routes = routes[:3]
    for idx, route in enumerate(final_routes):
        route["id"] = f"route-{idx + 1}"
        route["label"] = ROUTE_LABELS[idx]
        # Downsample very dense polylines slightly for snappy browser rendering.
        coords = route["coordinates"]
        if len(coords) > 450:
            step = math.ceil(len(coords) / 450)
            downsampled = coords[::step]
            if downsampled[-1] != coords[-1]:
                downsampled.append(coords[-1])
            route["coordinates"] = downsampled
        route["coordinates"] = [[round(lat, 5), round(lon, 5)] for lat, lon in route["coordinates"]]

    return final_routes
