import { Pause, Play } from "lucide-react";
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
}) {
  const currentTime = times?.[hourIndex];

  return (
    <div className="forecast-bar" aria-label="48 hour weather forecast slider">
      <div className="forecast-top">
        <div className="forecast-controls">
          <button
            id="forecast-play-btn"
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            aria-label={playing ? "Pause forecast animation" : "Play forecast animation"}
          >
            {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </button>
          <span className="forecast-offset">+{hourIndex}h</span>
          <span className="forecast-time">{formatEta(currentTime)}</span>
        </div>

        <div className="layer-pills" role="group" aria-label="Heatmap layer selector">
          {LAYERS.map((layer) => (
            <button
              key={layer.id}
              id={`layer-${layer.id}-btn`}
              type="button"
              className={`layer-pill ${activeLayer === layer.id ? "active" : ""}`}
              aria-pressed={activeLayer === layer.id}
              onClick={() => onChangeLayer(layer.id)}
            >
              {layer.label}
            </button>
          ))}
        </div>
      </div>

      <div className="slider-row">
        <span className="slider-bound">0h</span>
        <input
          id="forecast-slider"
          type="range"
          min={0}
          max={Math.max(0, maxHour)}
          step={1}
          value={hourIndex}
          onChange={(e) => onChangeHour(Number(e.target.value))}
          aria-label="Forecast hour offset"
        />
        <span className="slider-bound">{maxHour}h</span>
      </div>
    </div>
  );
}
