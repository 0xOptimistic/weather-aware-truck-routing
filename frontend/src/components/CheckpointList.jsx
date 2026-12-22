import RiskBadge from "./RiskBadge";
import { formatEta } from "./riskColors";

export default function CheckpointList({ route, onFocusCheckpoint }) {
  if (!route) return null;

  return (
    <section className="section-card" aria-label="Route checkpoints">
      <h2 className="section-title">
        <span>{route.label} Checkpoints</span>
        <span style={{ fontWeight: 500, fontSize: 11 }}>{route.checkpoint_count} pts</span>
      </h2>
      <div className="checkpoint-scroll">
        {route.checkpoints.map((cp) => (
          <div
            key={`${route.id}-${cp.index}`}
            className="checkpoint-row"
            onClick={() => onFocusCheckpoint?.(cp)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onFocusCheckpoint?.(cp);
            }}
          >
            <div className="checkpoint-row-top">
              <strong>
                Mile {cp.mile} · {formatEta(cp.eta)}
              </strong>
              <RiskBadge level={cp.risk.level} />
            </div>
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
