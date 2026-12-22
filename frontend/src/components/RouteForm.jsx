import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import LocationOnOutlinedIcon from "@mui/icons-material/LocationOnOutlined";
import NavigationIcon from "@mui/icons-material/Navigation";
import ScaleOutlinedIcon from "@mui/icons-material/ScaleOutlined";
import { searchPlaces } from "../api/routingApi";
import { getLocalTimeZoneLabel } from "./riskColors";

const PRESETS = [
  { label: "Chicago → Denver", origin: "Chicago, IL", destination: "Denver, CO", load: 42000 },
  { label: "Dallas → Atlanta", origin: "Dallas, TX", destination: "Atlanta, GA", load: 34000 },
  { label: "Seattle → Salt Lake", origin: "Seattle, WA", destination: "Salt Lake City, UT", load: 46000 },
];

function toDatetimeLocalValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function defaultDepartureInput(initialIso) {
  if (initialIso) {
    const parsed = new Date(initialIso);
    if (!Number.isNaN(parsed.getTime())) {
      return toDatetimeLocalValue(parsed);
    }
  }
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  return toDatetimeLocalValue(now);
}

function PlaceAutocomplete({ id, label, value, placeholder, onInputChange, onSelectPlace }) {
  const [options, setOptions] = useState([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const reqIdRef = useRef(0);

  useEffect(() => {
    // Clear stale options immediately when input changes so users never misclick a previous city.
    setOptions([]);
    if (!open || value.trim().length < 2) {
      setSearching(false);
      return;
    }
    const reqId = ++reqIdRef.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchPlaces(value);
        if (reqId !== reqIdRef.current) return;
        // Deduplicate client-side as well.
        const seen = new Set();
        const unique = results.filter((item) => {
          const key = `${(item.display_name || "").trim().toLowerCase()}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        setOptions(unique);
      } finally {
        if (reqId === reqIdRef.current) setSearching(false);
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [value, open]);

  return (
    <Autocomplete
      freeSolo
      loading={searching}
      open={open && (searching || options.length > 0)}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      options={options}
      getOptionLabel={(option) => (typeof option === "string" ? option : option.display_name || "")}
      filterOptions={(x) => x}
      inputValue={value}
      onInputChange={(_, newInputValue, reason) => {
        if (reason === "input" || reason === "clear") {
          onInputChange(newInputValue);
        }
      }}
      onChange={(_, newValue) => {
        if (newValue && typeof newValue === "object") {
          onSelectPlace(newValue);
        }
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          id={id}
          label={label}
          placeholder={placeholder}
          required
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <InputAdornment position="start">
                <LocationOnOutlinedIcon fontSize="small" color="action" />
              </InputAdornment>
            ),
            endAdornment: (
              <>
                {searching ? <CircularProgress color="inherit" size={16} /> : null}
                {params.InputProps.endAdornment}
              </>
            ),
          }}
        />
      )}
    />
  );
}

export default function RouteForm({
  initialValues,
  syncedValues,
  onClearError,
  onSubmit,
  loading,
  error,
}) {
  const tzLabel = useMemo(() => getLocalTimeZoneLabel(), []);
  const [origin, setOrigin] = useState(initialValues?.origin || "Chicago, IL");
  const [destination, setDestination] = useState(initialValues?.destination || "Denver, CO");
  const [originCoords, setOriginCoords] = useState(null);
  const [destCoords, setDestCoords] = useState(null);
  const [departureTime, setDepartureTime] = useState(() =>
    defaultDepartureInput(initialValues?.departureTime)
  );
  const [loadWeight, setLoadWeight] = useState(initialValues?.loadWeight ?? 42000);
  const [intervalMiles, setIntervalMiles] = useState(initialValues?.intervalMiles ?? 25);

  // Keep form fields synchronized on Browser Back/Forward navigation.
  useEffect(() => {
    if (!syncedValues) return;
    if (syncedValues.origin !== undefined) setOrigin(syncedValues.origin);
    if (syncedValues.destination !== undefined) setDestination(syncedValues.destination);
    if (syncedValues.departureTime !== undefined) {
      setDepartureTime(defaultDepartureInput(syncedValues.departureTime));
    }
    if (syncedValues.loadWeight !== undefined) setLoadWeight(syncedValues.loadWeight);
    if (syncedValues.intervalMiles !== undefined) setIntervalMiles(syncedValues.intervalMiles);
    setOriginCoords(null);
    setDestCoords(null);
  }, [syncedValues]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const isoDeparture = new Date(departureTime).toISOString();
    const payload = {
      origin: origin.trim(),
      destination: destination.trim(),
      departure_time: isoDeparture,
      load_weight_lb: Number(loadWeight) || 0,
      sampling_interval_miles: intervalMiles,
    };
    if (originCoords) payload.origin_coords = originCoords;
    if (destCoords) payload.destination_coords = destCoords;
    onSubmit(payload);
  };

  const applyPreset = (preset) => {
    onClearError?.();
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setOriginCoords(null);
    setDestCoords(null);
    setLoadWeight(preset.load);
  };

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }} component="section" aria-label="Trip inputs">
      <Typography
        variant="overline"
        sx={{ display: "block", fontWeight: 700, color: "text.secondary", mb: 1.5, lineHeight: 1.2 }}
      >
        Trip Parameters
      </Typography>

      <Box component="form" onSubmit={handleSubmit}>
        <Stack spacing={1.75}>
          <PlaceAutocomplete
            id="origin-input"
            label="Origin"
            value={origin}
            placeholder="e.g. Chicago, IL or Paris, France"
            onInputChange={(val) => {
              onClearError?.();
              setOrigin(val);
              setOriginCoords(null);
            }}
            onSelectPlace={(item) => {
              onClearError?.();
              setOrigin(item.display_name);
              setOriginCoords([item.lat, item.lon]);
            }}
          />

          <PlaceAutocomplete
            id="destination-input"
            label="Destination"
            value={destination}
            placeholder="e.g. Denver, CO or Berlin, Germany"
            onInputChange={(val) => {
              onClearError?.();
              setDestination(val);
              setDestCoords(null);
            }}
            onSelectPlace={(item) => {
              onClearError?.();
              setDestination(item.display_name);
              setDestCoords([item.lat, item.lon]);
            }}
          />

          <Stack spacing={1.5}>
            <TextField
              id="departure-input"
              label={`Departure (${tzLabel})`}
              type="datetime-local"
              value={departureTime}
              onChange={(e) => {
                onClearError?.();
                setDepartureTime(e.target.value);
              }}
              InputLabelProps={{ shrink: true }}
              required
            />

            <TextField
              id="load-input"
              label="Load (lb)"
              type="number"
              inputProps={{ min: 0, max: 200000, step: 500 }}
              value={loadWeight}
              onChange={(e) => {
                onClearError?.();
                setLoadWeight(e.target.value);
              }}
              required
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <ScaleOutlinedIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
              }}
            />
          </Stack>

          <Box>
            <Typography
              variant="caption"
              sx={{ display: "block", fontWeight: 600, color: "text.secondary", mb: 0.75 }}
              id="sampling-label"
            >
              Weather Sampling Interval
            </Typography>
            <ToggleButtonGroup
              exclusive
              fullWidth
              size="small"
              value={intervalMiles}
              onChange={(_, val) => {
                if (val !== null) {
                  onClearError?.();
                  setIntervalMiles(val);
                }
              }}
              aria-labelledby="sampling-label"
            >
              {[10, 25, 50].map((mi) => (
                <ToggleButton
                  key={mi}
                  value={mi}
                  sx={{
                    textTransform: "none",
                    fontWeight: 600,
                    fontSize: 12.5,
                    "&.Mui-selected": {
                      bgcolor: "primary.main",
                      color: "#ffffff",
                      "&:hover": { bgcolor: "primary.light" },
                    },
                  }}
                >
                  Every {mi} mi
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap aria-label="Quick route presets">
            {PRESETS.map((p) => (
              <Chip
                key={p.label}
                label={p.label}
                size="small"
                variant="outlined"
                onClick={() => applyPreset(p)}
                sx={{
                  fontSize: 11,
                  bgcolor: "#eef3f5",
                  borderColor: "divider",
                  "&:hover": { borderColor: "primary.light" },
                }}
              />
            ))}
          </Stack>

          <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
            <strong>Load wind rules:</strong> ≥55 mph = No Travel (any load) · 45–54 mph + &gt;30,000
            lb = No Travel · 35–44 mph + &gt;40,000 lb = Severe.
          </Typography>

          {error && (
            <Alert severity="error" sx={{ py: 0.5, fontSize: 12.5 }}>
              {error}
            </Alert>
          )}

          <Button
            id="plan-routes-btn"
            type="submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={loading}
            startIcon={
              loading ? (
                <CircularProgress size={16} color="inherit" />
              ) : (
                <NavigationIcon fontSize="small" />
              )
            }
          >
            {loading ? "Analyzing 3 Routes..." : "Compare 3 Safe Routes"}
          </Button>
        </Stack>
      </Box>
    </Paper>
  );
}
