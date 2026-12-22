import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { Layers, Maximize2 } from "lucide-react";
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

  // Match closest vertex indices monotonically for smooth road-following risk segments.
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
  const corridorBoundsRef = useRef(null);
  const [mapReady, setMapReady] = useState(null);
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

    return () => {
      map.remove();
      mapRef.current = null;
      vectorGroupRef.current = null;
      truckMarkerRef.current = null;
      setMapReady(null);
    };
  }, []);

  // Dedicated fitBounds effect ONLY when a new trip result loads (preserves pan/zoom when switching routes).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !result?.routes?.length) return;
    const bounds = L.latLngBounds([]);
    result.routes.forEach((r) => r.coordinates.forEach((pt) => bounds.extend(pt)));
    if (bounds.isValid()) {
      corridorBoundsRef.current = bounds;
      map.fitBounds(bounds, { padding: [55, 90] });
    }
  }, [result]);

  // Draw routes, risk-colored segments for selected route, and interactive checkpoint markers.
  useEffect(() => {
    const map = mapRef.current;
    const group = vectorGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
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

      // Dark subtle casing beneath selected route for contrast over any heatmap tint.
      L.polyline(route.coordinates, {
        color: "#0f2930",
        weight: 8,
        opacity: 0.34,
        lineJoin: "round",
        lineCap: "round",
      }).addTo(group);

      // Risk-colored checkpoint-to-checkpoint segments.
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
        }).addTo(group);
      }

      // Interactive checkpoint markers.
      cps.forEach((cp) => {
        const riskColor = RISK_COLORS[cp.risk.level] || RISK_COLORS.Low;
        const isElevated = cp.risk.score >= 2;
        const marker = L.circleMarker([cp.lat, cp.lon], {
          radius: isElevated ? 7 : 4.5,
          fillColor: riskColor,
          color: "#ffffff",
          weight: 1.8,
          fillOpacity: 0.98,
        }).addTo(group);

        const condText = cp.weather.condition
          ? `<div style="color:#0c4d5a;font-weight:600;margin-bottom:3px;">${cp.weather.condition} · ${cp.weather.temp_f}°F</div>`
          : "";
        const loadNote = cp.risk.load_rule_applied
          ? `<div style="margin-top:5px;color:#991b1b;font-weight:600;font-size:11px;">⚠ ${cp.risk.load_rule_applied}</div>`
          : "";

        marker.bindPopup(`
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
        `);
      });
    });

    // Origin & destination pins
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

  // Live truck position marker synced to the 0-48h forecast slider.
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

  // Pan smoothly when clicking a checkpoint row in the sidebar.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedCheckpoint) return;
    map.flyTo([focusedCheckpoint.lat, focusedCheckpoint.lon], Math.max(map.getZoom(), 8), {
      duration: 0.5,
    });
  }, [focusedCheckpoint]);

  const handleFitCorridor = () => {
    const map = mapRef.current;
    if (map && corridorBoundsRef.current?.isValid()) {
      map.fitBounds(corridorBoundsRef.current, { padding: [55, 90] });
    }
  };

  const maxHour = Math.max(0, (result?.heatmap?.frames?.length || 1) - 1);
  const activeLegend = LAYER_LEGENDS[activeLayer] || LAYER_LEGENDS.risk;

  return (
    <div className="map-pane" aria-label="Interactive freight route map">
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

      {result && (
        <div className="map-toolbar">
          <button
            id="fit-corridor-btn"
            type="button"
            className="map-tool-btn"
            onClick={handleFitCorridor}
            title="Fit all 3 routes in view"
          >
            <Maximize2 size={13} aria-hidden="true" />
            Fit Corridor
          </button>
          <button
            id="toggle-heatmap-btn"
            type="button"
            className={`map-tool-btn ${heatmapVisible ? "active" : ""}`}
            onClick={onToggleHeatmap}
            aria-pressed={heatmapVisible}
          >
            <Layers size={13} aria-hidden="true" />
            Heatmap: {heatmapVisible ? "On" : "Off"}
          </button>
        </div>
      )}

      <div className="map-legend" aria-label="Risk and heatmap legend">
        <div className="legend-title">Checkpoint &amp; Segment Risk</div>
        <div className="legend-items">
          {Object.entries(RISK_COLORS).map(([label, color]) => (
            <div key={label} className="legend-item">
              <span className="legend-dot" style={{ background: color }} />
              <span>{label}</span>
            </div>
          ))}
        </div>

        {result?.heatmap && heatmapVisible && (
          <div className="legend-gradient-wrap">
            <div className="legend-subtitle">{activeLegend.label} Heatmap</div>
            <div
              className="legend-gradient-bar"
              style={{ background: activeLegend.gradient }}
              aria-hidden="true"
            />
            <div className="legend-scale">
              <span>{activeLegend.min}</span>
              <span>{activeLegend.max}</span>
            </div>
          </div>
        )}
      </div>

      {!result && (
        <div className="empty-map-note">
          <h2>Plan a weather-safe corridor</h2>
          <p>
            Enter an origin, destination, departure time, and load weight to compare 3 route
            options with ETA-matched weather risk and a 0–48h corridor heatmap.
          </p>
        </div>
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
        />
      )}
    </div>
  );
}
