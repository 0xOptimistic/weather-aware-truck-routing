from __future__ import annotations

from datetime import timezone

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response

from .serializers import RoutePlanRequestSerializer
from .services.geocoding import geocode_single, search_places
from .services.geometry import build_corridor_grid, sample_route_checkpoints
from .services.risk import rank_and_recommend_routes, summarize_route_risk
from .services.routing import fetch_three_routes
from .services.weather import build_heatmap_timeline, enrich_checkpoints_with_weather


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


@api_view(["POST"])
def plan_routes_view(request: Request) -> Response:
    serializer = RoutePlanRequestSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(
            {"error": "Invalid request parameters", "details": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    data = serializer.validated_data
    departure_dt = data["departure_time"]
    if departure_dt.tzinfo is None:
        departure_dt = departure_dt.replace(tzinfo=timezone.utc)
    else:
        departure_dt = departure_dt.astimezone(timezone.utc)

    load_weight_lb = float(data["load_weight_lb"])
    sampling_interval = int(data["sampling_interval_miles"])

    try:
        if "origin_coords" in data:
            origin_geo = {
                "display_name": data["origin"],
                "lat": float(data["origin_coords"][0]),
                "lon": float(data["origin_coords"][1]),
                "source": "provided",
            }
        else:
            origin_geo = geocode_single(data["origin"])

        if "destination_coords" in data:
            dest_geo = {
                "display_name": data["destination"],
                "lat": float(data["destination_coords"][0]),
                "lon": float(data["destination_coords"][1]),
                "source": "provided",
            }
        else:
            dest_geo = geocode_single(data["destination"])
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    origin_pt = (origin_geo["lat"], origin_geo["lon"])
    dest_pt = (dest_geo["lat"], dest_geo["lon"])

    routes = fetch_three_routes(origin_pt, dest_pt)

    weather_sources: set[str] = set()
    all_coords_tuples: list[list[tuple[float, float]]] = []

    for route in routes:
        coords_tuples = [(c[0], c[1]) for c in route["coordinates"]]
        all_coords_tuples.append(coords_tuples)

        checkpoints = sample_route_checkpoints(
            coordinates_latlon=coords_tuples,
            total_distance_miles=route["distance_miles"],
            total_duration_seconds=route["duration_seconds"],
            departure_dt=departure_dt,
            interval_miles=sampling_interval,
        )
        enriched, w_source = enrich_checkpoints_with_weather(
            checkpoints=checkpoints,
            load_weight_lb=load_weight_lb,
            departure_dt=departure_dt,
        )
        weather_sources.add(w_source)
        route["checkpoints"] = enriched
        route["checkpoint_count"] = len(enriched)
        route["eta"] = enriched[-1]["eta"] if enriched else departure_dt.isoformat()
        route["risk_summary"] = summarize_route_risk(enriched, route["distance_miles"])

    ranked_routes = rank_and_recommend_routes(routes)

    corridor_grid = build_corridor_grid(all_coords_tuples, rows=5, cols=7)
    heatmap = build_heatmap_timeline(
        grid_points=corridor_grid,
        departure_dt=departure_dt,
        load_weight_lb=load_weight_lb,
        hours=49,
    )
    weather_sources.add(heatmap.get("source", "open-meteo"))

    routing_sources = {r.get("source", "osrm") for r in ranked_routes}

    return Response(
        {
            "origin": origin_geo,
            "destination": dest_geo,
            "departure_time": departure_dt.isoformat(),
            "load_weight_lb": load_weight_lb,
            "sampling_interval_miles": sampling_interval,
            "routes": ranked_routes,
            "heatmap": heatmap,
            "meta": {
                "routing_source": "osrm" if routing_sources == {"osrm"} else "mixed/simulated",
                "weather_source": (
                    "open-meteo" if weather_sources == {"open-meteo"} else "simulated"
                ),
            },
        }
    )
