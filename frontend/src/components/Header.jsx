import { CloudLightning, Info, Radio } from "lucide-react";

export default function Header({ meta, onOpenRules }) {
  const weatherSource = meta?.weather_source;
  const routingSource = meta?.routing_source;

  return (
    <header className="app-header">
      <div className="brand-group">
        <div className="brand-dots" aria-hidden="true">
          <span className="dot-lg" />
          <span className="dot-sm" />
          <span className="dot-sm" />
        </div>
        <h1 className="brand-title">spotter</h1>
        <span className="brand-subtitle">Weather-Aware Truck Routing</span>
      </div>

      <div className="header-meta">
        {routingSource && (
          <span className={`meta-pill ${routingSource !== "osrm" ? "warn" : ""}`}>
            <Radio size={12} aria-hidden="true" />
            Routing: {routingSource === "osrm" ? "OSRM Live" : "Simulated Fallback"}
          </span>
        )}
        {weatherSource && (
          <span className={`meta-pill ${weatherSource !== "open-meteo" ? "warn" : ""}`}>
            <CloudLightning size={12} aria-hidden="true" />
            Weather: {weatherSource === "open-meteo" ? "Open-Meteo Live" : "Simulated Fallback"}
          </span>
        )}
        {typeof meta?.timing_ms === "number" && (
          <span className="meta-pill hide-sm" title="End-to-end API response time">
            {(meta.timing_ms / 1000).toFixed(2)}s
          </span>
        )}
        <button
          id="open-rules-btn"
          type="button"
          className="header-action-btn"
          onClick={onOpenRules}
        >
          <Info size={13} aria-hidden="true" />
          Risk Rules
        </button>
      </div>
    </header>
  );
}
