"""Geocoding service using Nominatim (OpenStreetMap) with caching and US city fallback."""

from __future__ import annotations

import logging
from typing import Any

import requests
from django.core.cache import cache

from .http import get_session, make_cache_key

logger = logging.getLogger(__name__)

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = (
    "SpotterWeatherTruckRouting/1.0 "
    "(https://github.com/0xOptimistic/weather-aware-truck-routing)"
)

# Reliable built-in index of major US freight hubs for instant autocomplete & offline resilience.
FALLBACK_CITIES: list[dict[str, Any]] = [
    {"name": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
    {"name": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
    {"name": "Dallas, TX", "lat": 32.7767, "lon": -96.7970},
    {"name": "Houston, TX", "lat": 29.7604, "lon": -95.3698},
    {"name": "Atlanta, GA", "lat": 33.7490, "lon": -84.3880},
    {"name": "Los Angeles, CA", "lat": 34.0522, "lon": -118.2437},
    {"name": "New York, NY", "lat": 40.7128, "lon": -74.0060},
    {"name": "Seattle, WA", "lat": 47.6062, "lon": -122.3321},
    {"name": "Kansas City, MO", "lat": 39.0997, "lon": -94.5786},
    {"name": "Memphis, TN", "lat": 35.1495, "lon": -90.0490},
    {"name": "Indianapolis, IN", "lat": 39.7684, "lon": -86.1581},
    {"name": "Columbus, OH", "lat": 39.9612, "lon": -82.9988},
    {"name": "Nashville, TN", "lat": 36.1627, "lon": -86.7816},
    {"name": "Phoenix, AZ", "lat": 33.4484, "lon": -112.0740},
    {"name": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
    {"name": "Minneapolis, MN", "lat": 44.9778, "lon": -93.2650},
    {"name": "Omaha, NE", "lat": 41.2565, "lon": -95.9345},
    {"name": "St. Louis, MO", "lat": 38.6270, "lon": -90.1994},
    {"name": "Detroit, MI", "lat": 42.3314, "lon": -83.0458},
    {"name": "Charlotte, NC", "lat": 35.2271, "lon": -80.8431},
    {"name": "Miami, FL", "lat": 25.7617, "lon": -80.1918},
    {"name": "Portland, OR", "lat": 45.5152, "lon": -122.6784},
    {"name": "Las Vegas, NV", "lat": 36.1699, "lon": -115.1398},
    {"name": "Oklahoma City, OK", "lat": 35.4676, "lon": -97.5164},
    {"name": "Louisville, KY", "lat": 38.2527, "lon": -85.7585},
    {"name": "Pittsburgh, PA", "lat": 40.4406, "lon": -79.9959},
    {"name": "Cheyenne, WY", "lat": 41.1400, "lon": -104.8202},
    {"name": "Des Moines, IA", "lat": 41.5868, "lon": -93.6250},
    {"name": "Albuquerque, NM", "lat": 35.0844, "lon": -106.6504},
    {"name": "El Paso, TX", "lat": 31.7619, "lon": -106.4850},
]


def _search_fallback(query: str, limit: int = 5) -> list[dict[str, Any]]:
    q = query.strip().lower()
    matches = [c for c in FALLBACK_CITIES if q in c["name"].lower()]
    if not matches:
        first_token = q.split(",")[0].strip()
        matches = [c for c in FALLBACK_CITIES if first_token and first_token in c["name"].lower()]
    return [
        {
            "display_name": c["name"],
            "lat": c["lat"],
            "lon": c["lon"],
            "source": "built-in",
        }
        for c in matches[:limit]
    ]


def search_places(query: str, limit: int = 5) -> list[dict[str, Any]]:
    cleaned = query.strip()
    if len(cleaned) < 2:
        return []

    cache_key = make_cache_key("geocode", f"{cleaned.lower()}:{limit}")
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    try:
        resp = get_session().get(
            NOMINATIM_URL,
            params={
                "q": cleaned,
                "format": "jsonv2",
                "limit": limit,
            },
            headers={"User-Agent": USER_AGENT},
            timeout=(2.0, 3.5),
        )
        resp.raise_for_status()
        data = resp.json()
        seen_names: set[str] = set()
        seen_coords: set[tuple[float, float]] = set()
        results: list[dict[str, Any]] = []
        for item in data:
            if "lat" not in item or "lon" not in item:
                continue
            lat = float(item["lat"])
            lon = float(item["lon"])
            name = item["display_name"]
            name_key = name.strip().lower()
            coord_key = (round(lat, 2), round(lon, 2))
            if name_key in seen_names or coord_key in seen_coords:
                continue
            seen_names.add(name_key)
            seen_coords.add(coord_key)
            results.append(
                {
                    "display_name": name,
                    "lat": lat,
                    "lon": lon,
                    "source": "nominatim",
                }
            )
        if results:
            cache.set(cache_key, results, timeout=3600)
            return results
    except (requests.RequestException, ValueError, KeyError) as exc:
        logger.warning("Nominatim lookup failed for '%s': %s", cleaned, exc)

    fallback = _search_fallback(cleaned, limit=limit)
    if fallback:
        cache.set(cache_key, fallback, timeout=300)
    return fallback


def geocode_single(query: str) -> dict[str, Any]:
    """Resolve a free-text place query into a single {display_name, lat, lon} dict."""
    q = query.strip().lower()
    for city in FALLBACK_CITIES:
        if city["name"].lower() == q:
            return {
                "display_name": city["name"],
                "lat": city["lat"],
                "lon": city["lon"],
                "source": "built-in",
            }
    results = search_places(query, limit=1)
    if not results:
        raise ValueError(
            f"Could not find location: '{query}'. "
            "Try a city and country/state, e.g. 'Chicago, IL' or 'Paris, France'."
        )
    return results[0]


def reverse_geocode(lat: float, lon: float) -> dict[str, Any]:
    """Convert GPS coordinates into a concise, human-readable place label."""
    cache_key = make_cache_key("revgeo", f"{round(lat, 3)},{round(lon, 3)}")
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    display_name = f"{lat:.4f}, {lon:.4f}"
    source = "gps"

    try:
        resp = get_session().get(
            NOMINATIM_REVERSE_URL,
            params={
                "format": "jsonv2",
                "lat": lat,
                "lon": lon,
                "zoom": 14,
            },
            headers={"User-Agent": USER_AGENT},
            timeout=(2.0, 3.5),
        )
        resp.raise_for_status()
        data = resp.json()
        addr = data.get("address") or {}
        locality = (
            addr.get("city")
            or addr.get("town")
            or addr.get("village")
            or addr.get("municipality")
            or addr.get("county")
        )
        region = addr.get("state") or addr.get("region")
        country = addr.get("country")
        parts = [p for p in (locality, region, country) if p]
        if parts:
            display_name = ", ".join(parts)
            source = "nominatim"
        elif data.get("display_name"):
            display_name = str(data["display_name"])
            source = "nominatim"
    except (requests.RequestException, ValueError, KeyError) as exc:
        logger.warning("Nominatim reverse lookup failed for (%.4f, %.4f): %s", lat, lon, exc)

    result = {
        "display_name": display_name,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "source": source,
    }
    cache.set(cache_key, result, timeout=3600 if source == "nominatim" else 120)
    return result

