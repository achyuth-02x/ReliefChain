import { createHash } from 'node:crypto';
import type { Database, Queryable } from '../db/database.js';
import type { Realtime } from './realtime.js';
import { haversineKm } from './geo.js';

/**
 * Digital twin of the relief network.
 *
 * The twin is a virtual model of the physical network (warehouses, stock, vehicles,
 * facilities, affected zones, open victim demand, deliveries and weather risk) that is
 * rebuilt from the operational database on every request and whenever data changes,
 * so it stays synchronised with the real system. It adds derived state the raw records
 * do not hold: consumption rates, hours of supply, node health, coverage and alerts.
 *
 * States are recorded as snapshots (twin_snapshots) for replay, and the what-if
 * simulator (twinSim.ts) runs scenarios forward from the current state.
 *
 * Privacy: the twin contains no victim names, phone numbers or notes, only case
 * references, priority, location and needs, which staff can already see.
 */

export const CATEGORIES = ['food', 'water', 'medicine', 'medical_equipment', 'clothing', 'rescue_equipment', 'shelter'] as const;
export type Category = (typeof CATEGORIES)[number];
export type Health = 'ok' | 'watch' | 'critical';

/** Thresholds used to classify node health (documented in the UI and docs). */
export const TWIN_RULES = {
  supplyCriticalHours: 24,
  supplyWatchHours: 72,
  occupancyCritical: 0.95,
  occupancyWatch: 0.8,
  vehicleStaleMinutes: 30,
  coverageRadiusKm: 10,
  weatherMatchKm: 25,
  consumptionWindowMinHours: 6,
  consumptionWindowMaxHours: 72,
} as const;

export interface TwinStockLine {
  resource_id: string;
  name: string;
  category: Category;
  unit: string;
  quantity: number;
  low_stock_threshold: number;
  /** Units per hour, from allocations recorded in the observation window. */
  consumption_per_hour: number;
  hours_of_supply: number | null;
}

export interface TwinWarehouse {
  id: string;
  code: string;
  name: string;
  lat: number;
  lng: number;
  capacity_units: number | null;
  stock_units: number;
  utilisation_pct: number | null;
  stock: TwinStockLine[];
  stock_by_category: Partial<Record<Category, number>>;
  allocations_in_window: number;
  low_stock_lines: number;
  hours_of_supply: number | null;
  limiting_line: string | null;
  vehicles: number;
  health: Health;
  is_demo: boolean;
}

export interface TwinFacility {
  id: string;
  name: string;
  facility_type: 'hospital' | 'relief_camp' | 'shelter' | 'distribution_centre';
  lat: number;
  lng: number;
  capacity: number | null;
  occupancy: number;
  occupancy_pct: number | null;
  spare_capacity: number | null;
  status: 'open' | 'full' | 'closed';
  disaster_id: string | null;
  incoming_deliveries: number;
  health: Health;
  is_demo: boolean;
}

export interface TwinVehicle {
  id: string;
  registration: string;
  vehicle_type: string;
  capacity_kg: number | null;
  status: string;
  lat: number | null;
  lng: number | null;
  last_seen_at: string | null;
  source: 'device_gps' | 'manual' | 'demo' | null;
  /** live = device/manual fix within 30 min; stale = older; demo = demonstration position. */
  freshness: 'live' | 'stale' | 'demo' | 'no_position';
  home_warehouse_id: string | null;
  team_name: string | null;
  active_allocation_id: string | null;
  health: Health;
}

export interface TwinZone {
  id: string;
  name: string;
  disaster_id: string;
  disaster_title: string;
  disaster_type: string;
  zone_type: string | null;
  lat: number;
  lng: number;
  radius_m: number | null;
  affected_population: number;
  damage_severity: string;
  weather_risk: string | null;
  weather_fetched_at: string | null;
  open_victims: number;
  open_p1: number;
  people_waiting: number;
  nearest_shelter_km: number | null;
  nearest_shelter_spare: number | null;
  health: Health;
}

export interface TwinDemandPoint {
  id: string;
  case_ref: string;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  lat: number;
  lng: number;
  family_members: number;
  needs: string[];
  disaster_id: string | null;
  covered: boolean;
  nearest_shelter_km: number | null;
}

export interface TwinDelivery {
  id: string;
  code: string;
  status: string;
  quantity: number;
  category: Category;
  resource_name: string;
  unit: string;
  warehouse_id: string;
  vehicle_id: string | null;
  destination_name: string;
  dest_lat: number;
  dest_lng: number;
  destination_facility_id: string | null;
  expected_delivery_at: string | null;
  overdue: boolean;
}

export interface TwinAlert {
  severity: 'critical' | 'warning' | 'info';
  entity: 'warehouse' | 'facility' | 'vehicle' | 'zone' | 'delivery' | 'network';
  entity_id: string | null;
  title: string;
  message: string;
}

export interface TwinKpis {
  network_health: number;
  coverage_pct: number | null;
  min_hours_of_supply: number | null;
  min_supply_warehouse: string | null;
  fleet_total: number;
  fleet_available: number;
  fleet_on_mission: number;
  fleet_live_positions: number;
  shelter_occupancy_pct: number | null;
  shelter_spare_capacity: number;
  open_victims: number;
  open_p1: number;
  people_waiting: number;
  people_affected: number;
  active_deliveries: number;
  overdue_deliveries: number;
  critical_nodes: number;
  watch_nodes: number;
  stock_by_category: Record<Category, number>;
}

export interface TwinSource {
  layer: string;
  source: string;
  updated_at: string | null;
  kind: 'live' | 'recorded' | 'demo' | 'external';
  note: string;
}

export interface TwinState {
  generated_at: string;
  consumption_window_hours: number;
  rules: typeof TWIN_RULES;
  kpis: TwinKpis;
  warehouses: TwinWarehouse[];
  facilities: TwinFacility[];
  vehicles: TwinVehicle[];
  zones: TwinZone[];
  demand: TwinDemandPoint[];
  deliveries: TwinDelivery[];
  disasters: { id: string; title: string; disaster_type: string; severity: string; status: string; lat: number; lng: number }[];
  alerts: TwinAlert[];
  sources: TwinSource[];
  demo_records: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
const SHELTER_TYPES = new Set(['relief_camp', 'shelter']);
const RISK_RANK: Record<string, number> = { low: 0, moderate: 1, high: 2, critical: 3 };
const worst = (...h: Health[]): Health => (h.includes('critical') ? 'critical' : h.includes('watch') ? 'watch' : 'ok');

/** Builds the live twin from the operational database. */
export async function buildTwinState(db: Queryable, now: Date = new Date()): Promise<TwinState> {
  const nowMs = now.getTime();
  const [whQ, resQ, consQ, firstQ, facQ, vehQ, zoneQ, disQ, vicQ, delQ, wxQ, demoQ] = await Promise.all([
    db.query<any>(`select id, code, name, lat, lng, capacity_units, is_demo from warehouses order by code`),
    db.query<any>(`select id, name, category, unit, quantity, low_stock_threshold, warehouse_id from resources order by name`),
    db.query<any>(`select a.resource_id, sum(a.quantity)::int as qty, count(*)::int as n
                     from resource_allocations a
                    where a.status <> 'cancelled' and a.created_at >= $1
                    group by a.resource_id`, [new Date(nowMs - TWIN_RULES.consumptionWindowMaxHours * 3_600_000)]),
    db.query<any>(`select min(created_at) as first from resource_allocations where status <> 'cancelled' and created_at >= $1`,
      [new Date(nowMs - TWIN_RULES.consumptionWindowMaxHours * 3_600_000)]),
    db.query<any>(`select id, name, facility_type, lat, lng, capacity, occupancy, status, disaster_id, is_demo from facilities order by name`),
    db.query<any>(`select v.id, v.registration, v.vehicle_type, v.capacity_kg, v.status, v.last_lat, v.last_lng, v.last_seen_at, v.last_source,
                          v.home_warehouse_id, t.name as team_name,
                          (select a.id from resource_allocations a where a.vehicle_id = v.id and a.status in ('dispatched','in_transit') limit 1) as active_allocation_id
                     from vehicles v left join relief_teams t on t.id = v.relief_team_id order by v.registration`),
    db.query<any>(`select l.id, l.name, l.zone_type, l.lat, l.lng, l.radius_m, l.affected_population, l.damage_severity,
                          d.id as disaster_id, d.title as disaster_title, d.disaster_type
                     from disaster_locations l join disasters d on d.id = l.disaster_id
                    where d.status in ('verified','active','contained') order by l.name`),
    db.query<any>(`select id, title, disaster_type, severity, status, lat, lng from disasters where status in ('verified','active','contained') order by started_at desc`),
    db.query<any>(`select id, case_ref, priority, lat, lng, family_members, food_need, water_need, shelter_need, medical_emergency, trapped_or_unsafe, disaster_id
                     from victims where assistance_status not in ('assisted','closed') and lat is not null and lng is not null`),
    db.query<any>(`select a.id, a.code, a.status, a.quantity, a.vehicle_id, a.destination_name, a.dest_lat, a.dest_lng, a.destination_facility_id,
                          a.expected_delivery_at, r.category, r.name as resource_name, r.unit, r.warehouse_id
                     from resource_allocations a join resources r on r.id = a.resource_id
                    where a.status in ('allocated','dispatched','in_transit','arrived','distributed') order by a.created_at`),
    db.query<any>(`select lat, lng, label, risk_level, fetched_at from weather_forecasts`),
    db.query<any>(`select (select count(*) from disasters where is_demo) + (select count(*) from facilities where is_demo)
                        + (select count(*) from warehouses where is_demo) + (select count(*) from vehicles where is_demo)
                        + (select count(*) from victims where is_demo) + (select count(*) from resource_allocations where is_demo) as n`),
  ]);

  // ---- consumption window: from the earliest allocation in the last 72 h (min 6 h) ----
  const first = firstQ.rows[0]?.first ? new Date(firstQ.rows[0].first).getTime() : null;
  const windowHours = first
    ? Math.min(TWIN_RULES.consumptionWindowMaxHours, Math.max(TWIN_RULES.consumptionWindowMinHours, (nowMs - first) / 3_600_000))
    : TWIN_RULES.consumptionWindowMaxHours;
  const consumption = new Map<string, { qty: number; n: number }>(consQ.rows.map((c) => [c.resource_id, { qty: Number(c.qty), n: Number(c.n) }]));

  // ---- vehicles ----
  const vehicles: TwinVehicle[] = vehQ.rows.map((v) => {
    const hasPos = v.last_lat != null && v.last_lng != null;
    const ageMin = v.last_seen_at ? (nowMs - new Date(v.last_seen_at).getTime()) / 60_000 : Infinity;
    const freshness: TwinVehicle['freshness'] = !hasPos ? 'no_position' : v.last_source === 'demo' ? 'demo' : ageMin <= TWIN_RULES.vehicleStaleMinutes ? 'live' : 'stale';
    const health: Health = v.status === 'maintenance' ? 'watch' : v.status === 'on_mission' && freshness === 'stale' ? 'watch' : 'ok';
    return {
      id: v.id, registration: v.registration, vehicle_type: v.vehicle_type, capacity_kg: v.capacity_kg, status: v.status,
      lat: hasPos ? v.last_lat : null, lng: hasPos ? v.last_lng : null, last_seen_at: iso(v.last_seen_at), source: v.last_source,
      freshness, home_warehouse_id: v.home_warehouse_id, team_name: v.team_name, active_allocation_id: v.active_allocation_id, health,
    };
  });

  // ---- warehouses + stock ----
  const warehouses: TwinWarehouse[] = whQ.rows.map((w) => {
    const lines: TwinStockLine[] = resQ.rows
      .filter((r) => r.warehouse_id === w.id)
      .map((r) => {
        const c = consumption.get(r.id);
        const rate = c ? c.qty / windowHours : 0;
        return {
          resource_id: r.id, name: r.name, category: r.category, unit: r.unit, quantity: r.quantity, low_stock_threshold: r.low_stock_threshold,
          consumption_per_hour: r2(rate), hours_of_supply: rate > 0 ? r1(r.quantity / rate) : null,
        };
      });
    const byCat: Partial<Record<Category, number>> = {};
    for (const l of lines) byCat[l.category] = (byCat[l.category] ?? 0) + l.quantity;
    const stockUnits = lines.reduce((s, l) => s + l.quantity, 0);
    const limiting = lines.filter((l) => l.hours_of_supply != null).sort((a, b) => a.hours_of_supply! - b.hours_of_supply!)[0];
    const low = lines.filter((l) => l.quantity <= l.low_stock_threshold).length;
    const hours = limiting?.hours_of_supply ?? null;
    const health: Health =
      hours != null && hours < TWIN_RULES.supplyCriticalHours ? 'critical'
        : (hours != null && hours < TWIN_RULES.supplyWatchHours) || low > 0 ? 'watch' : 'ok';
    const allocations = lines.reduce((s, l) => s + (consumption.get(l.resource_id)?.n ?? 0), 0);
    return {
      id: w.id, code: w.code, name: w.name, lat: w.lat, lng: w.lng, capacity_units: w.capacity_units, stock_units: stockUnits,
      utilisation_pct: w.capacity_units ? r1((stockUnits / w.capacity_units) * 100) : null,
      stock: lines, stock_by_category: byCat, allocations_in_window: allocations, low_stock_lines: low,
      hours_of_supply: hours, limiting_line: limiting ? limiting.name : null,
      vehicles: vehicles.filter((v) => v.home_warehouse_id === w.id && v.status !== 'maintenance').length,
      health, is_demo: w.is_demo,
    };
  });

  // ---- deliveries ----
  const deliveries: TwinDelivery[] = delQ.rows.map((a) => ({
    id: a.id, code: a.code, status: a.status, quantity: a.quantity, category: a.category, resource_name: a.resource_name, unit: a.unit,
    warehouse_id: a.warehouse_id, vehicle_id: a.vehicle_id, destination_name: a.destination_name, dest_lat: a.dest_lat, dest_lng: a.dest_lng,
    destination_facility_id: a.destination_facility_id, expected_delivery_at: iso(a.expected_delivery_at),
    overdue: ['dispatched', 'in_transit'].includes(a.status) && !!a.expected_delivery_at && new Date(a.expected_delivery_at).getTime() < nowMs,
  }));

  // ---- facilities ----
  const facilities: TwinFacility[] = facQ.rows.map((f) => {
    const pctv = f.capacity ? f.occupancy / f.capacity : null;
    const health: Health =
      f.status === 'closed' ? 'watch'
        : f.status === 'full' || (pctv != null && pctv >= TWIN_RULES.occupancyCritical) ? 'critical'
          : pctv != null && pctv >= TWIN_RULES.occupancyWatch ? 'watch' : 'ok';
    return {
      id: f.id, name: f.name, facility_type: f.facility_type, lat: f.lat, lng: f.lng, capacity: f.capacity, occupancy: f.occupancy,
      occupancy_pct: pctv == null ? null : r1(pctv * 100), spare_capacity: f.capacity == null ? null : Math.max(0, f.capacity - f.occupancy),
      status: f.status, disaster_id: f.disaster_id,
      incoming_deliveries: deliveries.filter((d) => d.destination_facility_id === f.id && ['allocated', 'dispatched', 'in_transit'].includes(d.status)).length,
      health, is_demo: f.is_demo,
    };
  });
  const shelters = facilities.filter((f) => SHELTER_TYPES.has(f.facility_type) && f.status !== 'closed');
  const nearestShelter = (p: { lat: number; lng: number }) => {
    let best: { km: number; f: TwinFacility } | null = null;
    for (const f of shelters) {
      if ((f.spare_capacity ?? 1) <= 0) continue;
      const km = haversineKm(p, f);
      if (!best || km < best.km) best = { km, f };
    }
    return best;
  };

  // ---- victim demand (no personal data) ----
  const demand: TwinDemandPoint[] = vicQ.rows.map((v) => {
    const needs = [
      v.medical_emergency !== 'none' && `medical:${v.medical_emergency}`,
      v.food_need !== 'none' && `food:${v.food_need}`,
      v.water_need !== 'none' && `water:${v.water_need}`,
      v.shelter_need !== 'none' && `shelter:${v.shelter_need}`,
      v.trapped_or_unsafe && 'trapped',
    ].filter(Boolean) as string[];
    const ns = nearestShelter(v);
    return {
      id: v.id, case_ref: v.case_ref, priority: v.priority, lat: v.lat, lng: v.lng, family_members: v.family_members, needs,
      disaster_id: v.disaster_id, covered: !!ns && ns.km <= TWIN_RULES.coverageRadiusKm, nearest_shelter_km: ns ? r1(ns.km) : null,
    };
  });

  // ---- zones ----
  const weather = wxQ.rows;
  const zones: TwinZone[] = zoneQ.rows.map((z) => {
    const radiusKm = Math.max(5, (z.radius_m ?? 0) / 1000);
    const inside = demand.filter((d) => haversineKm(d, z) <= radiusKm);
    const wx = weather
      .map((w) => ({ w, km: haversineKm(w, z) }))
      .filter((x) => x.km <= TWIN_RULES.weatherMatchKm)
      .sort((a, b) => a.km - b.km)[0]?.w;
    const ns = nearestShelter(z);
    const openP1 = inside.filter((d) => d.priority === 'P1').length;
    const wxRank = wx?.risk_level ? RISK_RANK[wx.risk_level] : -1;
    const health = worst(
      (z.damage_severity === 'critical' && openP1 > 0) || wxRank >= 2 ? 'critical' : 'ok',
      inside.length > 0 || wxRank === 1 || z.damage_severity === 'critical' ? 'watch' : 'ok',
    );
    return {
      id: z.id, name: z.name, disaster_id: z.disaster_id, disaster_title: z.disaster_title, disaster_type: z.disaster_type, zone_type: z.zone_type,
      lat: z.lat, lng: z.lng, radius_m: z.radius_m, affected_population: z.affected_population, damage_severity: z.damage_severity,
      weather_risk: wx?.risk_level ?? null, weather_fetched_at: iso(wx?.fetched_at),
      open_victims: inside.length, open_p1: openP1, people_waiting: inside.reduce((s, d) => s + d.family_members, 0),
      nearest_shelter_km: ns ? r1(ns.km) : null, nearest_shelter_spare: ns?.f.spare_capacity ?? null, health,
    };
  });

  // ---- alerts ----
  const alerts: TwinAlert[] = [];
  for (const w of warehouses) {
    for (const l of w.stock) {
      if (l.hours_of_supply != null && l.hours_of_supply < TWIN_RULES.supplyWatchHours) {
        alerts.push({
          severity: l.hours_of_supply < TWIN_RULES.supplyCriticalHours ? 'critical' : 'warning', entity: 'warehouse', entity_id: w.id,
          title: `${w.code}: ${l.name}`,
          message: `About ${Math.round(l.hours_of_supply)} h of supply left at the observed rate of ${l.consumption_per_hour} ${l.unit}/h.`,
        });
      } else if (l.quantity <= l.low_stock_threshold) {
        alerts.push({ severity: 'warning', entity: 'warehouse', entity_id: w.id, title: `${w.code}: ${l.name}`, message: `Below the low-stock threshold (${l.quantity} of ${l.low_stock_threshold} ${l.unit}).` });
      }
    }
  }
  for (const f of facilities) {
    if (f.health === 'critical') alerts.push({ severity: 'critical', entity: 'facility', entity_id: f.id, title: f.name, message: f.status === 'full' ? 'Marked full.' : `At ${f.occupancy_pct}% of capacity (${f.spare_capacity} places left).` });
    else if (f.health === 'watch' && f.status !== 'closed') alerts.push({ severity: 'warning', entity: 'facility', entity_id: f.id, title: f.name, message: `At ${f.occupancy_pct}% of capacity.` });
  }
  for (const z of zones) {
    if (z.health === 'critical') {
      const why = [z.open_p1 > 0 && `${z.open_p1} open P1 case(s)`, z.weather_risk && RISK_RANK[z.weather_risk] >= 2 && `${z.weather_risk} weather risk (experimental)`].filter(Boolean).join(', ');
      alerts.push({ severity: 'critical', entity: 'zone', entity_id: z.id, title: `${z.name} (${z.disaster_title})`, message: why || `${z.damage_severity} damage.` });
    }
  }
  for (const d of deliveries.filter((x) => x.overdue)) alerts.push({ severity: 'warning', entity: 'delivery', entity_id: d.id, title: `Delivery ${d.code} overdue`, message: `Expected at ${d.destination_name} by ${d.expected_delivery_at}.` });
  for (const v of vehicles.filter((x) => x.status === 'on_mission' && x.freshness === 'stale')) alerts.push({ severity: 'warning', entity: 'vehicle', entity_id: v.id, title: `${v.registration}: no recent GPS`, message: `On a mission but the last position is older than ${TWIN_RULES.vehicleStaleMinutes} minutes.` });
  const uncovered = demand.filter((d) => !d.covered);
  if (uncovered.length) alerts.push({ severity: uncovered.some((d) => d.priority === 'P1') ? 'critical' : 'warning', entity: 'network', entity_id: null, title: 'Victims outside shelter coverage', message: `${uncovered.length} open case(s) have no shelter with free places within ${TWIN_RULES.coverageRadiusKm} km.` });
  const rank = { critical: 0, warning: 1, info: 2 };
  alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);

  // ---- KPIs ----
  const nodes = [...warehouses, ...facilities.filter((f) => f.status !== 'closed'), ...zones];
  const critical = nodes.filter((n) => n.health === 'critical').length;
  const watch = nodes.filter((n) => n.health === 'watch').length;
  const people = demand.reduce((s, d) => s + d.family_members, 0);
  const coveredPeople = demand.filter((d) => d.covered).reduce((s, d) => s + d.family_members, 0);
  const capShelters = shelters.filter((f) => f.capacity != null);
  const cap = capShelters.reduce((s, f) => s + (f.capacity ?? 0), 0);
  const occ = capShelters.reduce((s, f) => s + f.occupancy, 0);
  const minWh = warehouses.filter((w) => w.hours_of_supply != null).sort((a, b) => a.hours_of_supply! - b.hours_of_supply!)[0];
  const stockByCategory = Object.fromEntries(CATEGORIES.map((c) => [c, warehouses.reduce((s, w) => s + (w.stock_by_category[c] ?? 0), 0)])) as Record<Category, number>;
  const kpis: TwinKpis = {
    network_health: nodes.length ? Math.round(100 * (1 - (critical + 0.4 * watch) / nodes.length)) : 100,
    coverage_pct: people > 0 ? r1((coveredPeople / people) * 100) : null,
    min_hours_of_supply: minWh?.hours_of_supply ?? null,
    min_supply_warehouse: minWh?.code ?? null,
    fleet_total: vehicles.length,
    fleet_available: vehicles.filter((v) => v.status === 'available').length,
    fleet_on_mission: vehicles.filter((v) => v.status === 'on_mission').length,
    fleet_live_positions: vehicles.filter((v) => v.freshness === 'live').length,
    shelter_occupancy_pct: cap > 0 ? r1((occ / cap) * 100) : null,
    shelter_spare_capacity: Math.max(0, cap - occ),
    open_victims: demand.length,
    open_p1: demand.filter((d) => d.priority === 'P1').length,
    people_waiting: people,
    people_affected: zones.reduce((s, z) => s + z.affected_population, 0),
    active_deliveries: deliveries.filter((d) => ['dispatched', 'in_transit'].includes(d.status)).length,
    overdue_deliveries: deliveries.filter((d) => d.overdue).length,
    critical_nodes: critical,
    watch_nodes: watch,
    stock_by_category: stockByCategory,
  };

  // ---- sources & freshness ----
  const lastVehicle = vehicles.map((v) => v.last_seen_at).filter(Boolean).sort().pop() ?? null;
  const lastWx = weather.map((w) => iso(w.fetched_at)).filter(Boolean).sort().pop() ?? null;
  const bySource = (s: string) => vehicles.filter((v) => v.source === s).length;
  const sources: TwinSource[] = [
    { layer: 'Warehouses, stock, facilities, victims, deliveries', source: 'Operational database', updated_at: now.toISOString(), kind: 'live', note: 'Rebuilt from the database on every request and on every data change.' },
    { layer: 'Vehicle positions', source: `Device GPS: ${bySource('device_gps')}, manual: ${bySource('manual')}, demo: ${bySource('demo')}`, updated_at: lastVehicle, kind: bySource('device_gps') > 0 ? 'live' : 'demo', note: 'Demonstration positions are labelled and never treated as live tracking.' },
    { layer: 'Weather risk', source: 'Open-Meteo forecast (cached)', updated_at: lastWx, kind: 'external', note: 'Experimental risk estimate, not an official warning.' },
    { layer: 'Consumption rates', source: `Allocations recorded in the last ${r1(windowHours)} h`, updated_at: now.toISOString(), kind: 'recorded', note: 'Hours of supply = current stock ÷ observed allocation rate.' },
  ];

  return {
    generated_at: now.toISOString(),
    consumption_window_hours: r1(windowHours),
    rules: TWIN_RULES,
    kpis,
    warehouses,
    facilities,
    vehicles,
    zones,
    demand,
    deliveries,
    disasters: disQ.rows,
    alerts,
    sources,
    demo_records: Number(demoQ.rows[0]?.n ?? 0),
  };
}

/** Hash of the state without the timestamp, used to skip identical snapshots. */
export function stateHash(s: TwinState): string {
  const { generated_at: _g, sources: _s, ...rest } = s;
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex');
}

export interface SnapshotSummary {
  id: string;
  captured_at: string;
  trigger: string;
  kpis: TwinKpis;
}

/** Keeps the twin synchronised: records snapshots on data changes and on a schedule. */
export class TwinService {
  private timer: NodeJS.Timeout | null = null;
  private lastCaptureAt = 0;
  private capturing: Promise<unknown> | null = null;

  constructor(
    private db: Database,
    private realtime: Realtime,
    private opts: { minIntervalMs: number; debounceMs: number; keep: number } = { minIntervalMs: 60_000, debounceMs: 15_000, keep: 2000 },
  ) {}

  state(now?: Date) {
    return buildTwinState(this.db, now);
  }

  /** Records a snapshot. Identical consecutive states are skipped unless captured manually. */
  async capture(trigger: 'scheduled' | 'data_change' | 'manual' | 'startup', userId: string | null = null): Promise<{ snapshot: SnapshotSummary; created: boolean }> {
    const state = await buildTwinState(this.db);
    const hash = stateHash(state);
    const { rows: last } = await this.db.query<any>(`select id, captured_at, trigger, kpis, state_hash from twin_snapshots order by captured_at desc limit 1`);
    if (trigger !== 'manual' && last[0]?.state_hash === hash) {
      return { snapshot: { id: last[0].id, captured_at: iso(last[0].captured_at)!, trigger: last[0].trigger, kpis: last[0].kpis }, created: false };
    }
    const { rows } = await this.db.query<any>(
      `insert into twin_snapshots (captured_at, trigger, state_hash, kpis, state, created_by) values ($1,$2,$3,$4,$5,$6)
       returning id, captured_at, trigger, kpis`,
      [state.generated_at, trigger, hash, JSON.stringify(state.kpis), JSON.stringify(state), userId],
    );
    await this.db.query(
      `delete from twin_snapshots where id in (select id from twin_snapshots order by captured_at desc offset $1)`,
      [this.opts.keep],
    );
    this.lastCaptureAt = Date.now();
    this.realtime.change('twin', 'created', rows[0].id);
    return { snapshot: { ...rows[0], captured_at: iso(rows[0].captured_at) }, created: true };
  }

  /** Called on every data change: captures at most once per minIntervalMs, after a short debounce. */
  notifyChange() {
    if (this.timer) return;
    const wait = Math.max(this.opts.debounceMs, this.lastCaptureAt + this.opts.minIntervalMs - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.capturing) return;
      this.capturing = this.capture('data_change')
        .catch((e) => console.warn('[twin] snapshot failed:', (e as Error).message))
        .finally(() => { this.capturing = null; });
    }, wait);
    this.timer.unref?.();
  }

  async listSnapshots(opts: { limit: number; since?: Date | null }): Promise<SnapshotSummary[]> {
    const { rows } = await this.db.query<any>(
      `select id, captured_at, trigger, kpis from (
         select id, captured_at, trigger, kpis from twin_snapshots
          where ($2::timestamptz is null or captured_at >= $2) order by captured_at desc limit $1
       ) s order by captured_at asc`,
      [opts.limit, opts.since ?? null],
    );
    return rows.map((r) => ({ ...r, captured_at: iso(r.captured_at)! }));
  }

  async getSnapshot(id: string) {
    const { rows } = await this.db.query<any>(`select id, captured_at, trigger, kpis, state from twin_snapshots where id = $1`, [id]);
    return rows[0] ? { ...rows[0], captured_at: iso(rows[0].captured_at) } : null;
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
