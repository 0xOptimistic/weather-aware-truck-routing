import { AppBar, Box, Button, Chip, Stack, Toolbar, Tooltip, Typography } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import SensorsIcon from "@mui/icons-material/Sensors";
import ThunderstormIcon from "@mui/icons-material/Thunderstorm";

export default function Header({ meta, onOpenRules }) {
  const weatherSource = meta?.weather_source;
  const routingSource = meta?.routing_source;

  return (
    <AppBar
      position="static"
      elevation={0}
      sx={{
        bgcolor: "primary.main",
        borderBottom: "1px solid rgba(255, 255, 255, 0.12)",
        zIndex: 30,
      }}
    >
      <Toolbar sx={{ minHeight: "60px !important", px: { xs: 1.5, sm: 2.5 }, gap: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ flexGrow: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" spacing={0.5} aria-hidden="true">
            <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "secondary.main" }} />
            <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "#9ad1d4" }} />
            <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "#9ad1d4" }} />
          </Stack>
          <Typography
            variant="h6"
            component="h1"
            sx={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1 }}
          >
            spotter
          </Typography>
          <Typography
            variant="caption"
            sx={{
              display: { xs: "none", sm: "inline" },
              color: "rgba(255, 255, 255, 0.78)",
              borderLeft: "1px solid rgba(255, 255, 255, 0.24)",
              pl: 1.5,
              fontSize: 12,
              whiteSpace: "nowrap",
            }}
          >
            Weather-Aware Truck Routing
          </Typography>
        </Stack>

        <Stack direction="row" alignItems="center" spacing={1}>
          {routingSource && (
            <Chip
              size="small"
              icon={<SensorsIcon sx={{ fontSize: "14px !important", color: "inherit !important" }} />}
              label={`Routing: ${routingSource === "osrm" ? "OSRM Live" : "Simulated Fallback"}`}
              sx={{
                display: { xs: "none", md: "inline-flex" },
                bgcolor:
                  routingSource === "osrm"
                    ? "rgba(255, 255, 255, 0.14)"
                    : "rgba(245, 158, 11, 0.28)",
                color: routingSource === "osrm" ? "#ffffff" : "#fde68a",
                fontSize: 11,
              }}
            />
          )}
          {weatherSource && (
            <Chip
              size="small"
              icon={
                <ThunderstormIcon sx={{ fontSize: "14px !important", color: "inherit !important" }} />
              }
              label={`Weather: ${weatherSource === "open-meteo" ? "Open-Meteo Live" : "Simulated Fallback"}`}
              sx={{
                display: { xs: "none", md: "inline-flex" },
                bgcolor:
                  weatherSource === "open-meteo"
                    ? "rgba(255, 255, 255, 0.14)"
                    : "rgba(245, 158, 11, 0.28)",
                color: weatherSource === "open-meteo" ? "#ffffff" : "#fde68a",
                fontSize: 11,
              }}
            />
          )}
          {typeof meta?.timing_ms === "number" && (
            <Tooltip title="End-to-end API response time">
              <Chip
                size="small"
                label={`${(meta.timing_ms / 1000).toFixed(2)}s`}
                sx={{
                  display: { xs: "none", lg: "inline-flex" },
                  bgcolor: "rgba(255, 255, 255, 0.14)",
                  color: "#ffffff",
                  fontSize: 11,
                }}
              />
            </Tooltip>
          )}
          <Button
            id="open-rules-btn"
            variant="outlined"
            size="small"
            startIcon={<InfoOutlinedIcon fontSize="small" />}
            onClick={onOpenRules}
            sx={{
              color: "#ffffff",
              borderColor: "rgba(255, 255, 255, 0.34)",
              borderRadius: 999,
              px: 1.5,
              "&:hover": {
                borderColor: "rgba(255, 255, 255, 0.65)",
                bgcolor: "rgba(255, 255, 255, 0.12)",
              },
            }}
          >
            Risk Rules
          </Button>
        </Stack>
      </Toolbar>
    </AppBar>
  );
}
