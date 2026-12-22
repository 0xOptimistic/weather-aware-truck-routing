import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { Box, Button, Divider, Paper, Stack, Typography } from "@mui/material";
import FitScreenIcon from "@mui/icons-material/FitScreen";
import LayersIcon from "@mui/icons-material/Layers";
import HeatmapLayer from "./HeatmapLayer";
import ForecastSlider from "./ForecastSlider";
import { RISK_COLORS, ROUTE_COLORS, formatDuration, formatEta } from "./riskColors";

function interpolateTruckPosition(route, hourOffset) {
  const cps = route?.checkpoints;
  if (!cps?.length) return null;

  const totalHours = Math.max(0.01, route.duration_seconds / 3600);
  if (hourOffset <= 0) {
    return {
      lat: cps[0].lat,
      lon: cps[0].lon,
      arrived: false,
      checkpoint: cps[0],
      mile: cps[0].mile,
    };
  }
  if (hourOffset >= totalHours) {
    const last = cps[cps.length - 1];
    return {
      lat: last.lat,
      lon: last.lon,
      arrived: true,
      checkpoint: last,
      mile: last.mile,
    };
  }

  for (let i = 0; i < cps.length - 1; i += 1) {
    const a = cps[i];
    const b = cps[i + 1];
    if (hourOffset >= a.eta_hours_from_start && hourOffset <= b.eta_hours_from_start) {
      const span = Math.max(1e-6, b.eta_hours_from_start - a.eta_hours_from_start);
      const t = (hourOffset - a.eta_hours_from_start) / span;
      const nearest = t < 0.5 ? a : b;
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        arrived: false,
        checkpoint: nearest,
        mile: +(a.mile + (b.mile - a.mile) * t).toFixed(0),
      };
    }
  }

  const last = cps[cps.length - 1];
  return {
    lat: last.lat,
    lon: last.lon,
    arrived: hourOffset >= totalHours,
    checkpoint: last,
    mile: last.mile,
  };
}

function segmentPolylineCoords(route, cpA, cpB) {
  const coords = route.coordinates || [];
  if (!coords.length) return [[cpA.lat, cpA.lon], [cpB.lat, cpB.lon]];

  const findNearestIdx = (lat, lon, startIdx) => {
    let bestIdx = startIdx;
    let bestDist = Infinity;
    for (let i = startIdx; i < coords.length; i += 1) {
      const dLat = coords[i][0] - lat;
      const dLon = coords[i][1] - lon;
      const d2 = dLat * dLat + dLon * dLon;
      if (d2 < bestDist) {
        bestDist = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const iA = findNearestIdx(cpA.lat, cpA.lon, 0);
  const iB = findNearestIdx(cpB.lat, cpB.lon, iA);
  if (iB <= iA) return [[cpA.lat, cpA.lon], [cpB.lat, cpB.lon]];
  return [[cpA.lat, cpA.lon], ...coords.slice(iA + 1, iB), [cpB.lat, cpB.lon]];
}

const LAYER_LEGENDS = {
  risk: {
    label: "Combined Risk",
    gradient: "linear-gradient(90deg, #22c55e 0%, #f59e0b 33%, #ea580c 60%, #dc2626 80%, #6b21a8 100%)",
    min: "Low",
    max: "No Travel",
  },
  wind: {
    label: "Wind Speed",
    gradient: "linear-gradient(90deg, #14b8a6 0%, #f59e0b 45%, #dc2626 78%, #6b21a8 100%)",
    min: "0 mph",
    max: "60+ mph",
  },
  rain: {
    label: "Rainfall Rate",
    gradient: "linear-gradient(90deg, rgba(56,189,248,0.25) 0%, #38bdf8 30%, #2563eb 70%, #1d4ed8 100%)",
    min: "0 in/hr",
    max: "1.0+ in/hr",
  },
  snow: {
    label: "Snowfall Rate",
    gradient: "linear-gradient(90deg, rgba(186,230,253,0.3) 0%, #7dd3fc 35%, #6366f1 75%, #4f46e5 100%)",
    min: "0 in/hr",
    max: "3.0+ in/hr",
  },
};

function getFitBoundsOptions() {
  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 900;
  if (isDesktop) {
    return {
      paddingTopLeft: [64, 72],
      paddingBottomRight: [215, 152],
      maxZoom: 11,
    };
  }
  return {
    paddingTopLeft: [40, 60],
    paddingBottomRight: [40, 178],
    maxZoom: 11,
  };
}

export default function MapView({
  result,
  selectedRouteId,
  onSelectRoute,
  focusedCheckpoint,
  hourIndex,
  playing,
  onTogglePlay,
  onChangeHour,
  activeLayer,
  onChangeLayer,
  heatmapVisible,
  onToggleHeatmap,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const vectorGroupRef = useRef(null);
  const truckMarkerRef = useRef(null);
  const checkpointMarkersRef = useRef(new Map());
  const corridorBoundsRef = useRef(null);
  const [mapReady, setMapReady] = useState(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const onSelectRouteRef = useRef(onSelectRoute);
  onSelectRouteRef.current = onSelectRoute;

  const selectedRoute = useMemo(() => {
    if (!result?.routes?.length) return null;
    return result.routes.find((r) => r.id === selectedRouteId) || result.routes[0];
  }, [result, selectedRouteId]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [39.5, -96.5],
      zoom: 5,
      zoomControl: true,
    });

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    vectorGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    setMapReady(map);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      vectorGroupRef.current = null;
      truckMarkerRef.current = null;
      checkpointMarkersRef.current.clear();
      setMapReady(null);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !result?.routes?.length) return;
    const bounds = L.latLngBounds([]);
    result.routes.forEach((r) => r.coordinates.forEach((pt) => bounds.extend(pt)));
    if (!bounds.isValid()) return;

    corridorBoundsRef.current = bounds;
    const fit = () => {
      map.invalidateSize({ animate: false });
      map.fitBounds(bounds, getFitBoundsOptions());
    };
    const rafId = requestAnimationFrame(fit);
    const timerId = setTimeout(fit, 140);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
    };
  }, [result]);

  useEffect(() => {
    const map = mapRef.current;
    const group = vectorGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    checkpointMarkersRef.current.clear();
    if (!result?.routes?.length) return;

    const sortedForDraw = [...result.routes].sort((a, b) =>
      a.id === selectedRouteId ? 1 : b.id === selectedRouteId ? -1 : 0
    );

    sortedForDraw.forEach((route) => {
      const origIndex = result.routes.findIndex((r) => r.id === route.id);
      const color = ROUTE_COLORS[origIndex % ROUTE_COLORS.length];
      const isSelected = route.id === selectedRouteId;

      if (!isSelected) {
        const line = L.polyline(route.coordinates, {
          color,
          weight: 4,
          opacity: 0.55,
          dashArray: "7 7",
        }).addTo(group);

        line.bindTooltip(
          `<strong>${route.label}</strong> · ${route.summary || "Alternate"}<br/>${route.distance_miles} mi · ${formatDuration(route.duration_seconds)} · Peak: ${route.risk_summary.max_risk_level}<br/><em>Click to inspect</em>`,
          { sticky: true, direction: "top" }
        );
        line.on("click", () => onSelectRouteRef.current(route.id));
        return;
      }

      L.polyline(route.coordinates, {
        color: "#0f2930",
        weight: 8,
        opacity: 0.34,
        lineJoin: "round",
        lineCap: "round",
        interactive: false,
      }).addTo(group);

      const cps = route.checkpoints || [];
      for (let i = 0; i < cps.length - 1; i += 1) {
        const cpA = cps[i];
        const cpB = cps[i + 1];
        const worstRisk =
          cpA.risk.score >= cpB.risk.score ? cpA.risk.level : cpB.risk.level;
        const segCoords = segmentPolylineCoords(route, cpA, cpB);
        L.polyline(segCoords, {
          color: RISK_COLORS[worstRisk] || RISK_COLORS.Low,
          weight: 5,
          opacity: 0.96,
          lineJoin: "round",
          lineCap: "round",
          interactive: false,
        }).addTo(group);
      }

      cps.forEach((cp) => {
        const riskColor = RISK_COLORS[cp.risk.level] || RISK_COLORS.Low;
        const isElevated = cp.risk.score >= 2;
        const marker = L.circleMarker([cp.lat, cp.lon], {
          radius: isElevated ? 7.5 : 5.5,
          fillColor: riskColor,
          color: "#ffffff",
          weight: 1.8,
          fillOpacity: 0.98,
        }).addTo(group);
        marker.bringToFront();

        const condText = cp.weather.condition
          ? `<div style="color:#0c4d5a;font-weight:600;margin-bottom:3px;">${cp.weather.condition} · ${cp.weather.temp_f}°F</div>`
          : "";
        const loadNote = cp.risk.load_rule_applied
          ? `<div style="margin-top:5px;color:#991b1b;font-weight:600;font-size:11px;">⚠ ${cp.risk.load_rule_applied}</div>`
          : "";

        marker.bindPopup(
          `
          <div style="font-family:Inter,sans-serif;font-size:12px;min-width:205px;line-height:1.45;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:3px;">
              <strong>${route.label} · Mile ${cp.mile}</strong>
              <span style="background:${riskColor};color:#fff;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700;">${cp.risk.level}</span>
            </div>
            <div style="color:#4a636c;margin-bottom:3px;">ETA: ${formatEta(cp.eta)}</div>
            ${condText}
            <div>Wind: <strong>${cp.weather.wind_mph} mph</strong> (${cp.risk.wind_risk})</div>
            <div>Rain: <strong>${cp.weather.rain_in_hr} in/hr</strong> (${cp.risk.rain_risk})</div>
            <div>Snow: <strong>${cp.weather.snow_in_hr} in/hr</strong> (${cp.risk.snow_risk})</div>
            ${loadNote}
          </div>
        `,
          { maxWidth: 280, autoPan: true, closeButton: true }
        );
        checkpointMarkersRef.current.set(`${route.id}:${cp.index}`, marker);
      });
    });

    if (result.origin) {
      L.circleMarker([result.origin.lat, result.origin.lon], {
        radius: 8,
        fillColor: "#07333d",
        color: "#ffffff",
        weight: 2.5,
        fillOpacity: 1,
      })
        .bindTooltip(`Origin: ${result.origin.display_name}`, { direction: "top" })
        .addTo(group);
    }
    if (result.destination) {
      L.circleMarker([result.destination.lat, result.destination.lon], {
        radius: 8,
        fillColor: "#e04f5f",
        color: "#ffffff",
        weight: 2.5,
        fillOpacity: 1,
      })
        .bindTooltip(`Destination: ${result.destination.display_name}`, { direction: "top" })
        .addTo(group);
    }
  }, [result, selectedRouteId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selectedRoute) {
      if (truckMarkerRef.current) {
        truckMarkerRef.current.remove();
        truckMarkerRef.current = null;
      }
      return;
    }

    const pos = interpolateTruckPosition(selectedRoute, hourIndex);
    if (!pos) return;

    const badgeText = pos.arrived ? "Arrived" : `Mi ${pos.mile}`;
    const icon = L.divIcon({
      className: "truck-marker-wrap",
      html: `<div class="truck-marker ${pos.arrived ? "arrived" : ""}" aria-label="Estimated truck position">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 17h4V5H2v12h3"/>
          <path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5"/>
          <circle cx="7.5" cy="17.5" r="2.5"/>
          <circle cx="17.5" cy="17.5" r="2.5"/>
        </svg>
        <span>${badgeText}</span>
      </div>`,
      iconSize: [74, 28],
      iconAnchor: [37, 34],
    });

    if (!truckMarkerRef.current) {
      truckMarkerRef.current = L.marker([pos.lat, pos.lon], {
        icon,
        zIndexOffset: 1000,
      }).addTo(map);
    } else {
      truckMarkerRef.current.setLatLng([pos.lat, pos.lon]);
      truckMarkerRef.current.setIcon(icon);
    }

    const cp = pos.checkpoint;
    truckMarkerRef.current.bindTooltip(
      pos.arrived
        ? `Arrived at destination · ${selectedRoute.label}`
        : `Est. position at +${hourIndex}h · Mile ${pos.mile} · ${cp.risk.level} risk`,
      { direction: "top", offset: [0, -14] }
    );
  }, [selectedRoute, hourIndex]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedCheckpoint) return;
    map.closePopup();
    map.flyTo([focusedCheckpoint.lat, focusedCheckpoint.lon], Math.max(map.getZoom(), 8), {
      duration: 0.45,
    });
    if (selectedRoute) {
      const marker = checkpointMarkersRef.current.get(
        `${selectedRoute.id}:${focusedCheckpoint.index}`
      );
      if (marker) {
        marker.openPopup();
      }
    }
  }, [focusedCheckpoint, selectedRoute]);

  const handleFitCorridor = () => {
    const map = mapRef.current;
    if (map && corridorBoundsRef.current?.isValid()) {
      map.invalidateSize({ animate: false });
      map.fitBounds(corridorBoundsRef.current, getFitBoundsOptions());
    }
  };

  const maxHour = Math.max(0, (result?.heatmap?.frames?.length || 1) - 1);
  const activeLegend = LAYER_LEGENDS[activeLayer] || LAYER_LEGENDS.risk;

  return (
    <Box
      aria-label="Interactive freight route map"
      sx={{ position: "relative", minWidth: 0, minHeight: 0, height: "100%", bgcolor: "#dfe7ea" }}
    >
      <div ref={containerRef} className="leaflet-map-container" />

      {mapReady && result?.heatmap && (
        <HeatmapLayer
          map={mapReady}
          heatmap={result.heatmap}
          routes={result.routes}
          hourIndex={hourIndex}
          activeLayer={activeLayer}
          visible={heatmapVisible}
        />
      )}

      {result?.meta?.weather_source && result.meta.weather_source !== "open-meteo" && (
        <Paper
          role="alert"
          elevation={4}
          sx={{
            position: "absolute",
            top: 56,
            left: "50%",
            transform: "translateX(-50%)",
            bgcolor: "#b91c1c",
            color: "#ffffff",
            px: 1.75,
            py: 0.65,
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            whiteSpace: "nowrap",
            zIndex: 520,
          }}
        >
          ⚠ Simulated Weather — Do not use for dispatch
        </Paper>
      )}

      {result && (
        <Stack
          direction="row"
          spacing={0.75}
          sx={{
            position: "absolute",
            top: { xs: "auto", md: 12 },
            bottom: { xs: 152, md: "auto" },
            left: { xs: 12, md: 54 },
            zIndex: 500,
          }}
        >
          <Button
            id="fit-corridor-btn"
            variant="contained"
            size="small"
            startIcon={<FitScreenIcon fontSize="small" />}
            onClick={handleFitCorridor}
            title="Fit all 3 routes in view"
            sx={{
              borderRadius: 999,
              bgcolor: "rgba(255, 255, 255, 0.95)",
              color: "text.primary",
              border: "1px solid",
              borderColor: "#b8c9d0",
              "&:hover": { bgcolor: "#ffffff", borderColor: "primary.light" },
            }}
          >
            Fit Corridor
          </Button>
          <Button
            id="toggle-heatmap-btn"
            variant={heatmapVisible ? "contained" : "outlined"}
            size="small"
            startIcon={<LayersIcon fontSize="small" />}
            onClick={onToggleHeatmap}
            aria-pressed={heatmapVisible}
            sx={{
              borderRadius: 999,
              bgcolor: heatmapVisible ? "primary.main" : "rgba(255, 255, 255, 0.95)",
              color: heatmapVisible ? "#ffffff" : "text.primary",
              borderColor: heatmapVisible ? "primary.main" : "#b8c9d0",
              "&:hover": {
                bgcolor: heatmapVisible ? "primary.light" : "#ffffff",
              },
            }}
          >
            Heatmap: {heatmapVisible ? "On" : "Off"}
          </Button>
        </Stack>
      )}

      <Button
        id="toggle-legend-btn"
        variant="contained"
        size="small"
        onClick={() => setLegendOpen((open) => !open)}
        aria-expanded={legendOpen}
        sx={{
          display: { xs: "inline-flex", md: "none" },
          position: "absolute",
          top: 12,
          right: 12,
          zIndex: 510,
          borderRadius: 999,
          bgcolor: legendOpen ? "primary.main" : "rgba(255, 255, 255, 0.95)",
          color: legendOpen ? "#ffffff" : "text.primary",
          border: "1px solid",
          borderColor: legendOpen ? "primary.main" : "#b8c9d0",
          px: 1.5,
          "&:hover": { bgcolor: legendOpen ? "primary.light" : "#ffffff" },
        }}
      >
        {legendOpen ? "Hide Legend" : "Legend"}
      </Button>

      <Paper
        elevation={3}
        aria-label="Risk and heatmap legend"
        sx={{
          display: { xs: legendOpen ? "block" : "none", md: "block" },
          position: "absolute",
          top: { xs: 50, md: 14 },
          right: { xs: 12, md: 14 },
          p: 1.5,
          minWidth: 162,
          borderRadius: 2.5,
          bgcolor: "rgba(255, 255, 255, 0.94)",
          backdropFilter: "blur(8px)",
          border: "1px solid",
          borderColor: "divider",
          zIndex: 500,
        }}
      >
        <Typography variant="caption" fontWeight={700} sx={{ display: "block", mb: 0.75 }}>
          Checkpoint &amp; Segment Risk
        </Typography>
        <Stack spacing={0.5}>
          {Object.entries(RISK_COLORS).map(([label, color]) => (
            <Stack key={label} direction="row" alignItems="center" spacing={1}>
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: color }} />
              <Typography variant="caption" color="text.secondary">
                {label}
              </Typography>
            </Stack>
          ))}
        </Stack>

        {result?.heatmap && heatmapVisible && (
          <>
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ display: "block", mb: 0.6 }}>
              {activeLegend.label} Heatmap
            </Typography>
            <Box
              aria-hidden="true"
              sx={{
                height: 8,
                borderRadius: 999,
                background: activeLegend.gradient,
                border: "1px solid rgba(7, 51, 61, 0.12)",
              }}
            />
            <Stack direction="row" justifyContent="space-between" mt={0.4}>
              <Typography variant="caption" sx={{ fontSize: 10, color: "text.secondary" }}>
                {activeLegend.min}
              </Typography>
              <Typography variant="caption" sx={{ fontSize: 10, color: "text.secondary" }}>
                {activeLegend.max}
              </Typography>
            </Stack>
          </>
        )}
      </Paper>

      {!result && (
        <Paper
          elevation={4}
          sx={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            p: 3,
            maxWidth: 340,
            textAlign: "center",
            borderRadius: 3,
            bgcolor: "rgba(255, 255, 255, 0.95)",
            border: "1px solid",
            borderColor: "divider",
            zIndex: 450,
          }}
        >
          <Typography variant="subtitle1" fontWeight={700} color="primary.main" mb={0.75}>
            Plan a weather-safe corridor
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.5 }}>
            Enter an origin, destination, departure time, and load weight to compare 3 route
            options with ETA-matched weather risk and a 0–48h corridor heatmap.
          </Typography>
        </Paper>
      )}

      {result?.heatmap?.frames?.length > 0 && (
        <ForecastSlider
          hourIndex={hourIndex}
          maxHour={maxHour}
          times={result.heatmap.times}
          playing={playing}
          onTogglePlay={onTogglePlay}
          onChangeHour={onChangeHour}
          activeLayer={activeLayer}
          onChangeLayer={onChangeLayer}
          selectedRouteDurationHours={
            selectedRoute ? Math.round(selectedRoute.duration_seconds / 3600) : null
          }
        />
      )}
    </Box>
  );
}
