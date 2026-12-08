import { haversineKm, straightLineRoute, type LatLng } from './geo.js';

export interface PlannedRoute {
  distanceKm: number;
  geometry: { type: 'LineString'; coordinates: [number, number][] | number[][] };
  source: 'osrm' | 'straight_line';
}

type Fetch = typeof fetch;

/** Road route from the public OSRM server, falling back to a clearly labelled straight line. */
export async function planRoute(
  from: LatLng,
  to: LatLng,
  opts: { enabled: boolean; baseUrl: string },
  fetchImpl: Fetch = fetch,
): Promise<PlannedRoute> {
  const fallback: PlannedRoute = {
    distanceKm: Math.round(haversineKm(from, to) * 100) / 100,
    geometry: straightLineRoute(from, to),
    source: 'straight_line',
  };
  if (!opts.enabled) return fallback;
  try {
    const url = `${opts.baseUrl}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=simplified&geometries=geojson`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return fallback;
    const body = (await res.json()) as any;
    const route = body?.routes?.[0];
    if (body?.code !== 'Ok' || !route?.geometry?.coordinates?.length || typeof route.distance !== 'number') return fallback;
    return { distanceKm: Math.round((route.distance / 1000) * 100) / 100, geometry: route.geometry, source: 'osrm' };
  } catch {
    return fallback;
  }
}
