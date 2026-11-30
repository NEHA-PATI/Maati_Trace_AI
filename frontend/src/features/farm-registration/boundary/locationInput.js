const COORDINATE_PATTERN = /(-?\d{1,3}(?:\.\d+)?)[\s,;]+(-?\d{1,3}(?:\.\d+)?)/;

function validCoordinate(latitude, longitude) {
  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90
    && longitude >= -180 && longitude <= 180;
}

export function parseLocationInput(value) {
  const input = String(value || "").trim();
  if (!input) return null;

  try {
    const url = new URL(input);
    const query = url.searchParams.get("q") || url.searchParams.get("ll") || url.searchParams.get("query");
    const queryMatch = query?.match(COORDINATE_PATTERN);
    if (queryMatch) {
      const latitude = Number(queryMatch[1]);
      const longitude = Number(queryMatch[2]);
      if (validCoordinate(latitude, longitude)) {
        return { latitude, longitude, precision: "gps", source: "google_maps", address: `${latitude}, ${longitude}` };
      }
    }
    const pathMatch = input.match(/@(-?\d+(?:\.\d+)?),(-?\d+)/);
    if (pathMatch) {
      const latitude = Number(pathMatch[1]);
      const longitude = Number(pathMatch[2]);
      if (validCoordinate(latitude, longitude)) {
        return { latitude, longitude, precision: "gps", source: "google_maps", address: `${latitude}, ${longitude}` };
      }
    }
    if (url.protocol === "http:" || url.protocol === "https:") return { query: input, source: "search" };
  } catch {
    // Treat non-URL text as a place search query.
  }
  const coordinateMatch = input.match(COORDINATE_PATTERN);
  if (coordinateMatch) {
    const latitude = Number(coordinateMatch[1]);
    const longitude = Number(coordinateMatch[2]);
    if (!validCoordinate(latitude, longitude)) return null;
    return { latitude, longitude, precision: "gps", source: "manual", address: `${latitude}, ${longitude}` };
  }
  return { query: input, source: "search" };
}
