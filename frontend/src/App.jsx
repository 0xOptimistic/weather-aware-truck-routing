import { useEffect, useMemo, useState } from "react";
import Header from "./components/Header";
import RouteForm from "./components/RouteForm";
import RouteCard from "./components/RouteCard";
import CheckpointList from "./components/CheckpointList";
import MapView from "./components/MapView";
import { planRoutes } from "./api/routingApi";

export default function App() {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState(null);

  const [hourIndex, setHourIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [activeLayer, setActiveLayer] = useState("risk");

  const maxHour = Math.max(0, (result?.heatmap?.frames?.length || 1) - 1);

  useEffect(() => {
    if (!playing || maxHour <= 0) return;
    const timer = setInterval(() => {
      setHourIndex((prev) => (prev >= maxHour ? 0 : prev + 1));
    }, 550);
    return () => clearInterval(timer);
  }, [playing, maxHour]);

  const selectedRoute = useMemo(() => {
    if (!result?.routes?.length) return null;
    return result.routes.find((r) => r.id === selectedRouteId) || result.routes[0];
  }, [result, selectedRouteId]);

  const handlePlan = async (payload) => {
    setLoading(true);
    setError(null);
    setPlaying(false);
    setFocusedCheckpoint(null);
    try {
      const data = await planRoutes(payload);
      setResult(data);
      const recommended = data.routes?.find((r) => r.is_recommended) || data.routes?.[0];
      setSelectedRouteId(recommended?.id || null);
      setHourIndex(0);
    } catch (err) {
      setError(err.message || "Failed to plan routes.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-shell">
      <Header meta={result?.meta} />

      <main className="workspace">
        <aside className="sidebar">
          <RouteForm onSubmit={handlePlan} loading={loading} error={error} />

          {result?.routes?.length > 0 && (
            <section className="section-card" aria-label="Route comparison">
              <h2 className="section-title">
                <span>Route Comparison</span>
                <span style={{ fontWeight: 500, fontSize: 11 }}>
                  Every {result.sampling_interval_miles} mi
                </span>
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
        />
      </main>
    </div>
  );
}
