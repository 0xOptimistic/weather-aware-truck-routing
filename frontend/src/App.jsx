import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertTitle, Box, Paper, Skeleton, Stack, Typography } from "@mui/material";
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
  const departureTime = params.get("departure") || undefined;

  const weightParam = params.get("weight");
  const rawWeight =
    weightParam !== null && weightParam.trim() !== "" ? Number(weightParam) : NaN;
  const loadWeight =
    Number.isFinite(rawWeight) && rawWeight >= 0 && rawWeight <= 200000 ? rawWeight : undefined;

  const intervalParam = params.get("interval");
  const rawInterval =
    intervalParam !== null && intervalParam.trim() !== "" ? Number(intervalParam) : NaN;
  const intervalMiles = [10, 25, 50].includes(rawInterval) ? rawInterval : undefined;
  return { origin, destination, departureTime, loadWeight, intervalMiles };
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
  const [formSyncValues, setFormSyncValues] = useState(null);
  const activeReqIdRef = useRef(0);
  const didAutoPlanRef = useRef(false);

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

  const handlePlan = useCallback(async (payload, { pushHistory = true } = {}) => {
    const reqId = ++activeReqIdRef.current;
    // Clear stale routes/map immediately so old corridor data is never misread during loading or after errors.
    setResult(null);
    setSelectedRouteId(null);
    setFocusedCheckpoint(null);
    setHourIndex(0);
    setLoading(true);
    setError(null);
    setPlaying(false);
    setAnnouncement("Analyzing driving routes and weather forecasts.");

    try {
      const data = await planRoutes(payload);
      if (reqId !== activeReqIdRef.current) return;

      setResult(data);
      const recommended = data.routes?.find((r) => r.is_recommended) || data.routes?.[0];
      setSelectedRouteId(recommended?.id || null);
      setHourIndex(0);

      if (pushHistory) {
        const url = new URL(window.location.href);
        url.searchParams.set("origin", payload.origin);
        url.searchParams.set("destination", payload.destination);
        url.searchParams.set("departure", payload.departure_time);
        url.searchParams.set("weight", String(payload.load_weight_lb));
        url.searchParams.set("interval", String(payload.sampling_interval_miles));
        window.history.pushState({ payload }, "", url.toString());
      }

      if (recommended) {
        setAnnouncement(
          `Loaded ${data.routes.length} routes. ${recommended.label} is recommended with ${recommended.risk_summary.max_risk_level} peak risk.`
        );
      }
    } catch (err) {
      if (reqId !== activeReqIdRef.current) return;
      // Clear stale query params so a failed search never leaves the old corridor in the URL.
      if (pushHistory) {
        window.history.replaceState({}, "", window.location.pathname);
      }
      const msg = err.message || "Failed to plan routes.";
      setError(msg);
      setAnnouncement(`Error: ${msg}`);
    } finally {
      if (reqId === activeReqIdRef.current) setLoading(false);
    }
  }, []);

  // Auto-load trip on refresh if URL contains origin & destination.
  useEffect(() => {
    if (didAutoPlanRef.current) return;
    didAutoPlanRef.current = true;
    if (initialValues.origin && initialValues.destination) {
      const fallbackDep = new Date();
      fallbackDep.setMinutes(0, 0, 0);
      fallbackDep.setHours(fallbackDep.getHours() + 1);
      handlePlan(
        {
          origin: initialValues.origin,
          destination: initialValues.destination,
          departure_time: initialValues.departureTime || fallbackDep.toISOString(),
          load_weight_lb: initialValues.loadWeight ?? 42000,
          sampling_interval_miles: initialValues.intervalMiles ?? 25,
        },
        { pushHistory: false }
      );
    }
  }, [initialValues, handlePlan]);

  // Support browser Back/Forward inside the app without desyncing form inputs vs results.
  useEffect(() => {
    const onPopState = () => {
      const next = readInitialQueryParams();
      if (next.origin && next.destination) {
        const fallbackDep = new Date();
        fallbackDep.setMinutes(0, 0, 0);
        fallbackDep.setHours(fallbackDep.getHours() + 1);
        const resolvedDep = next.departureTime || fallbackDep.toISOString();
        const resolvedWeight = next.loadWeight ?? 42000;
        const resolvedInterval = next.intervalMiles ?? 25;
        setFormSyncValues({
          origin: next.origin,
          destination: next.destination,
          departureTime: resolvedDep,
          loadWeight: resolvedWeight,
          intervalMiles: resolvedInterval,
          _ts: Date.now(),
        });
        handlePlan(
          {
            origin: next.origin,
            destination: next.destination,
            departure_time: resolvedDep,
            load_weight_lb: resolvedWeight,
            sampling_interval_miles: resolvedInterval,
          },
          { pushHistory: false }
        );
      } else {
        activeReqIdRef.current += 1;
        setLoading(false);
        setError(null);
        setResult(null);
        setSelectedRouteId(null);
        setFocusedCheckpoint(null);
        setHourIndex(0);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [handlePlan]);

  const isSimulatedWeather = result?.meta?.weather_source && result.meta.weather_source !== "open-meteo";
  const nonSimulatedWarnings = useMemo(
    () =>
      (result?.warnings || []).filter((w) => {
        const lower = w.toLowerCase();
        return (
          !lower.includes("simulated") &&
          !lower.includes("more than 48 hours") &&
          !lower.includes("more than 14 days") &&
          !lower.includes("more than 24 hours in the past") &&
          !lower.includes("load weight is 0 lb")
        );
      }),
    [result]
  );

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
            syncedValues={formSyncValues}
            onClearError={() => setError(null)}
            onSubmit={(payload) => handlePlan(payload, { pushHistory: true })}
            loading={loading}
            error={error}
          />

          {isSimulatedWeather && (
            <Alert severity="error" variant="filled" sx={{ fontSize: 12.5 }}>
              <AlertTitle sx={{ fontWeight: 700, fontSize: 13 }}>
                Live Weather Unavailable — Simulated Data
              </AlertTitle>
              Open-Meteo could not be reached. Do <strong>not</strong> use these risk levels,
              load-rule alerts, or recommendations for real dispatch decisions. Retry shortly.
            </Alert>
          )}

          {nonSimulatedWarnings.length > 0 && (
            <Alert severity="warning" sx={{ fontSize: 12 }}>
              {nonSimulatedWarnings.map((w, i) => (
                <Typography key={i} variant="caption" sx={{ display: "block", lineHeight: 1.4 }}>
                  {w}
                </Typography>
              ))}
            </Alert>
          )}

          {loading && (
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
              <Stack direction="row" alignItems="center" justifyContent="space-between" mb={0.75}>
                <Typography variant="overline" sx={{ fontWeight: 700, color: "text.secondary", lineHeight: 1.2 }}>
                  Route Comparison
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Every {result.sampling_interval_miles} mi
                </Typography>
              </Stack>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap mb={1.25}>
                <Box
                  component="span"
                  sx={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    px: 0.9,
                    py: 0.25,
                    borderRadius: 999,
                    bgcolor: result.meta?.routing_source === "osrm" ? "#e0f2fe" : "#fef3c7",
                    color: result.meta?.routing_source === "osrm" ? "#0369a1" : "#92400e",
                  }}
                >
                  {result.meta?.routing_source === "osrm" ? "OSRM Live" : "Routing Fallback"}
                </Box>
                <Box
                  component="span"
                  sx={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    px: 0.9,
                    py: 0.25,
                    borderRadius: 999,
                    bgcolor: result.meta?.weather_source === "open-meteo" ? "#dcfce7" : "#fee2e2",
                    color: result.meta?.weather_source === "open-meteo" ? "#15803d" : "#991b1b",
                  }}
                >
                  {result.meta?.weather_source === "open-meteo"
                    ? "Open-Meteo Live"
                    : "Simulated Weather"}
                </Box>
                {typeof result.meta?.timing_ms === "number" && (
                  <Box
                    component="span"
                    sx={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      px: 0.9,
                      py: 0.25,
                      borderRadius: 999,
                      bgcolor: "#eef3f5",
                      color: "text.secondary",
                    }}
                  >
                    {(result.meta.timing_ms / 1000).toFixed(2)}s
                  </Box>
                )}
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
