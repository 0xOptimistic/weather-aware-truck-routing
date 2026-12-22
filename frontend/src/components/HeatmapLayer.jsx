import { useEffect, useRef } from "react";
import L from "leaflet";

const CANVAS_W = 180;
const CANVAS_H = 120;

// Web Mercator helper: lat (deg) -> y (radians)
function latToMercatorY(latDeg) {
  const clamped = Math.max(-85, Math.min(85, latDeg));
  const rad = (clamped * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

// Inverse Web Mercator: y (radians) -> lat (deg)
function mercatorYToLat(y) {
  return ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;
}

function colorForIntensity(t, layer) {
  const clamped = Math.max(0, Math.min(1, t));

  if (layer === "wind") {
    if (clamped < 0.02) return [0, 0, 0, 0];
    // teal -> amber -> red -> purple
    if (clamped < 0.45) {
      const k = clamped / 0.45;
      return [20 + 225 * k, 184 - 26 * k, 166 - 155 * k, 58 + 76 * k];
    }
    if (clamped < 0.78) {
      const k = (clamped - 0.45) / 0.33;
      return [245 - 25 * k, 158 - 120 * k, 11 + 27 * k, 134 + 44 * k];
    }
    const k = (clamped - 0.78) / 0.22;
    return [220 - 113 * k, 38 - 5 * k, 38 + 130 * k, 178 + 32 * k];
  }

  if (layer === "rain") {
    if (clamped < 0.008) return [0, 0, 0, 0];
    return [
      56 - 25 * clamped,
      189 - 140 * clamped,
      248 - 70 * clamped,
      62 + 146 * clamped,
    ];
  }

  if (layer === "snow") {
    if (clamped < 0.008) return [0, 0, 0, 0];
    return [
      186 - 65 * clamped,
      230 - 165 * clamped,
      253 - 20 * clamped,
      64 + 146 * clamped,
    ];
  }

  // Combined risk: always show soft emerald tint for Low risk along the corridor,
  // ramping smoothly to amber -> orange -> red -> purple for higher risk levels.
  if (clamped < 0.25) {
    const k = clamped / 0.25;
    return [34 + 183 * k, 197 - 78 * k, 94 - 88 * k, 54 + 52 * k];
  }
  if (clamped < 0.5) {
    const k = (clamped - 0.25) / 0.25;
    return [217 + 17 * k, 119 - 31 * k, 6 + 6 * k, 106 + 38 * k];
  }
  if (clamped < 0.75) {
    const k = (clamped - 0.5) / 0.25;
    return [234 - 14 * k, 88 - 50 * k, 12 + 26 * k, 144 + 34 * k];
  }
  const k = (clamped - 0.75) / 0.25;
  return [220 - 113 * k, 38 - 5 * k, 38 + 130 * k, 178 + 30 * k];
}

function extractValue(tuple, layer) {
  if (!tuple) return 0;
  const [wind, rain, snow, riskScore] = tuple;
  if (layer === "wind") return Math.min(1, wind / 60);
  if (layer === "rain") return Math.min(1, rain / 1.0);
  if (layer === "snow") return Math.min(1, snow / 3.0);

  // For Combined Risk, blend discrete risk score with sub-threshold weather intensity
  // so calm/Low-risk corridors remain visibly shaded green rather than disappearing.
  if (riskScore >= 1) {
    return Math.min(1, riskScore / 4.0);
  }
  const subRatio = Math.max(wind / 25, rain / 0.1, snow / 0.5);
  return Math.min(0.22, 0.05 + subRatio * 0.17);
}

/**
 * Compute a smooth corridor distance mask in Web Mercator grid space so the
 * heatmap hugs all 3 candidate routes instead of clipping to a hard box.
 */
function buildCorridorMask(bounds, routes) {
  const mask = new Float32Array(CANVAS_W * CANVAS_H);
  if (!bounds) return mask;

  const { min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon } = bounds;
  const yNorth = latToMercatorY(maxLat);
  const ySouth = latToMercatorY(minLat);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.25, Math.cos(midLatRad));

  // Subsample route vertices for fast mask generation (<2ms).
  const routePts = [];
  for (const r of routes || []) {
    const coords = r.coordinates || [];
    const step = Math.max(1, Math.floor(coords.length / 80));
    for (let i = 0; i < coords.length; i += step) {
      routePts.push(coords[i][0], coords[i][1]);
    }
    if (coords.length > 0) {
      const last = coords[coords.length - 1];
      routePts.push(last[0], last[1]);
    }
  }

  if (routePts.length === 0) {
    mask.fill(1);
    return mask;
  }

  let routeMinLat = Infinity;
  let routeMaxLat = -Infinity;
  let routeMinLon = Infinity;
  let routeMaxLon = -Infinity;
  for (let i = 0; i < routePts.length; i += 2) {
    const rLat = routePts[i];
    const rLon = routePts[i + 1];
    if (rLat < routeMinLat) routeMinLat = rLat;
    if (rLat > routeMaxLat) routeMaxLat = rLat;
    if (rLon < routeMinLon) routeMinLon = rLon;
    if (rLon > routeMaxLon) routeMaxLon = rLon;
  }

  const availLatPad = Math.max(0.25, Math.min(routeMinLat - minLat, maxLat - routeMaxLat));
  const availLonPad = Math.max(
    0.25,
    Math.min(routeMinLon - minLon, maxLon - routeMaxLon) * cosLat
  );
  const maxSafeOuter = Math.min(availLatPad, availLonPad) * 0.9;
  const outerDist = Math.max(0.35, Math.min(maxSafeOuter, 1.75));
  const innerDist = outerDist * 0.3;

  for (let py = 0; py < CANVAS_H; py += 1) {
    // Canvas py = 0 is North (maxLat), py = CANVAS_H - 1 is South (minLat).
    const v = py / (CANVAS_H - 1);
    const mercY = yNorth + (ySouth - yNorth) * v;
    const lat = mercatorYToLat(mercY);

    for (let px = 0; px < CANVAS_W; px += 1) {
      const u = px / (CANVAS_W - 1);
      const lon = minLon + (maxLon - minLon) * u;

      let minD2 = Infinity;
      for (let i = 0; i < routePts.length; i += 2) {
        const dLat = lat - routePts[i];
        const dLon = (lon - routePts[i + 1]) * cosLat;
        const d2 = dLat * dLat + dLon * dLon;
        if (d2 < minD2) minD2 = d2;
      }

      const d = Math.sqrt(minD2);
      let alpha = 0;
      if (d <= innerDist) {
        alpha = 1;
      } else if (d < outerDist) {
        const k = (d - innerDist) / (outerDist - innerDist);
        // Smoothstep fade
        alpha = 1 - k * k * (3 - 2 * k);
      }

      // Soft border taper so alpha always reaches 0 well inside canvas bounds.
      const edgeU = Math.min(u, 1 - u);
      const edgeV = Math.min(v, 1 - v);
      const edgeFade = Math.min(1, Math.min(edgeU, edgeV) / 0.14);
      mask[py * CANVAS_W + px] = alpha * edgeFade;
    }
  }

  return mask;
}

/**
 * Render one cached hour/layer frame via O(1) bilinear interpolation in Web Mercator space.
 */
function renderFrameCanvas(heatmap, frame, layer, mask) {
  const offscreen = document.createElement("canvas");
  offscreen.width = CANVAS_W;
  offscreen.height = CANVAS_H;
  const ctx = offscreen.getContext("2d");
  if (!ctx) return offscreen;

  const { rows, cols, bounds } = heatmap;
  const { min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon } = bounds;
  const yNorth = latToMercatorY(maxLat);
  const ySouth = latToMercatorY(minLat);

  const values = new Float32Array(rows * cols);
  for (let i = 0; i < values.length; i += 1) {
    values[i] = extractValue(frame[i], layer);
  }

  const img = ctx.createImageData(CANVAS_W, CANVAS_H);
  const data = img.data;
  const latSpan = Math.max(maxLat - minLat, 1e-6);

  for (let py = 0; py < CANVAS_H; py += 1) {
    const v = py / (CANVAS_H - 1);
    const lat = mercatorYToLat(yNorth + (ySouth - yNorth) * v);
    // Row 0 in backend grid is minLat (South), row rows-1 is maxLat (North).
    const rFloat = Math.max(0, Math.min(rows - 1, ((lat - minLat) / latSpan) * (rows - 1)));
    const r0 = Math.floor(rFloat);
    const r1 = Math.min(rows - 1, r0 + 1);
    const rf = rFloat - r0;

    for (let px = 0; px < CANVAS_W; px += 1) {
      const m = mask[py * CANVAS_W + px];
      if (m <= 0.01) continue;

      const u = px / (CANVAS_W - 1);
      const cFloat = Math.max(0, Math.min(cols - 1, u * (cols - 1)));
      const c0 = Math.floor(cFloat);
      const c1 = Math.min(cols - 1, c0 + 1);
      const cf = cFloat - c0;

      const v00 = values[r0 * cols + c0];
      const v01 = values[r0 * cols + c1];
      const v10 = values[r1 * cols + c0];
      const v11 = values[r1 * cols + c1];
      const top = v00 + (v01 - v00) * cf;
      const bottom = v10 + (v11 - v10) * cf;
      const intensity = top + (bottom - top) * rf;

      const [r, g, b, a] = colorForIntensity(intensity, layer);
      if (a <= 0) continue;
      const idx = (py * CANVAS_W + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = Math.round(a * m);
    }
  }

  ctx.putImageData(img, 0, 0);
  return offscreen;
}

/**
 * 60fps zoom-animated Web Mercator corridor heatmap overlay for Leaflet.
 * Uses GPU transforms during zoom/pan and cached offscreen frames on slider scrub.
 */
export default function HeatmapLayer({
  map,
  heatmap,
  routes,
  hourIndex,
  activeLayer,
  visible = true,
}) {
  const canvasRef = useRef(null);
  const cacheRef = useRef(new Map());
  const maskRef = useRef(null);
  const boundsRef = useRef(null);

  // Rebuild corridor mask & reset frame cache whenever new route/heatmap data arrives.
  useEffect(() => {
    cacheRef.current.clear();
    if (!heatmap?.bounds || !heatmap?.rows || !heatmap?.cols) {
      maskRef.current = null;
      boundsRef.current = null;
      return;
    }
    const { min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon } = heatmap.bounds;
    boundsRef.current = L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
    maskRef.current = buildCorridorMask(heatmap.bounds, routes);
  }, [heatmap, routes]);

  // Mount zoom-animated canvas element into Leaflet's overlayPane.
  useEffect(() => {
    if (!map) return;

    const canvas = document.createElement("canvas");
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    canvas.className = "leaflet-zoom-animated";
    canvas.style.position = "absolute";
    canvas.style.pointerEvents = "none";
    canvas.style.zIndex = "220";
    canvas.style.imageRendering = "auto";
    canvasRef.current = canvas;

    const pane = map.getPane("overlayPane");
    pane.appendChild(canvas);

    const resetPosition = () => {
      const bounds = boundsRef.current;
      if (!bounds) return;
      const topLeft = map.latLngToLayerPoint(bounds.getNorthWest());
      const bottomRight = map.latLngToLayerPoint(bounds.getSouthEast());
      const size = bottomRight.subtract(topLeft);
      L.DomUtil.setPosition(canvas, topLeft);
      canvas.style.width = `${Math.max(0, size.x)}px`;
      canvas.style.height = `${Math.max(0, size.y)}px`;
    };

    const handleZoomAnim = (e) => {
      const bounds = boundsRef.current;
      if (!bounds) return;
      const scale = map.getZoomScale(e.zoom);
      const offset = map._latLngBoundsToNewLayerBounds(bounds, e.zoom, e.center).min;
      L.DomUtil.setTransform(canvas, offset, scale);
    };

    resetPosition();
    map.on("viewreset zoom zoomend resize moveend", resetPosition);
    map.on("zoomanim", handleZoomAnim);
    canvas._resetHeatmapPosition = resetPosition;

    return () => {
      map.off("viewreset zoom zoomend resize moveend", resetPosition);
      map.off("zoomanim", handleZoomAnim);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvasRef.current = null;
    };
  }, [map]);

  // Swap cached frame instantly on hourIndex / activeLayer / visible change (<0.1ms).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.style.display = visible ? "block" : "none";
    if (!visible) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!heatmap?.frames?.length || !heatmap?.rows || !heatmap?.cols || !maskRef.current) {
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      return;
    }

    const clampedHour = Math.min(Math.max(0, hourIndex), heatmap.frames.length - 1);
    const key = `${clampedHour}:${activeLayer}`;
    let frameCanvas = cacheRef.current.get(key);
    if (!frameCanvas) {
      const frame = heatmap.frames[clampedHour] || [];
      frameCanvas = renderFrameCanvas(heatmap, frame, activeLayer, maskRef.current);
      cacheRef.current.set(key, frameCanvas);
    }

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.drawImage(frameCanvas, 0, 0);
    canvas._resetHeatmapPosition?.();
  }, [map, heatmap, routes, hourIndex, activeLayer, visible]);

  return null;
}
