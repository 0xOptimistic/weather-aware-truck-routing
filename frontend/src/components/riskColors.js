export const RISK_COLORS = {
  Low: "#15803d",
  Moderate: "#d97706",
  High: "#ea580c",
  Severe: "#dc2626",
  "No Travel": "#6b21a8",
};

export const ROUTE_COLORS = ["#0c4d5a", "#2563eb", "#7c3aed"];

export function riskClassName(level) {
  switch (level) {
    case "Moderate":
      return "risk-moderate";
    case "High":
      return "risk-high";
    case "Severe":
      return "risk-severe";
    case "No Travel":
      return "risk-no-travel";
    default:
      return "risk-low";
  }
}

export function formatDuration(seconds) {
  const totalMins = Math.round((Number(seconds) || 0) / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs <= 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function getLocalTimeZoneLabel() {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(
      new Date()
    );
    return parts.find((p) => p.type === "timeZoneName")?.value || "Local";
  } catch {
    return "Local";
  }
}

export function formatEta(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}
