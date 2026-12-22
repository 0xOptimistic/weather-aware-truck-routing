const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";

export async function searchPlaces(query) {
  if (!query || query.trim().length < 2) return [];
  const res = await fetch(`${API_BASE}/geocode/?q=${encodeURIComponent(query.trim())}`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.results || [];
}

export async function reverseGeocode(lat, lon) {
  try {
    const res = await fetch(
      `${API_BASE}/reverse-geocode/?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
    );
    if (!res.ok) throw new Error("Reverse geocode failed");
    return await res.json();
  } catch {
    return {
      display_name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      lat,
      lon,
      source: "gps",
    };
  }
}

export async function planRoutes(payload) {
  const res = await fetch(`${API_BASE}/routes/plan/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      data.error ||
      (data.details ? JSON.stringify(data.details) : `Request failed (${res.status})`);
    throw new Error(message);
  }
  return data;
}
