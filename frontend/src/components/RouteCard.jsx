import { Box, Card, CardActionArea, CardContent, Chip, Stack, Typography } from "@mui/material";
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
    <Card
      variant="outlined"
      sx={{
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? "primary.main" : "divider",
        bgcolor: selected ? "#f8fbfc" : "background.paper",
        boxShadow: selected ? "0 6px 18px rgba(7, 51, 61, 0.10)" : "none",
        transition: "border-color 0.15s ease, box-shadow 0.15s ease",
      }}
    >
      <CardActionArea onClick={onSelect} aria-pressed={selected}>
        <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} mb={0.5}>
            <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap" useFlexGap>
              <Box
                sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: swatch, flexShrink: 0 }}
                aria-hidden="true"
              />
              <Typography variant="subtitle2" fontWeight={700}>
                {route.label}
              </Typography>
              {badgeLabel && (
                <Chip
                  size="small"
                  label={badgeLabel}
                  sx={{
                    height: 19,
                    fontSize: 10,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.03em",
                    bgcolor: isDelayAdvised ? "#f3e8ff" : "#dcfce7",
                    color: isDelayAdvised ? "#581c87" : "#15803d",
                    "& .MuiChip-label": { px: 0.9 },
                  }}
                />
              )}
            </Stack>
            <RiskBadge level={s.max_risk_level} />
          </Stack>

          {route.summary && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
              {route.summary}
            </Typography>
          )}

          {route.recommendation_reason && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mb: 1, lineHeight: 1.4 }}
            >
              {route.recommendation_reason}
            </Typography>
          )}

          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 0.75,
              mb: 1,
            }}
          >
            {[
              { label: "Distance", val: `${route.distance_miles} mi` },
              { label: "Drive Time", val: formatDuration(route.duration_seconds) },
              { label: "Avg Risk", val: s.average_risk_score.toFixed(2) },
            ].map((m) => (
              <Box key={m.label} sx={{ bgcolor: "#eef3f5", borderRadius: 1.25, px: 1, py: 0.65 }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: "block",
                    fontSize: 9.5,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: "text.secondary",
                    lineHeight: 1.2,
                  }}
                >
                  {m.label}
                </Typography>
                <Typography variant="body2" fontWeight={700} sx={{ fontSize: 13 }}>
                  {m.val}
                </Typography>
              </Box>
            ))}
          </Box>

          <Box
            sx={{
              height: 7,
              borderRadius: 999,
              overflow: "hidden",
              display: "flex",
              bgcolor: "#eef3f5",
              mb: 0.9,
            }}
            aria-label="Risk mileage breakdown"
          >
            {segments.map((seg) =>
              seg.miles > 0 ? (
                <Box
                  key={seg.key}
                  title={`${seg.key}: ${seg.miles} mi`}
                  sx={{
                    width: `${(seg.miles / totalMi) * 100}%`,
                    bgcolor: RISK_COLORS[seg.key],
                  }}
                />
              ) : null
            )}
          </Box>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ fontSize: 11, color: "text.secondary" }}>
            <span>ETA: {formatEta(route.eta)}</span>
            {s.no_travel_miles > 0 && (
              <Box component="strong" sx={{ color: RISK_COLORS["No Travel"] }}>
                {s.no_travel_miles} mi No Travel
              </Box>
            )}
            {s.severe_miles > 0 && (
              <Box component="strong" sx={{ color: RISK_COLORS.Severe }}>
                {s.severe_miles} mi Severe
              </Box>
            )}
            {s.high_miles > 0 && (
              <Box component="span" sx={{ color: RISK_COLORS.High }}>
                {s.high_miles} mi High
              </Box>
            )}
            {s.load_escalations > 0 && (
              <span>
                {s.load_escalations} load-rule alert{s.load_escalations > 1 ? "s" : ""}
              </span>
            )}
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}
