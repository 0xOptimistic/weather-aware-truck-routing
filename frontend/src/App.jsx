import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Paper, Skeleton, Stack, Typography } from "@mui/material";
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
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: { xs: "auto", md: "100vh" },
        minHeight: "100vh",
        overflow: { xs: "visible", md: "hidden" },
        bgcolor: "background.default",
      }}
    >
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <Header meta={result?.meta} onOpenRules={() => setRulesOpen(true)} />

      <Box
        component="main"
        id="main-content"
        sx={{
          flex: 1,
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "408px 1fr" },
          gridTemplateRows: { xs: "auto 480px", md: "1fr" },
          minHeight: 0,
          overflow: { xs: "visible", md: "hidden" },
        }}
      >
        <Box
          component="aside"
          sx={{
            bgcolor: "background.paper",
            borderRight: { xs: "none", md: "1px solid" },
            borderBottom: { xs: "1px solid", md: "none" },
            borderColor: "divider",
            overflowY: { xs: "visible", md: "auto" },
            p: 2,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          <RouteForm
            initialValues={initialValues}
            onSubmit={handlePlan}
            loading={loading}
            error={error}
          />

          {result?.warnings?.length > 0 && (
            <Alert severity="warning" sx={{ fontSize: 12 }}>
              {result.warnings.map((w, i) => (
                <Typography key={i} variant="caption" sx={{ display: "block", lineHeight: 1.4 }}>
                  {w}
                </Typography>
              ))}
            </Alert>
          )}

          {loading && !result && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }} aria-label="Loading route options">
              <Typography variant="overline" sx={{ display: "block", fontWeight: 700, color: "text.secondary", mb: 1 }}>
                Evaluating Corridors…
              </Typography>
              <Stack spacing={1.25}>
                <Skeleton variant="rounded" height={96} />
                <Skeleton variant="rounded" height={96} />
                <Skeleton variant="rounded" height={96} />
              </Stack>
            </Paper>
          )}

          {result?.routes?.length > 0 && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }} component="section" aria-label="Route comparison">
              <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.25}>
                <Typography variant="overline" sx={{ fontWeight: 700, color: "text.secondary", lineHeight: 1.2 }}>
                  Route Comparison
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Every {result.sampling_interval_miles} mi
                </Typography>
              </Stack>
              <Stack spacing={1.25}>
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
              </Stack>
            </Paper>
          )}

          {selectedRoute && (
            <CheckpointList
              route={selectedRoute}
              requestedInterval={result?.sampling_interval_miles}
              onFocusCheckpoint={(cp) => setFocusedCheckpoint({ ...cp, _ts: Date.now() })}
            />
          )}
        </Box>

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
      </Box>

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </Box>
  );
}
