# Spotter RouteGuard — Weather-Aware Truck Routing

Full-stack **React + Django** web application built for the **Spotter Full Stack Developer Assessment**. It helps truck drivers and dispatchers choose the safest freight corridor based on **ETA-matched hourly weather forecasts**, **commercial truck load-weight wind rules**, and **travel time**.

![Spotter RouteGuard Preview](frontend/public/og-image.png)

## Key Features

- **3 Distinct Route Options**: Queries OSRM (`router.project-osrm.org`) with `alternatives=3` and concurrently fetches perpendicular detour corridors when fewer than 3 distinct routes are returned. Routes are cached, labeled **`Route A / B / C` in rank order**, and annotated with cardinal corridor summaries (`Direct Corridor`, `Northern Corridor`, `Southern Corridor`, etc.).
- **ETA-Matched Weather Sampling**: Samples checkpoints every **10 / 25 / 50 miles** (auto-scaling transparently on ultra-long coast-to-coast routes to protect latency) and matches every checkpoint's ETA to hourly forecasts from **Open-Meteo** (batched 50 pts/request, fetched concurrently, zero API key required). Includes WMO weather condition descriptions and temperature.
- **Exact Risk & Load-Weight Rules**: Implements all Spotter wind/rain/snow thresholds plus truck load-weight wind overrides, with an interactive **Risk Rules** modal (`Escape`-accessible) built right into the header.
- **Deterministic Recommendation Engine**: Ranks routes by fewest No Travel miles → fewest Severe miles → fewest High miles → lowest weighted average risk → shortest travel time. Distinguishes safe **`Recommended`** picks from **`Lowest Exposure · Delay Advised`** when every corridor has No Travel weather.
- **60fps Web Mercator Corridor Heatmap & Map UX**:
  - Custom zoom-animated HTML5 `<canvas>` overlay using **O(1) bilinear interpolation** in Web Mercator latitude space over a `6×8` corridor grid, feathered organically with a precomputed corridor distance mask and cached offscreen frames.
  - Pure GPU `zoomanim` transforms during pan/zoom; `<0.1ms` cached frame swaps while scrubbing **`0–48h`** across **Combined Risk / Wind / Rain / Snow**.
  - **Risk-colored segments** with dark contrast casing along the selected route, rich tooltips on dashed alternate routes, **live estimated truck position marker** synced to the slider, **Fit Corridor**, and **Heatmap On/Off** controls.
- **SEO, Performance & Accessibility**:
  - Full Open Graph & Twitter Card metadata with custom `1200×630` `og-image.png`, `favicon.svg`, `robots.txt`, `sitemap.xml`, `site.webmanifest`, canonical tag, preconnect hints, and Schema.org `WebApplication` JSON-LD.
  - Shareable URL query parameters (`?origin=...&destination=...&weight=...&interval=...`) and dynamic corridor `<title>`.
  - GZip response compression, security headers (`nosniff`, `X-Frame-Options: DENY`, `strict-origin-when-cross-origin`), Vite vendor chunk splitting (`react-vendor`, `map-vendor`, `icons-vendor`), immutable cache headers on `/assets/*`.
  - Skip link, `:focus-visible` outlines, `aria-live` status announcements, `role="radiogroup"` / `aria-pressed`, keyboard-navigable route cards & checkpoints, and accessible modal focus management.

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
├── .github/workflows/ci.yml     # CI: Ruff lint + Django tests + Vite build
├── Dockerfile                   # Multi-stage Node 22 + Python 3.12 Gunicorn build
├── docker-compose.yml           # Local production container runner
├── render.yaml                  # One-click Render Docker deployment blueprint
├── docs/LOOM_WALKTHROUGH.md     # 6–8 min demo script mapped to rubric
├── backend/                     # Django 5 + Django REST Framework
│   ├── pyproject.toml           # Ruff lint configuration
│   ├── routing_api/             # Settings (GZip, security headers, WhiteNoise), SPA/SEO URLs
│   └── router/
│       ├── views.py             # Concurrent geocoding + parallel route/heatmap enrichment
│       ├── serializers.py       # Request validation
│       ├── services/
│       │   ├── http.py          # Thread-local pooled Session + SHA-256 cache keys
│       │   ├── risk.py          # Thresholds, load rules, ranking, Delay Advised badge
│       │   ├── geometry.py      # Haversine, sampling, 6×8 grid, corridor directions
│       │   ├── geocoding.py     # Nominatim geocoding + cache + US city fallback
│       │   ├── routing.py       # Cached OSRM 3-route generator + parallel detours
│       │   └── weather.py       # Concurrent Open-Meteo batches + WMO conditions
│       └── tests/               # test_risk.py, test_geometry.py, test_api.py
└── frontend/                    # React 18 + Vite 5 + Leaflet
    ├── public/                  # favicon.svg, og-image.png, robots.txt, sitemap.xml, manifest
    ├── index.html               # SEO meta, OG/Twitter, JSON-LD, preconnects, noscript
    └── src/
        ├── api/routingApi.js
        └── components/
            ├── Header.jsx
            ├── RouteForm.jsx
            ├── RouteCard.jsx
            ├── CheckpointList.jsx
            ├── ForecastSlider.jsx
            ├── HeatmapLayer.jsx # 60fps Web Mercator bilinear + corridor mask + cache
            ├── MapView.jsx      # Risk-colored segments, truck marker, controls, legend
            ├── RulesModal.jsx   # Accessible Risk & Load Rules reference modal
            └── RiskBadge.jsx
```

## Quick Start

### Option A: Development (Vite HMR + Django API)

```bash
# Terminal 1: Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python manage.py runserver 8000

# Terminal 2: Frontend
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` directly to Django on `127.0.0.1:8000`.

### Option B: Production Build via Docker

```bash
docker compose up --build
```

Open `http://localhost:8000` (Django serves the built React SPA, immutable hashed JS/CSS assets, SEO files, and gzipped REST API).

### Option C: One-Click Render Deployment

Connect the GitHub repository on [Render](https://render.com) — `render.yaml` automatically configures the multi-stage Docker web service, `/api/health/` check, `DJANGO_DEBUG=false`, and generated `DJANGO_SECRET_KEY`.

## Testing & Quality Checks

```bash
# Backend lint & tests
cd backend
ruff check router routing_api manage.py
python manage.py test -v 2

# Frontend production build
cd ../frontend
npm run build
```

## API Reference

- `GET /api/health/` — Service health check.
- `GET /api/geocode/?q=Chicago` — Cached place autocomplete returning `{ display_name, lat, lon, source }`.
- `POST /api/routes/plan/` — Accepts `{ origin, destination, departure_time, load_weight_lb, sampling_interval_miles }` and returns:
  - `routes`: 3 ranked options (`Route A/B/C`) with `coordinates`, `summary`, `distance_miles`, `duration_seconds`, `eta`, `effective_interval_miles`, `risk_summary`, `is_recommended`, `recommendation_badge`, `recommendation_reason`, and ETA-matched `checkpoints` (with `weather.condition` & `weather.temp_f`).
  - `heatmap`: Structured `6×8` corridor grid (`rows`, `cols`, `bounds`, `points`, `times` for `0h–48h`, compact `frames`).
  - `warnings`: Departure window advisories (e.g., `>14 days` ahead or `>24h` past).
  - `meta`: `routing_source`, `weather_source`, and `timing_ms`.

## Environment Variables

| Variable | Side | Description |
|----------|------|-------------|
| `DJANGO_SECRET_KEY` | Backend | Secret key for production deployments |
| `DJANGO_DEBUG` | Backend | `true` / `false` (default `true` locally, `false` in Docker/Render) |
| `DJANGO_ALLOWED_HOSTS` | Backend | Comma-separated allowed hostnames |
| `CORS_ALLOWED_ORIGINS` | Backend | Comma-separated allowed frontend origins |
| `VITE_API_BASE_URL` | Frontend | Optional external API base URL (defaults to `/api`) |

## Walkthrough

See [docs/LOOM_WALKTHROUGH.md](docs/LOOM_WALKTHROUGH.md) for the structured 6–8 minute demo script aligned with the Spotter evaluation rubric.
