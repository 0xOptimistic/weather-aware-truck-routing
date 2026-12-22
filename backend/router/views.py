from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response

from .serializers import RoutePlanRequestSerializer
from .services.geocoding import geocode_single, reverse_geocode, search_places
from .services.geometry import build_corridor_grid, haversine_miles, sample_route_checkpoints
from .services.risk import rank_and_recommend_routes, summarize_route_risk
from .services.routing import (
    NoDrivingRouteError,
    RoutingServiceUnavailableError,
    fetch_three_routes,
)
from .services.weather import fetch_weather_for_routes_and_heatmap


@api_view(["GET"])
def health_check(request: Request) -> Response:
    return Response({"status": "ok", "service": "weather-aware-truck-routing"})


@api_view(["GET"])
def geocode_view(request: Request) -> Response:
    query = request.query_params.get("q", "").strip()
    if len(query) < 2:
        return Response({"results": []})
    results = search_places(query, limit=6)
    return Response({"results": results})


@api_view(["GET"])
def reverse_geocode_view(request: Request) -> Response:
    raw_lat = request.query_params.get("lat")
    raw_lon = request.query_params.get("lon")
    try:
        lat = float(raw_lat) if raw_lat is not None else float("nan")
        lon = float(raw_lon) if raw_lon is not None else float("nan")
    except ValueError:
        return Response(
            {"error": "Invalid coordinates. Provide numeric 'lat' and 'lon'."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return Response(
            {"error": "Coordinates out of range. lat must be -90..90 and lon -180..180."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return Response(reverse_geocode(lat, lon))


@api_view(["POST"])
def plan_routes_view(request: Request) -> Response:
    t_start = time.perf_counter()
    serializer = RoutePlanRequestSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(
            {"error": "Invalid request parameters", "details": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    data = serializer.validated_data
    departure_dt = data["departure_time"]
    if departure_dt.tzinfo is None:
        departure_dt = departure_dt.replace(tzinfo=UTC)
    else:
        departure_dt = departure_dt.astimezone(UTC)

    load_weight_lb = float(data["load_weight_lb"])
    sampling_interval = int(data["sampling_interval_miles"])

    # Resolve origin and destination concurrently when coordinates are not pre-supplied.
    try:
        with ThreadPoolExecutor(max_workers=2) as geo_pool:
            if "origin_coords" in data:
                origin_geo = {
                    "display_name": data["origin"],
                    "lat": float(data["origin_coords"][0]),
                    "lon": float(data["origin_coords"][1]),
                    "source": "provided",
                }
                origin_fut = None
            else:
                origin_fut = geo_pool.submit(geocode_single, data["origin"])

            if "destination_coords" in data:
                dest_geo = {
                    "display_name": data["destination"],
                    "lat": float(data["destination_coords"][0]),
                    "lon": float(data["destination_coords"][1]),
                    "source": "provided",
                }
                dest_fut = None
            else:
                dest_fut = geo_pool.submit(geocode_single, data["destination"])

            if origin_fut is not None:
                origin_geo = origin_fut.result()
            if dest_fut is not None:
                dest_geo = dest_fut.result()
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    origin_pt = (origin_geo["lat"], origin_geo["lon"])
    dest_pt = (dest_geo["lat"], dest_geo["lon"])

    if haversine_miles(origin_pt[0], origin_pt[1], dest_pt[0], dest_pt[1]) < 5.0:
        return Response(
            {"error": "Origin and destination must be at least 5 miles apart."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    warnings: list[str] = []
    now_utc = datetime.now(UTC)
    if departure_dt > now_utc + timedelta(days=14):
        warnings.append(
            "Departure is more than 14 days ahead. Open-Meteo's live forecast window "
            "extends ~14–16 days; checkpoints beyond that use the nearest available forecast hour."
        )
    elif departure_dt > now_utc + timedelta(hours=48):
        warnings.append(
            "Departure is more than 48 hours ahead — extended forecasts are less precise "
            "than the 0–48h window."
        )
    elif departure_dt < now_utc - timedelta(hours=24):
        warnings.append(
            "Departure is more than 24 hours in the past; checkpoints match the nearest "
            "available forecast hour."
        )

    if load_weight_lb == 0:
        warnings.append(
            "Load weight is 0 lb — wind load-override rules (>30,000 lb / >40,000 lb) "
            "are inactive."
        )

    try:
        routes = fetch_three_routes(origin_pt, dest_pt)
    except NoDrivingRouteError:
        return Response(
            {
                "error": (
                    f"No drivable road route exists between '{origin_geo['display_name']}' "
                    f"and '{dest_geo['display_name']}'."
                )
            },
            status=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    except RoutingServiceUnavailableError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

    all_coords_tuples: list[list[tuple[float, float]]] = []
    route_checkpoints: list[list[dict]] = []
    for route in routes:
        coords_tuples = [(c[0], c[1]) for c in route["coordinates"]]
        all_coords_tuples.append(coords_tuples)
        checkpoints, effective_interval = sample_route_checkpoints(
            coordinates_latlon=coords_tuples,
            total_distance_miles=route["distance_miles"],
            total_duration_seconds=route["duration_seconds"],
            departure_dt=departure_dt,
            interval_miles=sampling_interval,
        )
        route["effective_interval_miles"] = effective_interval
        route_checkpoints.append(checkpoints)

    corridor_grid = build_corridor_grid(all_coords_tuples, rows=6, cols=8)

    # Fetch weather for all routes and the 0-48h corridor heatmap in one deduplicated pass.
    enriched_route_cps, heatmap, weather_source = fetch_weather_for_routes_and_heatmap(
        route_checkpoints=route_checkpoints,
        corridor_grid=corridor_grid,
        departure_dt=departure_dt,
        load_weight_lb=load_weight_lb,
        hours=49,
    )
    if weather_source != "open-meteo":
        warnings.insert(
            0,
            "LIVE WEATHER UNAVAILABLE — Showing simulated fallback data only. "
            "Do NOT use these risk levels, load-rule alerts, or recommendations "
            "for real dispatch decisions.",
        )

    for route, enriched in zip(routes, enriched_route_cps, strict=True):
        route["checkpoints"] = enriched
        route["checkpoint_count"] = len(enriched)
        route["eta"] = enriched[-1]["eta"] if enriched else departure_dt.isoformat()
        route["risk_summary"] = summarize_route_risk(enriched, route["distance_miles"])

    ranked_routes = rank_and_recommend_routes(routes)
    routing_sources = {r.get("source", "osrm") for r in ranked_routes}
    timing_ms = round((time.perf_counter() - t_start) * 1000)

    return Response(
        {
            "origin": origin_geo,
            "destination": dest_geo,
            "departure_time": departure_dt.isoformat(),
            "load_weight_lb": load_weight_lb,
            "sampling_interval_miles": sampling_interval,
            "routes": ranked_routes,
            "heatmap": heatmap,
            "warnings": warnings,
            "meta": {
                "routing_source": "osrm" if routing_sources == {"osrm"} else "mixed/simulated",
                "weather_source": weather_source,
                "timing_ms": timing_ms,
            },
        }
    )
