import { useEffect, useRef } from "react";
import L from "leaflet";

// Smooth color ramp for normalized intensity [0..1]
function colorForIntensity(t, layer) {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.04) return [0, 0, 0, 0];

  if (layer === "wind") {
    // teal -> amber -> red -> purple
    if (clamped < 0.45) {
      const k = clamped / 0.45;
      return [20 + 225 * k, 184 - 26 * k, 166 - 155 * k, 40 + 75 * k];
    }
    if (clamped < 0.78) {
      const k = (clamped - 0.45) / 0.33;
      return [245 - 25 * k, 158 - 120 * k, 11 + 27 * k, 115 + 45 * k];
    }
    const k = (clamped - 0.78) / 0.22;
    return [220 - 113 * k, 38 - 5 * k, 38 + 130 * k, 160 + 35 * k];
  }

  if (layer === "rain") {
    // sky blue -> royal blue -> deep indigo
    return [
      56 - 25 * clamped,
      189 - 140 * clamped,
      248 - 70 * clamped,
      45 + 150 * clamped,
    ];
  }

  if (layer === "snow") {
    // cool cyan -> slate blue -> violet
    return [
      186 - 65 * clamped,
      230 - 165 * clamped,
      253 - 20 * clamped,
      50 + 150 * clamped,
    ];
  }

  // Combined risk: green -> amber -> orange -> red -> purple
  if (clamped < 0.25) {
    const k = clamped / 0.25;
    return [34 + 183 * k, 197 - 78 * k, 94 - 88 * k, 42 + 48 * k];
  }
  if (clamped < 0.5) {
    const k = (clamped - 0.25) / 0.25;
    return [217 + 17 * k, 119 - 31 * k, 6 + 6 * k, 90 + 40 * k];
  }
  if (clamped < 0.75) {
    const k = (clamped - 0.5) / 0.25;
    return [234 - 14 * k, 88 - 50 * k, 12 + 26 * k, 130 + 35 * k];
  }
  const k = (clamped - 0.75) / 0.25;
  return [220 - 113 * k, 38 - 5 * k, 38 + 130 * k, 165 + 30 * k];
}

function extractValue(tuple, layer) {
  // tuple: [wind_mph, rain_in_hr, snow_in_hr, risk_score]
  if (!tuple) return 0;
  const [wind, rain, snow, riskScore] = tuple;
  if (layer === "wind") return Math.min(1, wind / 60);
  if (layer === "rain") return Math.min(1, rain / 1.0);
  if (layer === "snow") return Math.min(1, snow / 3.0);
  return Math.min(1, riskScore / 4.0);
}

/**
 * Custom smooth HTML5 canvas weather heatmap overlay bound to a Leaflet map.
 * Redraws smoothly on pan/zoom and at 60fps when scrubbing the 0-48h slider.
 */
export default function HeatmapLayer({ map, heatmap, hourIndex, activeLayer }) {
  const canvasRef = useRef(null);
  const frameDataRef = useRef({ heatmap, hourIndex, activeLayer });
  frameDataRef.current = { heatmap, hourIndex, activeLayer };

  useEffect(() => {
    if (!map) return;

    const canvas = document.createElement("canvas");
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.pointerEvents = "none";
    canvas.style.zIndex = "220";
    canvasRef.current = canvas;

    const pane = map.getPane("overlayPane");
    pane.appendChild(canvas);

    const draw = () => {
      const { heatmap: hm, hourIndex: hIdx, activeLayer: layer } = frameDataRef.current;
      const size = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);

      if (!hm?.points?.length || !hm?.frames?.length) {
        canvas.width = 0;
        canvas.height = 0;
        return;
      }

      const frame = hm.frames[Math.min(hIdx, hm.frames.length - 1)] || [];
      // Render at lower internal resolution and upscale with smooth bilinear filtering for 60fps performance.
      const scale = 0.25;
      const w = Math.max(1, Math.round(size.x * scale));
      const h = Math.max(1, Math.round(size.y * scale));
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const projected = hm.points.map((pt, idx) => {
        const cp = map.latLngToContainerPoint([pt.lat, pt.lon]);
        return {
          x: cp.x * scale,
          y: cp.y * scale,
          v: extractValue(frame[idx], layer),
        };
      });

      const img = ctx.createImageData(w, h);
      const data = img.data;

      // Bounding box of projected grid to skip pixels far outside the corridor.
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of projected) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      const margin = Math.max(12, Math.min(w, h) * 0.08);
      const startX = Math.max(0, Math.floor(minX - margin));
      const endX = Math.min(w - 1, Math.ceil(maxX + margin));
      const startY = Math.max(0, Math.floor(minY - margin));
      const endY = Math.min(h - 1, Math.ceil(maxY + margin));

      for (let py = startY; py <= endY; py += 1) {
        for (let px = startX; px <= endX; px += 1) {
          let wSum = 0;
          let vSum = 0;
          let minDistSq = Infinity;

          for (let i = 0; i < projected.length; i += 1) {
            const dx = px - projected[i].x;
            const dy = py - projected[i].y;
            const d2 = dx * dx + dy * dy + 16;
            if (d2 < minDistSq) minDistSq = d2;
            const weight = 1 / (d2 * d2);
            wSum += weight;
            vSum += weight * projected[i].v;
          }

          if (wSum <= 0) continue;
          const intensity = vSum / wSum;
          // Soft edge fade beyond corridor points.
          const edgeFade = Math.max(0, Math.min(1, 1 - (Math.sqrt(minDistSq) - margin * 0.6) / (margin * 0.7)));
          if (edgeFade <= 0.02) continue;

          const [r, g, b, a] = colorForIntensity(intensity, layer);
          const idx = (py * w + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = Math.round(a * edgeFade);
        }
      }

      ctx.putImageData(img, 0, 0);
    };

    draw();
    map.on("move zoom resize", draw);
    canvas._redrawHeatmap = draw;

    return () => {
      map.off("move zoom resize", draw);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvasRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas?._redrawHeatmap) {
      requestAnimationFrame(canvas._redrawHeatmap);
    }
  }, [heatmap, hourIndex, activeLayer]);

  return null;
}
