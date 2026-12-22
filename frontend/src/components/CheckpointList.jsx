import { Alert, Box, List, ListItemButton, Paper, Stack, Typography } from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import RiskBadge from "./RiskBadge";
import { formatEta } from "./riskColors";

export default function CheckpointList({ route, requestedInterval, onFocusCheckpoint }) {
  if (!route) return null;
  const effectiveInterval = route.effective_interval_miles;
  const wasScaled =
    effectiveInterval && requestedInterval && effectiveInterval > requestedInterval;

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }} component="section" aria-label="Route checkpoints">
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
        <Typography variant="overline" sx={{ fontWeight: 700, color: "text.secondary", lineHeight: 1.2 }}>
          {route.label} Checkpoints
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {route.checkpoint_count} pts
        </Typography>
      </Stack>

      {wasScaled && (
        <Alert severity="warning" sx={{ mb: 1, py: 0.25, fontSize: 11.5 }}>
          Auto-scaled to every {effectiveInterval} mi to keep this long-haul request fast.
        </Alert>
      )}

      <List
        dense
        disablePadding
        sx={{
          maxHeight: 260,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 0.75,
        }}
      >
        {route.checkpoints.map((cp) => (
          <ListItemButton
            key={`${route.id}-${cp.index}`}
            onClick={() => onFocusCheckpoint?.(cp)}
            sx={{
              display: "block",
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 1.75,
              px: 1.25,
              py: 1,
              "&:hover": { bgcolor: "#eef3f5", borderColor: "#b8c9d0" },
            }}
          >
            <Stack direction="row" alignItems="center" justifyContent="space-between" mb={0.25}>
              <Typography variant="caption" fontWeight={700} color="text.primary">
                Mile {cp.mile} · {formatEta(cp.eta)}
              </Typography>
              <RiskBadge level={cp.risk.level} />
            </Stack>
            {(cp.weather.condition || typeof cp.weather.temp_f === "number") && (
              <Typography
                variant="caption"
                sx={{ display: "block", fontWeight: 600, color: "primary.light", mb: 0.25 }}
              >
                {cp.weather.condition || "Forecast"} · {cp.weather.temp_f}°F
              </Typography>
            )}
            <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap sx={{ fontSize: 11.5, color: "text.secondary" }}>
              <Box
                component="span"
                sx={
                  cp.risk.wind_risk_score > 0
                    ? { fontWeight: 700, color: "text.primary" }
                    : undefined
                }
              >
                Wind {cp.weather.wind_mph} mph
                {cp.risk.wind_risk_score > 0 ? ` (${cp.risk.wind_risk})` : ""}
              </Box>
              <Box
                component="span"
                sx={
                  cp.risk.rain_risk_score > 0
                    ? { fontWeight: 700, color: "text.primary" }
                    : undefined
                }
              >
                Rain {cp.weather.rain_in_hr} in/hr
                {cp.risk.rain_risk_score > 0 ? ` (${cp.risk.rain_risk})` : ""}
              </Box>
              <Box
                component="span"
                sx={
                  cp.risk.snow_risk_score > 0
                    ? { fontWeight: 700, color: "text.primary" }
                    : undefined
                }
              >
                Snow {cp.weather.snow_in_hr} in/hr
                {cp.risk.snow_risk_score > 0 ? ` (${cp.risk.snow_risk})` : ""}
              </Box>
            </Stack>
            {cp.risk.load_rule_applied && (
              <Box
                sx={{
                  mt: 0.5,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.5,
                  fontSize: 11,
                  color: "error.main",
                  fontWeight: 500,
                }}
              >
                <WarningAmberIcon sx={{ fontSize: 13 }} />
                <span>{cp.risk.load_rule_applied}</span>
              </Box>
            )}
          </ListItemButton>
        ))}
      </List>
    </Paper>
  );
}
