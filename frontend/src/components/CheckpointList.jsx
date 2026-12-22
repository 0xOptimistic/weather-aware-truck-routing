import RiskBadge from "./RiskBadge";
import { formatEta } from "./riskColors";

export default function CheckpointList({ route, requestedInterval, onFocusCheckpoint }) {
  if (!route) return null;
  const effectiveInterval = route.effective_interval_miles;
  const wasScaled =
    effectiveInterval && requestedInterval && effectiveInterval > requestedInterval;

  return (
    <section className="section-card" aria-label="Route checkpoints">
      <h2 className="section-title">
        <span>{route.label} Checkpoints</span>
        <span className="title-meta">{route.checkpoint_count} pts</span>
      </h2>
      {wasScaled && (
        <div className="interval-scale-note">
          Auto-scaled to every {effectiveInterval} mi to keep this long-haul request fast.
        </div>
      )}
      <div className="checkpoint-scroll">
        {route.checkpoints.map((cp) => (
          <div
            key={`${route.id}-${cp.index}`}
            className="checkpoint-row"
            onClick={() => onFocusCheckpoint?.(cp)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onFocusCheckpoint?.(cp);
              }
            }}
          >
            <div className="checkpoint-row-top">
              <strong>
                Mile {cp.mile} · {formatEta(cp.eta)}
              </strong>
              <RiskBadge level={cp.risk.level} />
            </div>
            {(cp.weather.condition || typeof cp.weather.temp_f === "number") && (
              <div className="checkpoint-cond">
                {cp.weather.condition || "Forecast"} · {cp.weather.temp_f}°F
              </div>
            )}
            <div className="checkpoint-stats">
              <span>Wind {cp.weather.wind_mph} mph</span>
              <span>Rain {cp.weather.rain_in_hr} in/hr</span>
              <span>Snow {cp.weather.snow_in_hr} in/hr</span>
            </div>
            {cp.risk.load_rule_applied && (
              <div className="load-rule-note">⚠ {cp.risk.load_rule_applied}</div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
