import { Chip } from "@mui/material";

const RISK_STYLES = {
  Low: { bgcolor: "#dcfce7", color: "#15803d" },
  Moderate: { bgcolor: "#fef3c7", color: "#b45309" },
  High: { bgcolor: "#ffedd5", color: "#c2410c" },
  Severe: { bgcolor: "#fee2e2", color: "#b91c1c" },
  "No Travel": { bgcolor: "#f3e8ff", color: "#581c87" },
};

export default function RiskBadge({ level }) {
  const colors = RISK_STYLES[level] || RISK_STYLES.Low;
  return (
    <Chip
      size="small"
      label={level}
      sx={{
        height: 22,
        fontSize: 11,
        fontWeight: 700,
        bgcolor: colors.bgcolor,
        color: colors.color,
        "& .MuiChip-label": { px: 1 },
      }}
    />
  );
}
