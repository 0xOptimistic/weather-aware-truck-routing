import {
  Chip,
  IconButton,
  Paper,
  Slider,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import { formatEta } from "./riskColors";

const LAYERS = [
  { id: "risk", label: "Combined Risk" },
  { id: "wind", label: "Wind" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
];

export default function ForecastSlider({
  hourIndex,
  maxHour,
  times,
  playing,
  onTogglePlay,
  onChangeHour,
  activeLayer,
  onChangeLayer,
  selectedRouteDurationHours,
}) {
  const currentTime = times?.[hourIndex];

  return (
    <Paper
      elevation={6}
      aria-label="48 hour weather forecast slider"
      sx={{
        position: "absolute",
        left: 18,
        right: 18,
        bottom: 18,
        px: 2,
        py: 1.5,
        borderRadius: 3,
        bgcolor: "rgba(255, 255, 255, 0.96)",
        backdropFilter: "blur(10px)",
        border: "1px solid",
        borderColor: "divider",
        zIndex: 500,
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        gap={1.25}
        mb={0.75}
      >
        <Stack direction="row" alignItems="center" spacing={1.25} flexWrap="wrap" useFlexGap>
          <IconButton
            id="forecast-play-btn"
            onClick={onTogglePlay}
            aria-label={playing ? "Pause forecast animation" : "Play forecast animation"}
            sx={{
              width: 32,
              height: 32,
              bgcolor: "primary.main",
              color: "#ffffff",
              "&:hover": { bgcolor: "primary.light" },
            }}
          >
            {playing ? <PauseIcon fontSize="small" /> : <PlayArrowIcon fontSize="small" />}
          </IconButton>
          <Chip
            size="small"
            label={`+${hourIndex}h`}
            sx={{
              height: 24,
              fontWeight: 700,
              bgcolor: "#eef3f5",
              color: "primary.light",
            }}
          />
          <Typography variant="body2" fontWeight={700}>
            {formatEta(currentTime)}
          </Typography>
          {typeof selectedRouteDurationHours === "number" && (
            <Chip
              size="small"
              variant="outlined"
              label={`Dest ETA ~+${selectedRouteDurationHours}h`}
              sx={{
                height: 22,
                fontSize: 11,
                fontWeight: 600,
                borderColor: "divider",
                color: "text.secondary",
              }}
            />
          )}
        </Stack>

        <ToggleButtonGroup
          exclusive
          size="small"
          value={activeLayer}
          onChange={(_, val) => {
            if (val !== null) onChangeLayer(val);
          }}
          aria-label="Heatmap layer selector"
        >
          {LAYERS.map((layer) => (
            <ToggleButton
              key={layer.id}
              id={`layer-${layer.id}-btn`}
              value={layer.id}
              sx={{
                textTransform: "none",
                fontWeight: 600,
                fontSize: 11.5,
                py: 0.35,
                px: 1.25,
                "&.Mui-selected": {
                  bgcolor: "primary.main",
                  color: "#ffffff",
                  "&:hover": { bgcolor: "primary.light" },
                },
              }}
            >
              {layer.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>

      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Typography variant="caption" fontWeight={600} color="text.secondary" sx={{ minWidth: 22 }}>
          0h
        </Typography>
        <Slider
          id="forecast-slider"
          size="small"
          min={0}
          max={Math.max(0, maxHour)}
          step={1}
          value={hourIndex}
          onChange={(_, val) => onChangeHour(Number(val))}
          aria-label="Forecast hour offset"
          sx={{ color: "primary.main", py: 0.5 }}
        />
        <Typography variant="caption" fontWeight={600} color="text.secondary" sx={{ minWidth: 26 }}>
          {maxHour}h
        </Typography>
      </Stack>
    </Paper>
  );
}
