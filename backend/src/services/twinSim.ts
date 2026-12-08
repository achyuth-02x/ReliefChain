import { haversineKm, type LatLng } from './geo.js';
import { CATEGORIES, TWIN_RULES, type Category, type TwinFacility, type TwinState } from './twin.js';

/**
 * What-if simulator for the digital twin.
 *
 * Starts from the live twin state and steps the relief network forward hour by hour
 * under a scenario (closures, blocked roads, demand surge, heavy rain, displaced
 * people, restocking). It is a deterministic, rule-based model: every number comes
 * from the twin state plus the documented assumptions below. Results are model
 * estimates for planning, not observed data, and the UI labels them that way.
 */

export interface BlockedZone extends LatLng {
  radius_km: number;
  label?: string | null;
}

export interface ScenarioParams {
  horizon_hours: number;
  demand_multiplier: number;
  /** Additional rainfall expected over the next 24 h, in mm (IMD bands decide the effect). */
  rainfall_mm: number;
  closed_warehouse_ids: string[];
  closed_facility_ids: string[];
  unavailable_vehicle_ids: string[];
  blocked_zones: BlockedZone[];
  displaced_people: number;
  displaced_at: LatLng | null;
  restocks: { warehouse_id: string; category: Category; units: number; at_hour: number }[];
}

export const DEFAULT_SCENARIO: ScenarioParams = {
  horizon_hours: 72,
  demand_multiplier: 1,
  rainfall_mm: 0,
  closed_warehouse_ids: [],
  closed_facility_ids: [],
  unavailable_vehicle_ids: [],
  blocked_zones: [],
  displaced_people: 0,
  displaced_at: null,
  restocks: [],
};

/** Model assumptions: returned with every result and shown in the UI. */
export const SIM_ASSUMPTIONS = {
  road_factor: 1.3,
  detour_factor: 1.6,
  truck_speed_kmh: 35,
  boat_speed_kmh: 15,
  boat_path_factor: 1.2,
  helicopter_speed_kmh: 150,
  loading_hours: 1,
  max_reassign_km: 150,
  max_relocate_km: 50,
  water_air_range_km: 150,
  displacement_arrival_hours: 12,
  /** IMD 24-hour rainfall categories (mm). */
  imd_heavy_mm: 64.5,
  imd_very_heavy_mm: 115.6,
  imd_extremely_heavy_mm: 204.5,
} as const;

export const ASSUMPTION_NOTES: string[] = [
  'Demand per warehouse and category = allocation rate observed in the twin\'s consumption window, multiplied by the scenario demand multiplier.',
  'When a warehouse is closed, cut off or runs out, its demand is drawn from the nearest open warehouse that stocks the same category within 150 km; otherwise it is counted as unmet.',
  'Road distance = straight-line distance × 1.3. Routes crossing a blocked area take a detour (× 1.6). Destinations inside a blocked area are reachable only by boat or helicopter based within 150 km.',
  'Average road speed 35 km/h, reduced to 80% / 60% / 45% for heavy / very heavy / extremely heavy rain (IMD 64.5 / 115.6 / 204.5 mm in 24 h).',
  'At very heavy rain, flood zones expand and their roads are treated as blocked; at extremely heavy rain, facilities inside flood zones are evacuated.',
  'Vehicle trips needed = units drawn ÷ average allocation size seen in the window; one trip takes 2 × travel time + 1 h loading.',
  'People from closed facilities move to the nearest open facility of the same kind within 50 km; displaced people arrive evenly over the first 12 hours.',
  'Coverage counts open victim cases that have a reachable shelter with free places within 10 km at the end of the horizon.',
];

export interface SimDestination {
  id: string;
  kind: 'facility' | 'zone';
  name: string;
  lat: number;
  lng: number;
  supplier_id: string | null;
  supplier_code: string | null;
  access: 'road' | 'detour' | 'boat' | 'helicopter' | 'inaccessible' | 'no_supply';
  distance_km: number | null;
  travel_hours: number | null;
  blocked_by: string | null;
}

export interface SimEvent {
  hour: number;
  severity: 'critical' | 'warning' | 'info';
  type: 'stockout' | 'capacity' | 'cut_off' | 'reassigned' | 'evacuated' | 'restock' | 'fleet' | 'unsheltered';
  message: string;
}

export interface SimKpis {
  first_stockout_hour: number | null;
  stockouts: number;
  unmet_units: number;
  unmet_by_category: Partial<Record<Category, number>>;
  peak_unsheltered: number;
  hospital_overflow: number;
  coverage_pct: number | null;
  inaccessible_destinations: number;
  water_air_only_destinations: number;
  detour_destinations: number;
  avg_travel_hours: number | null;
  peak_fleet_utilisation_pct: number | null;
  backlog_trips_end: number;
  risk_score: number;
}

export interface SimSeriesPoint {
  hour: number;
  stock: Record<Category, number>;
  total_stock: number;
  unmet_units: number;
  unsheltered: number;
  backlog_trips: number;
  fleet_utilisation_pct: number | null;
}

export interface SimRun {
  label: string;
  kpis: SimKpis;
  series: SimSeriesPoint[];
  events: SimEvent[];
  destinations: SimDestination[];
  reassignments: { from_id: string; from_code: string; to_id: string; to_code: string; category: Category; first_hour: number }[];
  warehouses: { id: string; code: string; name: string; lat: number; lng: number; status: 'open' | 'closed' | 'cut_off'; start_units: number; end_units: number; stockout_hours: Partial<Record<Category, number>>; road_vehicles: number; peak_utilisation_pct: number | null }[];
  facilities: { id: string; name: string; facility_type: string; status: 'open' | 'closed' | 'evacuated' | 'cut_off'; capacity: number | null; start: number; peak: number; end: number; full_at_hour: number | null }[];
  blocked_zones: (BlockedZone & { origin: 'user' | 'rain' })[];
  recommendations: string[];
  speed_factor: number;
}

export interface ScenarioResult {
  based_on: string;
  params: ScenarioParams;
  baseline: SimRun;
  scenario: SimRun;
  assumptions: typeof SIM_ASSUMPTIONS;
  assumption_notes: string[];
  disclaimer: string;
}

export const SIM_DISCLAIMER =
  'Simulation: rule-based model estimates from the current twin state and the listed assumptions. These are not observed data or forecasts.';

const r1 = (n: number) => Math.round(n * 10) / 10;
const ROAD_TYPES = new Set(['truck', 'van', 'other']);
const SHELTER_TYPES = new Set(['relief_camp', 'shelter']);
const groupOf = (f: { facility_type: string }) => (f.facility_type === 'hospital' ? 'hospital' : SHELTER_TYPES.has(f.facility_type) ? 'shelter' : 'other');

/** Distance from point c to segment a–b is within r km (local flat projection; fine at district scale). */
export function segmentHitsCircle(a: LatLng, b: LatLng, c: LatLng, rKm: number): boolean {
  const lat0 = ((a.lat + b.lat + c.lat) / 3) * (Math.PI / 180);
  const kx = 111.32 * Math.cos(lat0);
  const ky = 110.574;
  const A = { x: a.lng * kx, y: a.lat * ky };
  const B = { x: b.lng * kx, y: b.lat * ky };
  const C = { x: c.lng * kx, y: c.lat * ky };
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((C.x - A.x) * dx + (C.y - A.y) * dy) / len2));
  return Math.hypot(C.x - (A.x + t * dx), C.y - (A.y + t * dy)) <= rKm;
}

export function rainSpeedFactor(mm: number) {
  if (mm >= SIM_ASSUMPTIONS.imd_extremely_heavy_mm) return 0.45;
  if (mm >= SIM_ASSUMPTIONS.imd_very_heavy_mm) return 0.6;
  if (mm >= SIM_ASSUMPTIONS.imd_heavy_mm) return 0.8;
  return 1;
}

/** Flood zones grow with rainfall above the IMD "heavy" band (capped at 2× radius). */
export function floodRadiusFactor(mm: number) {
  return Math.min(2, 1 + Math.max(0, mm - SIM_ASSUMPTIONS.imd_heavy_mm) / 280);
}

const isFloodZone = (z: { zone_type: string | null; disaster_type: string }) =>
  z.zone_type === 'flood_zone' || z.disaster_type === 'flood' || z.disaster_type === 'cyclone';

/** Runs one simulation of the twin state under the given parameters. */
export function simulate(state: TwinState, params: ScenarioParams, label: string): SimRun {
  const A = SIM_ASSUMPTIONS;
  const H = Math.max(1, Math.round(params.horizon_hours));
  const events: SimEvent[] = [];
  const speed = rainSpeedFactor(params.rainfall_mm);
  const unavailableV = new Set(params.unavailable_vehicle_ids);
  const closedWh = new Set(params.closed_warehouse_ids);

  // ---- blocked areas: user-drawn + flood zones under very heavy rain ----
  const blocked: SimRun['blocked_zones'] = params.blocked_zones.map((b) => ({ ...b, label: b.label || 'Blocked area', origin: 'user' as const }));
  const floodFactor = floodRadiusFactor(params.rainfall_mm);
  const floodZones = state.zones.filter(isFloodZone).map((z) => ({ z, radius_km: ((z.radius_m ?? 2000) / 1000) * floodFactor }));
  if (params.rainfall_mm >= A.imd_very_heavy_mm) {
    for (const f of floodZones) blocked.push({ lat: f.z.lat, lng: f.z.lng, radius_km: r1(f.radius_km), label: `${f.z.name} (waterlogged roads)`, origin: 'rain' });
  }
  const blockerOf = (p: LatLng) => blocked.find((b) => haversineKm(p, b) <= b.radius_km) ?? null;
  const crossingOf = (a: LatLng, b: LatLng) => blocked.find((z) => segmentHitsCircle(a, b, z, z.radius_km)) ?? null;

  // ---- warehouse status ----
  const whStatus = new Map<string, 'open' | 'closed' | 'cut_off'>();
  for (const w of state.warehouses) {
    const status = closedWh.has(w.id) ? 'closed' : blockerOf(w) ? 'cut_off' : 'open';
    whStatus.set(w.id, status);
    if (status === 'closed') events.push({ hour: 0, severity: 'warning', type: 'cut_off', message: `${w.code} is closed in this scenario; its stock is unavailable.` });
    if (status === 'cut_off') events.push({ hour: 0, severity: 'critical', type: 'cut_off', message: `${w.code} is inside a blocked area and cannot dispatch by road.` });
  }
  const openWh = state.warehouses.filter((w) => whStatus.get(w.id) === 'open');

  // ---- facility status ----
  const facStatus = new Map<string, SimRun['facilities'][number]['status']>();
  for (const f of state.facilities) {
    let s: SimRun['facilities'][number]['status'] = f.status === 'closed' || params.closed_facility_ids.includes(f.id) ? 'closed' : 'open';
    if (s === 'open' && params.rainfall_mm >= A.imd_extremely_heavy_mm && floodZones.some((fz) => haversineKm(f, fz.z) <= fz.radius_km)) {
      s = 'evacuated';
      events.push({ hour: 0, severity: 'critical', type: 'evacuated', message: `${f.name} is inside an expanded flood zone and is evacuated (extremely heavy rain).` });
    }
    if (s === 'open' && blockerOf(f)) s = 'cut_off';
    facStatus.set(f.id, s);
  }
  const usable = (f: TwinFacility) => facStatus.get(f.id) === 'open';

  // ---- vehicles ----
  const fleet = state.vehicles.filter((v) => v.status !== 'maintenance' && !unavailableV.has(v.id));
  const roadVehicles = (whId: string) => fleet.filter((v) => v.home_warehouse_id === whId && ROAD_TYPES.has(v.vehicle_type)).length;
  const posOf = (v: (typeof fleet)[number]): LatLng | null => {
    if (v.lat != null && v.lng != null) return { lat: v.lat, lng: v.lng };
    const w = state.warehouses.find((x) => x.id === v.home_warehouse_id);
    return w ? { lat: w.lat, lng: w.lng } : null;
  };
  const waterAir = (dest: LatLng) => {
    const near = fleet
      .filter((v) => v.vehicle_type === 'boat' || v.vehicle_type === 'helicopter')
      .map((v) => ({ v, p: posOf(v) }))
      .filter((x) => x.p && haversineKm(x.p, dest) <= A.water_air_range_km);
    return near.find((x) => x.v.vehicle_type === 'helicopter')?.v ?? near.find((x) => x.v.vehicle_type === 'boat')?.v ?? null;
  };

  // ---- destinations: facilities + zones with open cases ----
  const nearestOpenWh = (p: LatLng) =>
    openWh.map((w) => ({ w, km: haversineKm(p, w) })).sort((a, b) => a.km - b.km)[0] ?? null;
  const destInputs = [
    ...state.facilities.filter((f) => facStatus.get(f.id) !== 'closed' && facStatus.get(f.id) !== 'evacuated').map((f) => ({ id: f.id, kind: 'facility' as const, name: f.name, lat: f.lat, lng: f.lng })),
    ...state.zones.filter((z) => z.open_victims > 0).map((z) => ({ id: z.id, kind: 'zone' as const, name: `${z.name} (zone)`, lat: z.lat, lng: z.lng })),
  ];
  const destinations: SimDestination[] = destInputs.map((d) => {
    const near = nearestOpenWh(d);
    const base = { ...d, supplier_id: near?.w.id ?? null, supplier_code: near?.w.code ?? null, blocked_by: null as string | null };
    if (!near || near.km > A.max_reassign_km * 3) return { ...base, access: 'no_supply' as const, distance_km: null, travel_hours: null };
    const inside = blockerOf(d);
    if (inside) {
      const v = waterAir(d);
      if (!v) return { ...base, access: 'inaccessible' as const, distance_km: r1(near.km), travel_hours: null, blocked_by: inside.label ?? 'Blocked area' };
      const heli = v.vehicle_type === 'helicopter';
      const km = heli ? near.km : near.km * A.boat_path_factor;
      return { ...base, access: heli ? ('helicopter' as const) : ('boat' as const), distance_km: r1(km), travel_hours: r1(km / (heli ? A.helicopter_speed_kmh : A.boat_speed_kmh)), blocked_by: inside.label ?? 'Blocked area' };
    }
    const crossing = crossingOf(near.w, d);
    const km = near.km * (crossing ? A.detour_factor : A.road_factor);
    return { ...base, access: crossing ? ('detour' as const) : ('road' as const), distance_km: r1(km), travel_hours: r1(km / (A.truck_speed_kmh * speed)), blocked_by: crossing?.label ?? null };
  });
  for (const d of destinations.filter((x) => x.access === 'inaccessible')) {
    events.push({ hour: 0, severity: 'critical', type: 'cut_off', message: `${d.name} is cut off by ${d.blocked_by} and no boat or helicopter is within ${A.water_air_range_km} km.` });
  }

  // ---- demand streams (origin warehouse × category) ----
  const window = state.consumption_window_hours || TWIN_RULES.consumptionWindowMaxHours;
  const servedPop = new Map<string, number>();
  for (const z of state.zones) {
    const w = state.warehouses.map((x) => ({ x, km: haversineKm(z, x) })).sort((a, b) => a.km - b.km)[0]?.x;
    if (w) servedPop.set(w.id, (servedPop.get(w.id) ?? 0) + z.affected_population);
  }
  const displacedAt: LatLng | null =
    params.displaced_people > 0
      ? params.displaced_at ?? [...state.zones].sort((a, b) => b.affected_population - a.affected_population)[0] ?? null
      : null;
  const displacedWh = displacedAt ? state.warehouses.map((x) => ({ x, km: haversineKm(displacedAt, x) })).sort((a, b) => a.km - b.km)[0]?.x ?? null : null;

  type Stream = { origin: string; category: Category; rate: number; unitsPerTrip: number; suppliers: string[]; switched: Set<string> };
  const streams: Stream[] = [];
  for (const w of state.warehouses) {
    const totalRate = w.stock.reduce((s, l) => s + l.consumption_per_hour, 0);
    const unitsPerTrip = w.allocations_in_window > 0 ? (totalRate * window) / w.allocations_in_window : Infinity;
    for (const c of CATEGORIES) {
      const rate = w.stock.filter((l) => l.category === c).reduce((s, l) => s + l.consumption_per_hour, 0);
      if (rate <= 0) continue;
      const candidates = state.warehouses
        .filter((x) => whStatus.get(x.id) === 'open' && (x.stock_by_category[c] ?? 0) >= 0 && x.stock.some((l) => l.category === c))
        .map((x) => ({ x, km: x.id === w.id ? -1 : haversineKm(w, x) }))
        .filter((x) => x.km <= A.max_reassign_km)
        .sort((a, b) => a.km - b.km)
        .map((x) => x.x.id);
      streams.push({ origin: w.id, category: c, rate, unitsPerTrip, suppliers: candidates, switched: new Set() });
    }
  }

  // ---- stock pools ----
  const pool = new Map<string, number>();
  const key = (w: string, c: Category) => `${w}|${c}`;
  for (const w of state.warehouses) for (const c of CATEGORIES) pool.set(key(w.id, c), w.stock_by_category[c] ?? 0);
  const startUnits = new Map(state.warehouses.map((w) => [w.id, w.stock_units]));
  const stockoutAt = new Map<string, number>();
  const unmetByCat: Partial<Record<Category, number>> = {};
  const reassignments: SimRun['reassignments'] = [];
  const code = (id: string) => state.warehouses.find((w) => w.id === id)?.code ?? id;

  // ---- people: occupancy and relocation ----
  const occ = new Map(state.facilities.map((f) => [f.id, f.occupancy]));
  const peak = new Map(state.facilities.map((f) => [f.id, f.occupancy]));
  const fullAt = new Map<string, number>();
  const spare = (f: TwinFacility) => (f.capacity == null ? 0 : Math.max(0, f.capacity - (occ.get(f.id) ?? 0)));
  const place = (from: LatLng, people: number, group: 'shelter' | 'hospital', hour: number) => {
    let left = people;
    const options = state.facilities
      .filter((f) => usable(f) && groupOf(f) === group && f.capacity != null)
      .map((f) => ({ f, km: haversineKm(from, f) }))
      .filter((x) => x.km <= A.max_relocate_km)
      .sort((a, b) => a.km - b.km);
    for (const { f } of options) {
      if (left <= 0) break;
      const take = Math.min(left, spare(f));
      if (take <= 0) continue;
      const now = (occ.get(f.id) ?? 0) + take;
      occ.set(f.id, now);
      peak.set(f.id, Math.max(peak.get(f.id) ?? 0, now));
      if (f.capacity != null && now >= f.capacity && !fullAt.has(f.id)) {
        fullAt.set(f.id, hour);
        events.push({ hour, severity: 'warning', type: 'capacity', message: `${f.name} reaches full capacity.` });
      }
      left -= take;
    }
    return left;
  };
  let unsheltered = 0;
  let hospitalOverflow = 0;
  for (const f of state.facilities) {
    const s = facStatus.get(f.id);
    if (f.status !== 'closed' && (s === 'closed' || s === 'evacuated') && f.occupancy > 0) {
      const group = groupOf(f);
      if (group === 'other') continue;
      const left = place(f, f.occupancy, group, 0);
      occ.set(f.id, 0);
      if (group === 'hospital') hospitalOverflow += left;
      else unsheltered += left;
      if (left > 0) events.push({ hour: 0, severity: 'critical', type: 'unsheltered', message: `${left} ${group === 'hospital' ? 'patients' : 'people'} from ${f.name} could not be moved to another ${group} within ${A.max_relocate_km} km.` });
    }
  }
  const arrivalPerHour = params.displaced_people > 0 ? params.displaced_people / Math.min(H, A.displacement_arrival_hours) : 0;

  // ---- restocks by hour ----
  const restockAt = new Map<number, ScenarioParams['restocks']>();
  for (const r of params.restocks) {
    const h = Math.max(0, Math.min(H, Math.round(r.at_hour)));
    restockAt.set(h, [...(restockAt.get(h) ?? []), r]);
  }

  // ---- step forward ----
  const series: SimSeriesPoint[] = [];
  let unmetTotal = 0;
  const backlog = new Map<string, number>();
  const peakUtil = new Map<string, number>();
  let peakUnsheltered = unsheltered;
  const tripHours = new Map<string, number>();
  for (const w of openWh) {
    const ds = destinations.filter((d) => d.supplier_id === w.id && d.travel_hours != null && (d.access === 'road' || d.access === 'detour'));
    const avg = ds.length ? ds.reduce((s, d) => s + d.travel_hours!, 0) / ds.length : 1;
    tripHours.set(w.id, 2 * avg + A.loading_hours);
  }

  const snapshot = (hour: number) => {
    const stock = Object.fromEntries(CATEGORIES.map((c) => [c, Math.round(openWh.reduce((s, w) => s + (pool.get(key(w.id, c)) ?? 0), 0))])) as Record<Category, number>;
    let util: number | null = null;
    for (const w of openWh) {
      const u = peakUtil.get(`${w.id}@${hour}`);
      if (u !== undefined) util = Math.max(util ?? 0, u);
    }
    series.push({
      hour, stock, total_stock: Object.values(stock).reduce((a, b) => a + b, 0), unmet_units: Math.round(unmetTotal),
      unsheltered: Math.round(unsheltered), backlog_trips: r1([...backlog.values()].reduce((a, b) => a + b, 0)),
      fleet_utilisation_pct: util == null ? null : Math.round(util),
    });
  };
  snapshot(0);

  for (let h = 1; h <= H; h++) {
    for (const r of restockAt.get(h) ?? []) {
      if (whStatus.get(r.warehouse_id) !== 'open') {
        events.push({ hour: h, severity: 'warning', type: 'restock', message: `Restock of ${r.units} ${r.category} units at ${code(r.warehouse_id)} could not be received (warehouse ${whStatus.get(r.warehouse_id) ?? 'unknown'}).` });
        continue;
      }
      pool.set(key(r.warehouse_id, r.category), (pool.get(key(r.warehouse_id, r.category)) ?? 0) + r.units);
      events.push({ hour: h, severity: 'info', type: 'restock', message: `${r.units} ${r.category} units restocked at ${code(r.warehouse_id)}.` });
    }

    // displaced people arrive
    if (arrivalPerHour > 0 && h <= A.displacement_arrival_hours && displacedAt) {
      const left = place(displacedAt, arrivalPerHour, 'shelter', h);
      unsheltered += left;
    }
    peakUnsheltered = Math.max(peakUnsheltered, unsheltered);

    const trips = new Map<string, number>();
    for (const s of streams) {
      const ramp = s.origin === displacedWh?.id && params.displaced_people > 0
        ? 1 + (params.displaced_people / Math.max(1000, servedPop.get(s.origin) ?? 0)) * Math.min(1, h / A.displacement_arrival_hours)
        : 1;
      let need = s.rate * params.demand_multiplier * ramp;
      for (const sup of s.suppliers) {
        if (need <= 1e-9) break;
        const k = key(sup, s.category);
        const have = pool.get(k) ?? 0;
        if (have <= 0) continue;
        const take = Math.min(have, need);
        pool.set(k, have - take);
        need -= take;
        trips.set(sup, (trips.get(sup) ?? 0) + (Number.isFinite(s.unitsPerTrip) ? take / s.unitsPerTrip : 0));
        if (sup !== s.origin && !s.switched.has(sup)) {
          s.switched.add(sup);
          reassignments.push({ from_id: sup, from_code: code(sup), to_id: s.origin, to_code: code(s.origin), category: s.category, first_hour: h });
          events.push({ hour: h, severity: 'info', type: 'reassigned', message: `${s.category} demand from ${code(s.origin)} is now supplied by ${code(sup)}.` });
        }
        if (have - take <= 1e-9 && !stockoutAt.has(k)) {
          stockoutAt.set(k, h);
          events.push({ hour: h, severity: 'critical', type: 'stockout', message: `${code(sup)} runs out of ${s.category}.` });
        }
      }
      if (need > 1e-9) {
        unmetTotal += need;
        unmetByCat[s.category] = (unmetByCat[s.category] ?? 0) + need;
        const k = key(s.origin, s.category);
        if (!stockoutAt.has(k) && s.suppliers.every((sup) => (pool.get(key(sup, s.category)) ?? 0) <= 0)) {
          stockoutAt.set(k, h);
          if (!s.suppliers.includes(s.origin)) events.push({ hour: h, severity: 'critical', type: 'stockout', message: `No open warehouse within ${A.max_reassign_km} km can supply ${s.category} for ${code(s.origin)}'s area.` });
        }
      }
    }

    // fleet capacity vs trips
    for (const w of openWh) {
      const need = (trips.get(w.id) ?? 0) + (backlog.get(w.id) ?? 0);
      const vehicles = roadVehicles(w.id);
      const capacity = vehicles / (tripHours.get(w.id) ?? 3);
      const done = Math.min(need, capacity);
      backlog.set(w.id, need - done);
      const util = capacity > 0 ? (need / capacity) * 100 : need > 0 ? Infinity : 0;
      if (need > 0 || capacity > 0) peakUtil.set(`${w.id}@${h}`, Math.min(util, 999));
      peakUtil.set(w.id, Math.max(peakUtil.get(w.id) ?? 0, Math.min(util, 999)));
      if (vehicles === 0 && need > 0 && !events.some((e) => e.type === 'fleet' && e.message.startsWith(w.code))) {
        events.push({ hour: h, severity: 'critical', type: 'fleet', message: `${w.code} has deliveries to make but no road vehicle available.` });
      }
    }
    snapshot(h);
  }

  // ---- end state ----
  const shelterOpen = state.facilities.filter((f) => usable(f) && groupOf(f) === 'shelter');
  const covered = state.demand.filter((d) => shelterOpen.some((f) => spare(f) > 0 && haversineKm(d, f) <= TWIN_RULES.coverageRadiusKm));
  const people = state.demand.reduce((s, d) => s + d.family_members, 0);
  const coveredPeople = covered.reduce((s, d) => s + d.family_members, 0);
  const reachable = destinations.filter((d) => d.travel_hours != null);
  const utilValues = openWh.map((w) => peakUtil.get(w.id)).filter((v): v is number => v !== undefined);

  const firstStockout = stockoutAt.size ? Math.min(...stockoutAt.values()) : null;
  const inaccessible = destinations.filter((d) => d.access === 'inaccessible' || d.access === 'no_supply').length;
  const waterAirOnly = destinations.filter((d) => d.access === 'boat' || d.access === 'helicopter').length;
  const coverage = people > 0 ? r1((coveredPeople / people) * 100) : null;
  const risk = Math.round(
    Math.min(40, stockoutAt.size * 10) +
      Math.min(25, peakUnsheltered / 100) +
      Math.min(20, inaccessible * 5) +
      (coverage == null ? 0 : ((100 - coverage) / 100) * 15),
  );

  const kpis: SimKpis = {
    first_stockout_hour: firstStockout,
    stockouts: stockoutAt.size,
    unmet_units: Math.round(unmetTotal),
    unmet_by_category: Object.fromEntries(Object.entries(unmetByCat).map(([k, v]) => [k, Math.round(v)])),
    peak_unsheltered: Math.round(peakUnsheltered),
    hospital_overflow: Math.round(hospitalOverflow),
    coverage_pct: coverage,
    inaccessible_destinations: inaccessible,
    water_air_only_destinations: waterAirOnly,
    detour_destinations: destinations.filter((d) => d.access === 'detour').length,
    avg_travel_hours: reachable.length ? r1(reachable.reduce((s, d) => s + d.travel_hours!, 0) / reachable.length) : null,
    peak_fleet_utilisation_pct: utilValues.length ? Math.round(Math.max(...utilValues)) : null,
    backlog_trips_end: r1([...backlog.values()].reduce((a, b) => a + b, 0)),
    risk_score: Math.min(100, risk),
  };

  // ---- recommendations (rule-based) ----
  const recs: string[] = [];
  for (const [k, hour] of [...stockoutAt.entries()].sort((a, b) => a[1] - b[1])) {
    const [whId, cat] = k.split('|') as [string, Category];
    if (whStatus.get(whId) !== 'open') continue;
    const demandOnIt = streams.filter((s) => s.suppliers[0] === whId && s.category === cat).reduce((s, x) => s + x.rate * params.demand_multiplier, 0);
    const units = Math.ceil(demandOnIt * (H - hour + 1));
    recs.push(`Restock about ${units.toLocaleString('en-IN')} ${cat.replace('_', ' ')} units at ${code(whId)} before hour ${Math.max(0, hour - 6)} to cover the ${H} h horizon.`);
  }
  for (const d of destinations.filter((x) => x.access === 'inaccessible')) recs.push(`Send a boat or helicopter to ${d.name}; road access is cut off by ${d.blocked_by}.`);
  for (const d of destinations.filter((x) => x.access === 'no_supply')) recs.push(`No open warehouse serves ${d.name}; open a forward supply point nearby.`);
  if (peakUnsheltered > 0) {
    const where = displacedAt ? ` near ${(state.zones.find((z) => z.lat === displacedAt.lat && z.lng === displacedAt.lng)?.name) ?? 'the displacement area'}` : '';
    recs.push(`Open temporary shelter for about ${Math.ceil(peakUnsheltered).toLocaleString('en-IN')} people${where}.`);
  }
  if (hospitalOverflow > 0) recs.push(`Arrange beds for ${Math.round(hospitalOverflow)} patients from closed hospitals (field hospital or transfer beyond ${A.max_relocate_km} km).`);
  for (const w of openWh) {
    const u = peakUtil.get(w.id) ?? 0;
    if (u > 100) {
      const vehicles = roadVehicles(w.id);
      const extra = vehicles === 0 ? 1 : Math.ceil(vehicles * (u / 100 - 1));
      recs.push(`Add ${extra} road vehicle(s) at ${w.code}; fleet demand peaks at ${u >= 999 ? 'more than 9×' : `${Math.round(u)}%`} of capacity.`);
    }
  }
  const detours = destinations.filter((d) => d.access === 'detour');
  if (detours.length) recs.push(`${detours.length} route(s) need a detour around blocked areas (about +${Math.round((A.detour_factor / A.road_factor - 1) * 100)}% distance); brief drivers on alternate roads.`);
  if (!recs.length) recs.push('No stockouts, shelter overflow or access problems are expected within the horizon under this scenario.');

  events.sort((a, b) => a.hour - b.hour || (a.severity === 'critical' ? -1 : 1));

  return {
    label,
    kpis,
    series,
    events: events.slice(0, 200),
    destinations,
    reassignments,
    warehouses: state.warehouses.map((w) => ({
      id: w.id, code: w.code, name: w.name, lat: w.lat, lng: w.lng, status: whStatus.get(w.id)!,
      start_units: startUnits.get(w.id) ?? 0,
      end_units: Math.round(CATEGORIES.reduce((s, c) => s + (pool.get(key(w.id, c)) ?? 0), 0)),
      stockout_hours: Object.fromEntries(CATEGORIES.filter((c) => stockoutAt.has(key(w.id, c))).map((c) => [c, stockoutAt.get(key(w.id, c))!])),
      road_vehicles: roadVehicles(w.id),
      peak_utilisation_pct: peakUtil.has(w.id) ? Math.round(peakUtil.get(w.id)!) : null,
    })),
    facilities: state.facilities.map((f) => ({
      id: f.id, name: f.name, facility_type: f.facility_type, status: facStatus.get(f.id)!, capacity: f.capacity,
      start: f.occupancy, peak: Math.round(peak.get(f.id) ?? 0), end: Math.round(occ.get(f.id) ?? 0), full_at_hour: fullAt.get(f.id) ?? null,
    })),
    blocked_zones: blocked,
    recommendations: recs,
    speed_factor: speed,
  };
}

/** Runs the baseline (no changes) and the scenario over the same horizon for comparison. */
export function runScenario(state: TwinState, params: ScenarioParams): ScenarioResult {
  const baselineParams: ScenarioParams = { ...DEFAULT_SCENARIO, horizon_hours: params.horizon_hours };
  return {
    based_on: state.generated_at,
    params,
    baseline: simulate(state, baselineParams, 'Baseline (current conditions continue)'),
    scenario: simulate(state, params, 'Scenario'),
    assumptions: SIM_ASSUMPTIONS,
    assumption_notes: ASSUMPTION_NOTES,
    disclaimer: SIM_DISCLAIMER,
  };
}
