import { useEffect, useState } from "react";
import { Calendar, Loader2, MapPin, Navigation, Weight } from "lucide-react";
import { searchPlaces } from "../api/routingApi";

const PRESETS = [
  { label: "Chicago → Denver", origin: "Chicago, IL", destination: "Denver, CO", load: 42000 },
  { label: "Dallas → Atlanta", origin: "Dallas, TX", destination: "Atlanta, GA", load: 34000 },
  { label: "Seattle → Salt Lake", origin: "Seattle, WA", destination: "Salt Lake City, UT", load: 46000 },
];

function defaultDepartureInput() {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}`;
}

function PlaceField({ id, label, value, onChange, onSelect, placeholder }) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      const results = await searchPlaces(value);
      setSuggestions(results);
    }, 280);
    return () => clearTimeout(timer);
  }, [value, open]);

  return (
    <div className="field">
      <label htmlFor={id}>
        <MapPin size={13} aria-hidden="true" />
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
      />
      {open && suggestions.length > 0 && (
        <ul className="suggestions-list" role="listbox" aria-label={`${label} suggestions`}>
          {suggestions.map((item, idx) => (
            <li key={`${item.lat}-${item.lon}-${idx}`} role="option" aria-selected="false">
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(item);
                  setOpen(false);
                  setSuggestions([]);
                }}
              >
                {item.display_name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function RouteForm({ initialValues, onSubmit, loading, error }) {
  const [origin, setOrigin] = useState(initialValues?.origin || "Chicago, IL");
  const [destination, setDestination] = useState(initialValues?.destination || "Denver, CO");
  const [originCoords, setOriginCoords] = useState(null);
  const [destCoords, setDestCoords] = useState(null);
  const [departureTime, setDepartureTime] = useState(defaultDepartureInput);
  const [loadWeight, setLoadWeight] = useState(initialValues?.loadWeight ?? 42000);
  const [intervalMiles, setIntervalMiles] = useState(initialValues?.intervalMiles ?? 25);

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
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setOriginCoords(null);
    setDestCoords(null);
    setLoadWeight(preset.load);
  };

  return (
    <section className="section-card" aria-label="Trip inputs">
      <h2 className="section-title">Trip Parameters</h2>

      <form className="route-form" onSubmit={handleSubmit}>
        <PlaceField
          id="origin-input"
          label="Origin"
          value={origin}
          placeholder="e.g. Chicago, IL"
          onChange={(val) => {
            setOrigin(val);
            setOriginCoords(null);
          }}
          onSelect={(item) => {
            setOrigin(item.display_name);
            setOriginCoords([item.lat, item.lon]);
          }}
        />

        <PlaceField
          id="destination-input"
          label="Destination"
          value={destination}
          placeholder="e.g. Denver, CO"
          onChange={(val) => {
            setDestination(val);
            setDestCoords(null);
          }}
          onSelect={(item) => {
            setDestination(item.display_name);
            setDestCoords([item.lat, item.lon]);
          }}
        />

        <div className="field-row">
          <div className="field">
            <label htmlFor="departure-input">
              <Calendar size={13} aria-hidden="true" />
              Departure
            </label>
            <input
              id="departure-input"
              type="datetime-local"
              value={departureTime}
              onChange={(e) => setDepartureTime(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="load-input">
              <Weight size={13} aria-hidden="true" />
              Load (lb)
            </label>
            <input
              id="load-input"
              type="number"
              min="0"
              max="200000"
              step="500"
              value={loadWeight}
              onChange={(e) => setLoadWeight(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="field">
          <span className="field-label-text" id="sampling-label">
            Weather Sampling Interval
          </span>
          <div className="interval-group" role="radiogroup" aria-labelledby="sampling-label">
            {[10, 25, 50].map((mi) => (
              <button
                key={mi}
                type="button"
                role="radio"
                aria-checked={intervalMiles === mi}
                className={`interval-btn ${intervalMiles === mi ? "active" : ""}`}
                onClick={() => setIntervalMiles(mi)}
              >
                Every {mi} mi
              </button>
            ))}
          </div>
        </div>

        <div className="presets-row" aria-label="Quick route presets">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="preset-chip"
              onClick={() => applyPreset(p)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="load-hint">
          <strong>Load wind rules:</strong> ≥55 mph = No Travel (any load) · 45–54 mph + &gt;30,000
          lb = No Travel · 35–44 mph + &gt;40,000 lb = Severe.
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <button id="plan-routes-btn" type="submit" className="primary-btn" disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={16} className="spin" aria-hidden="true" />
              Analyzing 3 Routes...
            </>
          ) : (
            <>
              <Navigation size={15} aria-hidden="true" />
              Compare 3 Safe Routes
            </>
          )}
        </button>
      </form>
    </section>
  );
}
