import { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import Header from "./components/Header";
import RouteForm from "./components/RouteForm";
import RouteCard from "./components/RouteCard";
import CheckpointList from "./components/CheckpointList";
import MapView from "./components/MapView";
import RulesModal from "./components/RulesModal";
import { planRoutes } from "./api/routingApi";

const DEFAULT_TITLE = "Spotter RouteGuard — Weather-Aware Truck Routing";

function readInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const origin = params.get("origin") || undefined;
  const destination = params.get("destination") || undefined;
  const weightParam = params.get("weight");
  const rawWeight =
    weightParam !== null && weightParam.trim() !== "" ? Number(weightParam) : NaN;
  const loadWeight =
    Number.isFinite(rawWeight) && rawWeight >= 0 && rawWeight <= 200000 ? rawWeight : undefined;

  const intervalParam = params.get("interval");
  const rawInterval =
    intervalParam !== null && intervalParam.trim() !== "" ? Number(intervalParam) : NaN;
  const intervalMiles = [10, 25, 50].includes(rawInterval) ? rawInterval : undefined;
  return { origin, destination, loadWeight, intervalMiles };
}

function shortPlaceName(displayName) {
  if (!displayName) return "";
  const parts = displayName.split(",").map((s) => s.trim());
  if (parts.length >= 2) return `${parts[0]}, ${parts[1]}`;
  return parts[0];
}

export default function App() {
  const initialValues = useMemo(() => readInitialQueryParams(), []);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const [hourIndex, setHourIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [activeLayer, setActiveLayer] = useState("risk");
  const [heatmapVisible, setHeatmapVisible] = useState(true);

  const maxHour = Math.max(0, (result?.heatmap?.frames?.length || 1) - 1);

  useEffect(() => {
    if (!playing || maxHour <= 0) return;
    const timer = setInterval(() => {
      setHourIndex((prev) => (prev >= maxHour ? 0 : prev + 1));
    }, 520);
    return () => clearInterval(timer);
  }, [playing, maxHour]);

  // Dynamic SEO document title reflecting the active corridor.
  useEffect(() => {
    if (result?.origin?.display_name && result?.destination?.display_name) {
      const from = shortPlaceName(result.origin.display_name);
      const to = shortPlaceName(result.destination.display_name);
      document.title = `${from} → ${to} | Spotter RouteGuard`;
    } else {
      document.title = DEFAULT_TITLE;
    }
  }, [result]);

  const selectedRoute = useMemo(() => {
    if (!result?.routes?.length) return null;
    return result.routes.find((r) => r.id === selectedRouteId) || result.routes[0];
  }, [result, selectedRouteId]);

  const handlePlan = async (payload) => {
    setLoading(true);
    setError(null);
    setPlaying(false);
    setFocusedCheckpoint(null);
    setAnnouncement("Analyzing 3 routes and weather forecasts.");
    try {
      const data = await planRoutes(payload);
      setResult(data);
      const recommended = data.routes?.find((r) => r.is_recommended) || data.routes?.[0];
      setSelectedRouteId(recommended?.id || null);
      setHourIndex(0);

      // Sync shareable query params without reloading.
      const url = new URL(window.location.href);
      url.searchParams.set("origin", payload.origin);
      url.searchParams.set("destination", payload.destination);
      url.searchParams.set("weight", String(payload.load_weight_lb));
      url.searchParams.set("interval", String(payload.sampling_interval_miles));
      window.history.replaceState({}, "", url.toString());

      if (recommended) {
        setAnnouncement(
          `Loaded ${data.routes.length} routes. ${recommended.label} is recommended with ${recommended.risk_summary.max_risk_level} peak risk.`
        );
      }
    } catch (err) {
      const msg = err.message || "Failed to plan routes.";
      setError(msg);
      setAnnouncement(`Error: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <Header meta={result?.meta} onOpenRules={() => setRulesOpen(true)} />

      <main id="main-content" className="workspace">
        <aside className="sidebar">
          <RouteForm
            initialValues={initialValues}
            onSubmit={handlePlan}
            loading={loading}
            error={error}
          />

          {result?.warnings?.length > 0 && (
            <div className="warning-banner" role="status">
              <AlertTriangle size={15} aria-hidden="true" className="warning-icon" />
              <div>
                {result.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            </div>
          )}

          {loading && !result && (
            <section className="section-card" aria-label="Loading route options">
              <h2 className="section-title">Evaluating Corridors…</h2>
              <div className="skeleton-stack">
                <div className="skeleton-card" />
                <div className="skeleton-card" />
                <div className="skeleton-card" />
              </div>
            </section>
          )}

          {result?.routes?.length > 0 && (
            <section className="section-card" aria-label="Route comparison">
              <h2 className="section-title">
                <span>Route Comparison</span>
                <span className="title-meta">Every {result.sampling_interval_miles} mi</span>
              </h2>
              <div className="routes-list">
                {result.routes.map((route, idx) => (
                  <RouteCard
                    key={route.id}
                    route={route}
                    colorIndex={idx}
                    selected={route.id === selectedRoute?.id}
                    onSelect={() => {
                      setSelectedRouteId(route.id);
                      setFocusedCheckpoint(null);
                    }}
                  />
                ))}
              </div>
            </section>
          )}

          {selectedRoute && (
            <CheckpointList
              route={selectedRoute}
              requestedInterval={result?.sampling_interval_miles}
              onFocusCheckpoint={(cp) => setFocusedCheckpoint({ ...cp, _ts: Date.now() })}
            />
          )}
        </aside>

        <MapView
          result={result}
          selectedRouteId={selectedRoute?.id}
          onSelectRoute={(id) => {
            setSelectedRouteId(id);
            setFocusedCheckpoint(null);
          }}
          focusedCheckpoint={focusedCheckpoint}
          hourIndex={hourIndex}
          playing={playing}
          onTogglePlay={() => setPlaying((p) => !p)}
          onChangeHour={(h) => {
            setPlaying(false);
            setHourIndex(h);
          }}
          activeLayer={activeLayer}
          onChangeLayer={setActiveLayer}
          heatmapVisible={heatmapVisible}
          onToggleHeatmap={() => setHeatmapVisible((v) => !v)}
        />
      </main>

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </div>
  );
}
