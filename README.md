# Weather-Aware Truck Routing

Full-stack **React + Django** web application built for the **Spotter Full Stack Developer Assessment**. It helps truck drivers and dispatchers choose the safest route based on **weather forecasts at each checkpoint's ETA**, **load weight wind rules**, and **travel time**.

## Features

- **3 Route Options**: Queries OSRM (`router.project-osrm.org`) with `alternatives=3` and automatically generates perpendicular waypoint detours if fewer than 3 distinct corridors are returned.
- **ETA-Matched Weather Sampling**: Samples checkpoints every **10 / 25 / 50 miles** along each route and matches every checkpoint's estimated arrival time (ETA) to hourly forecasts from **Open-Meteo** (no API key required).
- **Exact Risk & Load-Weight Rules**: Evaluates wind, rain, and snow thresholds plus truck load-weight wind escalations.
- **Route Recommendation Engine**: Ranks routes deterministically by fewest No Travel miles → fewest Severe miles → fewest High miles → lowest average risk score → shortest travel time.
- **Interactive Map & 0–48h Weather Heatmap**: Renders all 3 routes, clickable risk-colored checkpoint popups, and a smooth HTML5 canvas weather heatmap (Combined Risk / Wind / Rain / Snow) with a **0–48 hour forecast slider** and play/pause animation.
- **Resilient Fallbacks**: Includes major US city autocomplete fallback and clearly labeled simulated fallbacks if upstream public APIs are temporarily unreachable or rate-limited.

## Risk Classification Rules

| Condition | Low (0) | Moderate (1) | High (2) | Severe (3) | No Travel (4) |
|-----------|---------|--------------|----------|------------|---------------|
| **Wind** | `< 25 mph` | `25–34 mph` | `35–44 mph` | `45–54 mph` | `≥ 55 mph` |
| **Rain** | `< 0.10 in/hr` | `0.10–0.25` | `0.25–0.50` | `0.50–1.00` | `> 1.00` |
| **Snow** | `< 0.5 in/hr` | `0.5–1.0` | `1.0–2.0` | `2.0–3.0` | `> 3.0` |

### Load-Weight Wind Overrides
- **≥ 55 mph** → **No Travel** (any load)
- **45–54 mph** + **> 30,000 lb** → **No Travel**
- **35–44 mph** + **> 40,000 lb** → **Severe**

## Architecture

```
weather-aware-truck-routing/
├── backend/                     # Django 5 + Django REST Framework
│   ├── routing_api/             # Settings, URLs, WSGI
│   └── router/
│       ├── views.py             # /api/health/, /api/geocode/, /api/routes/plan/
│       ├── serializers.py       # Request validation
│       ├── services/
│       │   ├── risk.py          # Thresholds, load rules, route ranking
│       │   ├── geometry.py      # Haversine, checkpoint sampling, corridor grid
│       │   ├── geocoding.py     # Nominatim geocoding + cache + fallback
│       │   ├── routing.py       # OSRM 3-route generator + waypoint fallback
│       │   └── weather.py       # Open-Meteo batched hourly weather + 0-48h frames
│       └── tests/
│           ├── test_risk.py     # Unit tests for risk/load/recommendation logic
│           └── test_api.py      # Integration tests for API endpoints
└── frontend/                    # React 18 + Vite + Leaflet
    └── src/
        ├── api/routingApi.js
        └── components/
            ├── Header.jsx
            ├── RouteForm.jsx
            ├── RouteCard.jsx
            ├── CheckpointList.jsx
            ├── ForecastSlider.jsx
            ├── HeatmapLayer.jsx # Custom IDW HTML5 Canvas overlay
            ├── MapView.jsx
            └── RiskBadge.jsx
```

## Local Setup

### 1. Backend (Django)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python manage.py runserver 8000
```

Run tests:

```bash
python manage.py test -v 2
```

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

## API Reference

### `GET /api/health/`
Returns service health status.

### `GET /api/geocode/?q=Chicago`
Returns matching place suggestions with `display_name`, `lat`, and `lon`.

### `POST /api/routes/plan/`

```json
{
  "origin": "Chicago, IL",
  "destination": "Denver, CO",
  "departure_time": "2026-12-22T12:00:00Z",
  "load_weight_lb": 42000,
  "sampling_interval_miles": 25
}
```

Returns:
- `routes`: 3 ranked route objects with polyline `coordinates`, `distance_miles`, `duration_seconds`, `eta`, `risk_summary`, `is_recommended`, `recommendation_reason`, and ETA-matched `checkpoints`.
- `heatmap`: Corridor grid `points`, `times` (49 hourly ISO timestamps covering `0h–48h`), and compact `frames` (`[wind_mph, rain_in_hr, snow_in_hr, risk_score]`).
- `meta`: `routing_source` (`osrm` or fallback) and `weather_source` (`open-meteo` or fallback).

## Environment Variables

### Backend
- `DJANGO_SECRET_KEY`: Secret key for production deployments
- `DJANGO_DEBUG`: `true` / `false` (default `true`)
- `DJANGO_ALLOWED_HOSTS`: Comma-separated allowed hostnames
- `CORS_ALLOWED_ORIGINS`: Comma-separated allowed frontend origins

### Frontend
- `VITE_API_BASE_URL`: Backend API base URL (defaults to `/api` for Vite proxy)
