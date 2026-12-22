import { useEffect, useRef } from "react";
import { X } from "lucide-react";

const THRESHOLDS = [
  { metric: "Wind Speed", low: "< 25 mph", mod: "25–34", high: "35–44", severe: "45–54", noTravel: "≥ 55 mph" },
  { metric: "Rainfall Rate", low: "< 0.10 in/hr", mod: "0.10–0.25", high: "0.25–0.50", severe: "0.50–1.00", noTravel: "> 1.00" },
  { metric: "Snowfall Rate", low: "< 0.5 in/hr", mod: "0.5–1.0", high: "1.0–2.0", severe: "2.0–3.0", noTravel: "> 3.0" },
];

export default function RulesModal({ open, onClose }) {
  const closeBtnRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement;
    closeBtnRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-modal-title"
      >
        <div className="modal-header">
          <h2 id="rules-modal-title">Weather Risk &amp; Load-Weight Rules</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close risk rules modal"
          >
            <X size={18} />
          </button>
        </div>

        <p className="modal-lead">
          Each checkpoint along all 3 routes is evaluated at the truck&apos;s estimated arrival
          time (ETA) using Open-Meteo hourly forecasts. Overall risk equals the highest tier
          triggered by wind (after load rules), rain, or snow.
        </p>

        <div className="rules-table-wrap">
          <table className="rules-table">
            <thead>
              <tr>
                <th>Condition</th>
                <th><span className="risk-badge risk-low">Low (0)</span></th>
                <th><span className="risk-badge risk-moderate">Mod (1)</span></th>
                <th><span className="risk-badge risk-high">High (2)</span></th>
                <th><span className="risk-badge risk-severe">Severe (3)</span></th>
                <th><span className="risk-badge risk-no-travel">No Travel (4)</span></th>
              </tr>
            </thead>
            <tbody>
              {THRESHOLDS.map((row) => (
                <tr key={row.metric}>
                  <td><strong>{row.metric}</strong></td>
                  <td>{row.low}</td>
                  <td>{row.mod}</td>
                  <td>{row.high}</td>
                  <td>{row.severe}</td>
                  <td>{row.noTravel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rules-grid">
          <div className="rules-box">
            <h3>Load-Weight Wind Overrides</h3>
            <ul>
              <li><strong>≥ 55 mph</strong> → <strong>No Travel</strong> (any load weight)</li>
              <li><strong>45–54 mph</strong> + <strong>&gt; 30,000 lb</strong> → <strong>No Travel</strong></li>
              <li><strong>35–44 mph</strong> + <strong>&gt; 40,000 lb</strong> → <strong>Severe</strong></li>
            </ul>
          </div>

          <div className="rules-box">
            <h3>Recommendation Priority</h3>
            <ol>
              <li>Fewest <strong>No Travel</strong> miles</li>
              <li>Fewest <strong>Severe</strong> miles</li>
              <li>Fewest <strong>High</strong> miles</li>
              <li>Lowest weighted average risk score</li>
              <li>Shortest total travel time</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
