import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import HeatmapLayer from "./HeatmapLayer";
import ForecastSlider from "./ForecastSlider";
import { RISK_COLORS, ROUTE_COLORS, formatEta } from "./riskColors";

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
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const vectorGroupRef = useRef(null);
  const [mapReady, setMapReady] = useState(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [39.5, -96.5],
      zoom: 5,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      maxZoom: 18,
    }).addTo(map);

    vectorGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    setMapReady(map);

    return () => {
      map.remove();
      mapRef.current = null;
      vectorGroupRef.current = null;
      setMapReady(null);
    };
  }, []);

  // Draw route polylines, origin/destination markers, and risk checkpoints.
  useEffect(() => {
    const map = mapRef.current;
    const group = vectorGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (!result?.routes?.length) return;

    const bounds = L.latLngBounds([]);

    // Draw non-selected routes first so the selected route sits on top.
    const sortedForDraw = [...result.routes].sort((a, b) =>
      a.id === selectedRouteId ? 1 : b.id === selectedRouteId ? -1 : 0
    );

    sortedForDraw.forEach((route) => {
      const origIndex = result.routes.findIndex((r) => r.id === route.id);
      const color = ROUTE_COLORS[origIndex % ROUTE_COLORS.length];
      const isSelected = route.id === selectedRouteId;

      const line = L.polyline(route.coordinates, {
        color,
        weight: isSelected ? 6 : 4,
        opacity: isSelected ? 0.95 : 0.48,
        dashArray: isSelected ? null : "7 7",
      }).addTo(group);

      line.on("click", () => onSelectRoute(route.id));
      route.coordinates.forEach((pt) => bounds.extend(pt));

      if (isSelected) {
        route.checkpoints.forEach((cp) => {
          const riskColor = RISK_COLORS[cp.risk.level] || RISK_COLORS.Low;
          const isElevated = cp.risk.score >= 2;
          const marker = L.circleMarker([cp.lat, cp.lon], {
            radius: isElevated ? 7 : 5,
            fillColor: riskColor,
            color: "#ffffff",
            weight: 1.8,
            fillOpacity: 0.95,
          }).addTo(group);

          const loadNote = cp.risk.load_rule_applied
            ? `<div style="margin-top:5px;color:#991b1b;font-weight:600;font-size:11px;">⚠ ${cp.risk.load_rule_applied}</div>`
            : "";

          marker.bindPopup(`
            <div style="font-family:Inter,sans-serif;font-size:12px;min-width:190px;line-height:1.45;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                <strong>${route.label} · Mile ${cp.mile}</strong>
                <span style="background:${riskColor};color:#fff;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700;">${cp.risk.level}</span>
              </div>
              <div style="color:#4a636c;margin-bottom:5px;">ETA: ${formatEta(cp.eta)}</div>
              <div>Wind: <strong>${cp.weather.wind_mph} mph</strong> (${cp.risk.wind_risk})</div>
              <div>Rain: <strong>${cp.weather.rain_in_hr} in/hr</strong> (${cp.risk.rain_risk})</div>
              <div>Snow: <strong>${cp.weather.snow_in_hr} in/hr</strong> (${cp.risk.snow_risk})</div>
              ${loadNote}
            </div>
          `);
        });
      }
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

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [50, 80] });
    }
  }, [result, selectedRouteId, onSelectRoute]);

  // Pan smoothly when clicking a checkpoint row in the sidebar.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedCheckpoint) return;
    map.flyTo([focusedCheckpoint.lat, focusedCheckpoint.lon], Math.max(map.getZoom(), 8), {
      duration: 0.55,
    });
  }, [focusedCheckpoint]);

  const maxHour = Math.max(0, (result?.heatmap?.frames?.length || 1) - 1);

  return (
    <div className="map-pane">
      <div ref={containerRef} className="leaflet-map-container" />

      {mapReady && result?.heatmap && (
        <HeatmapLayer
          map={mapReady}
          heatmap={result.heatmap}
          hourIndex={hourIndex}
          activeLayer={activeLayer}
        />
      )}

      <div className="map-legend" aria-label="Risk legend">
        <div className="legend-title">Checkpoint Risk</div>
        <div className="legend-items">
          {Object.entries(RISK_COLORS).map(([label, color]) => (
            <div key={label} className="legend-item">
              <span className="legend-dot" style={{ background: color }} />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {!result && (
        <div className="empty-map-note">
          <h2>Plan a weather-safe corridor</h2>
          <p>
            Enter an origin, destination, departure time, and load weight to compare 3 route
            options with ETA-matched weather risk and a 0–48h heatmap.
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
