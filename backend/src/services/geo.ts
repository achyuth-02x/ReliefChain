export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in kilometres (haversine formula). */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Sum of segment distances along recorded points, in kilometres. */
export function pathDistanceKm(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineKm(points[i - 1], points[i]);
  return total;
}

export const isValidCoordinate = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  lat >= -90 &&
  lat <= 90 &&
  lng >= -180 &&
  lng <= 180;

export interface GpsPoint extends LatLng {
  recorded_at: string | Date;
  speed_kmh?: number | null;
  accuracy_m?: number | null;
}

/** Drops obviously bad fixes: very low accuracy and physically impossible jumps (> 250 km/h). */
export function cleanTrack<T extends GpsPoint>(points: T[], maxAccuracyM = 500, maxSpeedKmh = 250): T[] {
  const sorted = [...points].sort((a, b) => +new Date(a.recorded_at) - +new Date(b.recorded_at));
  const out: T[] = [];
  for (const p of sorted) {
    if (p.accuracy_m != null && p.accuracy_m > maxAccuracyM) continue;
    const prev = out[out.length - 1];
    if (prev) {
      const hours = (+new Date(p.recorded_at) - +new Date(prev.recorded_at)) / 3_600_000;
      const km = haversineKm(prev, p);
      if (hours > 0 && km / hours > maxSpeedKmh) continue;
    }
    out.push(p);
  }
  return out;
}

export interface JourneyMetrics {
  totalRouteKm: number;
  travelledKm: number;
  remainingKm: number;
  progressPct: number;
  averageSpeedKmh: number | null;
  etaMinutes: number | null;
  etaAt: string | null;
  etaBasis: string;
}

/**
 * Journey metrics computed from actually recorded GPS points.
 * - travelled = sum of distances between consecutive recorded points
 * - remaining = straight-line distance from the latest point to the destination
 *   scaled by the planned route's detour factor (road distance / straight line)
 * - ETA only when there is a meaningful recent average speed.
 */
export function computeJourney(params: {
  origin: LatLng;
  destination: LatLng;
  plannedRouteKm: number | null;
  points: GpsPoint[];
  arrived: boolean;
  now?: Date;
}): JourneyMetrics {
  const { origin, destination, points, arrived } = params;
  const now = params.now ?? new Date();
  const straight = haversineKm(origin, destination);
  const planned = params.plannedRouteKm && params.plannedRouteKm > 0 ? params.plannedRouteKm : straight;
  const detour = straight > 0 ? Math.max(1, planned / straight) : 1;

  const track = cleanTrack(points);
  const travelledKm = track.length > 0 ? haversineKm(origin, track[0]) + pathDistanceKm(track) : 0;
  const current = track[track.length - 1];
  const remainingKm = arrived ? 0 : current ? haversineKm(current, destination) * detour : planned;
  const totalRouteKm = arrived ? Math.max(travelledKm, planned) : Math.max(planned, travelledKm + remainingKm);
  const progressPct = arrived ? 100 : totalRouteKm > 0 ? Math.min(99, (travelledKm / totalRouteKm) * 100) : 0;

  // Average speed over the most recent 30 minutes of recorded movement.
  let averageSpeedKmh: number | null = null;
  if (track.length >= 2) {
    const last = track[track.length - 1];
    const windowStart = +new Date(last.recorded_at) - 30 * 60_000;
    const recent = track.filter((p) => +new Date(p.recorded_at) >= windowStart);
    const pts = recent.length >= 2 ? recent : track.slice(-2);
    const hours = (+new Date(pts[pts.length - 1].recorded_at) - +new Date(pts[0].recorded_at)) / 3_600_000;
    if (hours > 0) averageSpeedKmh = pathDistanceKm(pts) / hours;
  }

  let etaMinutes: number | null = null;
  let etaAt: string | null = null;
  let etaBasis = 'Not enough GPS data to estimate arrival.';
  const lastFixAgeMin = current ? (now.getTime() - +new Date(current.recorded_at)) / 60_000 : Infinity;
  if (arrived) {
    etaBasis = 'Vehicle has arrived.';
  } else if (averageSpeedKmh !== null && averageSpeedKmh >= 3 && lastFixAgeMin <= 30) {
    etaMinutes = Math.round((remainingKm / averageSpeedKmh) * 60);
    etaAt = new Date(now.getTime() + etaMinutes * 60_000).toISOString();
    etaBasis = `Based on recent average speed of ${averageSpeedKmh.toFixed(1)} km/h.`;
  } else if (current && lastFixAgeMin > 30) {
    etaBasis = 'Last GPS fix is older than 30 minutes, so no reliable estimate.';
  } else if (averageSpeedKmh !== null && averageSpeedKmh < 3) {
    etaBasis = 'Vehicle is stationary or moving very slowly.';
  }

  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    totalRouteKm: r(totalRouteKm),
    travelledKm: r(travelledKm),
    remainingKm: r(remainingKm),
    progressPct: Math.round(progressPct * 10) / 10,
    averageSpeedKmh: averageSpeedKmh === null ? null : r(averageSpeedKmh),
    etaMinutes,
    etaAt,
    etaBasis,
  };
}

export function straightLineRoute(a: LatLng, b: LatLng) {
  return { type: 'LineString' as const, coordinates: [[a.lng, a.lat], [b.lng, b.lat]] };
}
