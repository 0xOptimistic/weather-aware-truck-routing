# Loom Walkthrough Script (6–8 Minutes)

Aligned directly with Spotter's Full Stack Developer Assessment rubric:
- **40%** Routes, Weather, Risk & Recommendation Logic
- **40%** UI, Map & Heatmap Smoothness and Performance
- **15%** Code Quality
- **5%** Documentation & Walkthrough

---

## 0:00 – 0:45 · Intro & Problem Overview
- Introduce **Spotter RouteGuard** — a React + Django app helping freight drivers pick the safest route based on ETA-matched weather forecasts, truck load-weight wind rules, and drive time.
- Show the live app header: note the **OSRM Live** and **Open-Meteo Live** indicators, end-to-end API latency badge, and click **Risk Rules** to show the exact assessment threshold table, load-weight overrides, and ranking priority modal.

## 0:45 – 2:15 · Live Demo: 3 Routes, Risk Rules & Checkpoints
- Enter or click **Chicago → Denver** with a **42,000 lb** load and **Every 25 mi** sampling.
- Hit **Compare 3 Safe Routes**. Point out:
  - **Route A / B / C** ranked deterministically with cardinal corridor summaries (`Direct Corridor`, `Northern Corridor`, `Southern Corridor`).
  - Why Route A wins (No Travel → Severe → High miles → weighted avg risk → shortest drive time), and how `Lowest Exposure · Delay Advised` appears if all 3 options contain No Travel conditions.
  - Switch between `10 mi` / `25 mi` / `50 mi` sampling intervals and show the checkpoint sidebar displaying weather condition (`WMO`), temperature, wind/rain/snow, ETA, and any load-rule alerts (`45–54 mph + >30,000 lb → No Travel`, `35–44 mph + >40,000 lb → Severe`).
  - Click a checkpoint row to fly smoothly to it on the map and inspect the popup.

## 2:15 – 4:15 · Map Smoothness & 0–48h Web Mercator Heatmap
- Show how switching between **Route A / B / C** preserves pan & zoom (no jarring auto-refit), while **Fit Corridor** recenters cleanly.
- Point out **risk-colored segments** along the selected route with dark contrast casing, plus hover tooltips on dashed unselected routes.
- Scrub the **0–48 hour forecast slider** and press **Play**:
  - Highlight the **smooth 60fps corridor heatmap** rendered via bilinear interpolation in Web Mercator space with a precomputed corridor distance mask and cached offscreen frames.
  - Point out the **live estimated truck position marker** gliding along the selected route synced to the slider hour.
  - Toggle **Combined Risk / Wind / Rain / Snow** layers and show the dynamic gradient legend updating in sync.
  - Toggle **Heatmap: On/Off** and zoom/pan smoothly (GPU `zoomanim` transform).

## 4:15 – 5:45 · Backend Architecture & Performance
- Walk briefly through `backend/router/`:
  - `services/risk.py` — pure, deterministic threshold/load engine & 5-level tie-breaking ranker.
  - `services/geometry.py` — Haversine checkpoint sampling, ETA interpolation, auto-scaling safety cap, 6×8 structured corridor grid, cardinal corridor classifier.
  - `services/routing.py` — OSRM 3-route generation with **concurrent perpendicular waypoint detours** and caching.
  - `services/weather.py` — Batched, concurrent Open-Meteo fetching (50 pts/batch), explicit unit checks (`cm → in` snowfall), WMO descriptions, SHA-256 memcached-safe cache keys.
  - `services/http.py` — Thread-local `requests.Session` connection pooling.
  - `views.py` — Concurrent geocoding and parallel route + heatmap enrichment, GZip compression, security headers, and SPA + SEO static serving.

## 5:45 – 6:45 · SEO, Accessibility, Tests & Deployment
- Show `frontend/index.html` (Open Graph, Twitter Card, Schema.org `WebApplication` JSON-LD, canonical, manifest, preconnects), `public/og-image.png`, `robots.txt`, `sitemap.xml`, `site.webmanifest`.
- Show keyboard focus rings, skip link, `aria-live` announcements, and Escape handling in `RulesModal`.
- Mention automated checks: **Ruff lint**, **Django unit/API test suite** (`test_risk.py`, `test_geometry.py`, `test_api.py`), **Vite vendor-split build**, **GitHub Actions CI**, and one-click **Docker / Render** deployment (`Dockerfile`, `docker-compose.yml`, `render.yaml`).
