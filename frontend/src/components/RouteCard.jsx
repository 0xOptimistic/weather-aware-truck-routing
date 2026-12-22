import RiskBadge from "./RiskBadge";
import { RISK_COLORS, ROUTE_COLORS, formatDuration, formatEta } from "./riskColors";

export default function RouteCard({ route, colorIndex, selected, onSelect }) {
  const s = route.risk_summary;
  const totalMi = Math.max(route.distance_miles, 0.1);
  const swatch = ROUTE_COLORS[colorIndex % ROUTE_COLORS.length];
  const isDelayAdvised = s.no_travel_miles > 0 && route.is_recommended;
  const badgeLabel = route.recommendation_badge || (route.is_recommended ? "Recommended" : null);

  const segments = [
    { key: "Low", miles: s.low_miles },
    { key: "Moderate", miles: s.moderate_miles },
    { key: "High", miles: s.high_miles },
    { key: "Severe", miles: s.severe_miles },
    { key: "No Travel", miles: s.no_travel_miles },
  ];

  return (
    <article
      className={`route-card ${selected ? "selected" : ""}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="route-card-top">
        <div className="route-card-title">
          <span className="route-swatch" style={{ background: swatch }} aria-hidden="true" />
          <span>{route.label}</span>
          {badgeLabel && (
            <span className={`rec-tag ${isDelayAdvised ? "delay" : ""}`}>{badgeLabel}</span>
          )}
        </div>
        <RiskBadge level={s.max_risk_level} />
      </div>

      {route.summary && <div className="route-corridor-sub">{route.summary}</div>}

      {route.recommendation_reason && (
        <p className="route-reason">{route.recommendation_reason}</p>
      )}

      <div className="route-metrics">
        <div className="metric-box">
          <span className="metric-label">Distance</span>
          <span className="metric-val">{route.distance_miles} mi</span>
        </div>
        <div className="metric-box">
          <span className="metric-label">Drive Time</span>
          <span className="metric-val">{formatDuration(route.duration_seconds)}</span>
        </div>
        <div className="metric-box">
          <span className="metric-label">Avg Risk</span>
          <span className="metric-val">{s.average_risk_score.toFixed(2)}</span>
        </div>
      </div>

      <div className="risk-bar" aria-label="Risk mileage breakdown">
        {segments.map((seg) =>
          seg.miles > 0 ? (
            <div
              key={seg.key}
              title={`${seg.key}: ${seg.miles} mi`}
              style={{
                width: `${(seg.miles / totalMi) * 100}%`,
                background: RISK_COLORS[seg.key],
              }}
            />
          ) : null
        )}
      </div>

      <div className="risk-breakdown">
        <span>ETA: {formatEta(route.eta)}</span>
        {s.no_travel_miles > 0 && (
          <strong style={{ color: RISK_COLORS["No Travel"] }}>
            {s.no_travel_miles} mi No Travel
          </strong>
        )}
        {s.severe_miles > 0 && (
          <strong style={{ color: RISK_COLORS.Severe }}>{s.severe_miles} mi Severe</strong>
        )}
        {s.high_miles > 0 && (
          <span style={{ color: RISK_COLORS.High }}>{s.high_miles} mi High</span>
        )}
        {s.load_escalations > 0 && (
          <span>
            {s.load_escalations} load-rule alert{s.load_escalations > 1 ? "s" : ""}
          </span>
        )}
      </div>
    </article>
  );
}
