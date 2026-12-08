import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';
import { buildTwinState, stateHash, type TwinState } from '../src/services/twin.js';
import {
  DEFAULT_SCENARIO, floodRadiusFactor, rainSpeedFactor, runScenario, segmentHitsCircle, simulate, type ScenarioParams,
} from '../src/services/twinSim.js';

const P = (p: Partial<ScenarioParams>): ScenarioParams => ({ ...DEFAULT_SCENARIO, ...p });

describe('digital twin: geometry and rainfall rules', () => {
  it('detects when a straight route passes through a blocked circle', () => {
    const a = { lat: 13.0, lng: 80.0 };
    const b = { lat: 13.0, lng: 80.2 };
    expect(segmentHitsCircle(a, b, { lat: 13.0, lng: 80.1 }, 1)).toBe(true);
    expect(segmentHitsCircle(a, b, { lat: 13.05, lng: 80.1 }, 1)).toBe(false); // ~5.5 km away
    expect(segmentHitsCircle(a, b, { lat: 13.0, lng: 80.3 }, 1)).toBe(false); // beyond the end point
  });

  it('applies IMD rainfall bands to road speed and flood-zone size', () => {
    expect(rainSpeedFactor(20)).toBe(1);
    expect(rainSpeedFactor(64.5)).toBe(0.8);
    expect(rainSpeedFactor(115.6)).toBe(0.6);
    expect(rainSpeedFactor(204.5)).toBe(0.45);
    expect(floodRadiusFactor(50)).toBe(1);
    expect(floodRadiusFactor(204.5)).toBeCloseTo(1.5, 2);
    expect(floodRadiusFactor(5000)).toBe(2);
  });
});

describe('digital twin: live state, snapshots and simulation', () => {
  let t: TestApp;
  let state: TwinState;
  const wh = (code: string) => state.warehouses.find((w) => w.code === code)!;
  const fac = (name: string) => state.facilities.find((f) => f.name.startsWith(name))!;

  beforeAll(async () => {
    t = await createTestApp();
    state = await buildTwinState(t.ctx.db);
  });
  afterAll(async () => t.close());

  it('mirrors the operational database with derived consumption and hours of supply', async () => {
    const { rows } = await t.ctx.db.query<any>('select count(*)::int as n from warehouses');
    expect(state.warehouses).toHaveLength(rows[0].n);
    // Seed: 1,200 cans of water allocated from Guindy in a 30 h window; 1,900 cans left.
    expect(state.consumption_window_hours).toBeCloseTo(30, 0);
    const water = wh('WH-CHN-G').stock.find((l) => l.category === 'water')!;
    expect(water.quantity).toBe(1900);
    expect(water.consumption_per_hour).toBeCloseTo(40, 1);
    expect(water.hours_of_supply).toBeCloseTo(47.5, 1);
    expect(wh('WH-CHN-G').health).toBe('watch');
    // A warehouse with no recent allocations has no hours-of-supply estimate (not a made-up number).
    expect(wh('WH-HLD').hours_of_supply).toBeNull();
    expect(state.kpis.fleet_total).toBe(state.vehicles.length);
    expect(state.kpis.open_victims).toBe(state.demand.length);
    expect(state.kpis.network_health).toBeGreaterThanOrEqual(0);
    expect(state.kpis.network_health).toBeLessThanOrEqual(100);
    expect(state.alerts.some((a) => a.title.includes('WH-CHN-G'))).toBe(true);
  });

  it('labels demonstration vehicle positions and contains no victim personal data', async () => {
    expect(state.vehicles.every((v) => v.source !== 'demo' || v.freshness === 'demo')).toBe(true);
    expect(state.sources.find((s) => s.layer === 'Vehicle positions')!.kind).toBe('demo');
    const json = JSON.stringify(state);
    const { rows } = await t.ctx.db.query<any>(`select full_name, contact_phone, medical_notes from victims where full_name is not null limit 5`);
    for (const r of rows) {
      expect(json).not.toContain(r.full_name);
      if (r.medical_notes) expect(json).not.toContain(r.medical_notes);
    }
  });

  it('records snapshots, skips identical states and captures real changes', async () => {
    const first = await t.ctx.twin.capture('manual');
    expect(first.created).toBe(true);
    const same = await t.ctx.twin.capture('scheduled');
    expect(same.created).toBe(false);
    const f = fac('Bhowali Relief Camp');
    await t.ctx.db.query('update facilities set occupancy = occupancy + 150 where id = $1', [f.id]);
    const changed = await t.ctx.twin.capture('data_change');
    expect(changed.created).toBe(true);
    expect(changed.snapshot.kpis.shelter_spare_capacity).toBe(first.snapshot.kpis.shelter_spare_capacity - 150);
    const list = await t.ctx.twin.listSnapshots({ limit: 10 });
    expect(list.map((s) => s.id)).toEqual([first.snapshot.id, changed.snapshot.id]);
    const full = await t.ctx.twin.getSnapshot(first.snapshot.id);
    expect(stateHash(full.state)).toBe(stateHash({ ...full.state }));
    expect(full.state.facilities.find((x: any) => x.id === f.id).occupancy).toBe(f.occupancy);
    await t.ctx.db.query('update facilities set occupancy = occupancy - 150 where id = $1', [f.id]);
  });

  it('tells in-process listeners about data changes (keeps the twin in sync)', () => {
    const seen: string[] = [];
    const off = t.ctx.realtime.onChange((e) => seen.push(e.entity));
    t.ctx.realtime.change('resource', 'updated');
    t.ctx.realtime.vehicleLocation({ vehicle_id: 'x' });
    off();
    t.ctx.realtime.change('victim', 'created');
    expect(seen).toEqual(['resource', 'vehicle']);
  });

  it('is deterministic and the baseline matches current conditions', () => {
    const a = simulate(state, P({}), 'a');
    const b = simulate(state, P({}), 'b');
    expect(a.kpis).toEqual(b.kpis);
    expect(a.series).toHaveLength(73);
    // Guindy water: 1,900 cans at 40 cans/h runs out between hour 47 and 48.
    expect(a.warehouses.find((w) => w.code === 'WH-CHN-G')!.stockout_hours.water).toBe(48);
    expect(a.kpis.inaccessible_destinations).toBe(0);
  });

  it('doubling demand brings stockouts forward', () => {
    const r = runScenario(state, P({ demand_multiplier: 2 }));
    const base = r.baseline.warehouses.find((w) => w.code === 'WH-CHN-G')!.stockout_hours.water!;
    const scen = r.scenario.warehouses.find((w) => w.code === 'WH-CHN-G')!.stockout_hours.water!;
    expect(scen).toBe(24);
    expect(scen).toBeLessThan(base);
    expect(r.scenario.kpis.unmet_units).toBeGreaterThan(r.baseline.kpis.unmet_units);
    expect(r.disclaimer).toMatch(/not observed data/);
  });

  it('closing a warehouse makes its stock unavailable and reports unmet demand', () => {
    const r = simulate(state, P({ closed_warehouse_ids: [wh('WH-CHN-G').id] }), 's');
    expect(r.warehouses.find((w) => w.code === 'WH-CHN-G')!.status).toBe('closed');
    // No other Chennai warehouse stocks water, so water demand is unmet from hour 1.
    expect(r.kpis.unmet_by_category.water).toBeGreaterThan(0);
    expect(r.kpis.first_stockout_hour).toBe(1);
    expect(r.events.some((e) => e.type === 'stockout' && e.message.includes('water'))).toBe(true);
    expect(r.recommendations.length).toBeGreaterThan(0);
  });

  it('a planned restock delays the stockout', () => {
    const g = wh('WH-CHN-G');
    const r = simulate(state, P({ restocks: [{ warehouse_id: g.id, category: 'water', units: 2000, at_hour: 24 }] }), 's');
    expect(r.warehouses.find((w) => w.code === 'WH-CHN-G')!.stockout_hours.water).toBeUndefined();
    expect(r.events.some((e) => e.type === 'restock')).toBe(true);
  });

  it('blocked areas cut off destinations; boats keep them reachable', () => {
    const camp = fac('Mudichur Community Hall');
    const zone = { lat: camp.lat, lng: camp.lng, radius_km: 1, label: 'Mudichur bridge' };
    const withBoat = simulate(state, P({ blocked_zones: [zone] }), 's');
    expect(withBoat.destinations.find((d) => d.id === camp.id)!.access).toBe('boat');
    const boat = state.vehicles.find((v) => v.vehicle_type === 'boat')!;
    const noBoat = simulate(state, P({ blocked_zones: [zone], unavailable_vehicle_ids: [boat.id] }), 's');
    const d = noBoat.destinations.find((x) => x.id === camp.id)!;
    expect(d.access).toBe('inaccessible');
    expect(d.blocked_by).toBe('Mudichur bridge');
    expect(noBoat.recommendations.some((x) => x.includes('boat or helicopter'))).toBe(true);
  });

  it('very heavy rain blocks flood-zone roads; extremely heavy rain evacuates facilities', () => {
    const heavy = simulate(state, P({ rainfall_mm: 150 }), 's');
    expect(heavy.speed_factor).toBe(0.6);
    expect(heavy.blocked_zones.some((b) => b.origin === 'rain')).toBe(true);
    expect(heavy.facilities.some((f) => f.status === 'evacuated')).toBe(false);
    const extreme = simulate(state, P({ rainfall_mm: 250 }), 's');
    const vel = extreme.facilities.find((f) => f.name.startsWith('Velachery'))!;
    expect(vel.status).toBe('evacuated');
    expect(vel.end).toBe(0);
  });

  it('displaced people fill shelters and overflow is counted as unsheltered', () => {
    const z = state.zones.find((x) => x.name === 'Velachery')!;
    const r = simulate(state, P({ displaced_people: 20_000, displaced_at: { lat: z.lat, lng: z.lng } }), 's');
    const spareNearby = state.facilities.filter((f) => ['relief_camp', 'shelter'].includes(f.facility_type) && f.capacity != null && f.lat < 13.5 && f.lng > 79.5 && f.lng < 81).reduce((s, f) => s + (f.spare_capacity ?? 0), 0);
    expect(r.kpis.peak_unsheltered).toBe(20_000 - spareNearby);
    expect(r.facilities.some((f) => f.full_at_hour != null)).toBe(true);
    expect(r.series[r.series.length - 1].unsheltered).toBe(r.kpis.peak_unsheltered);
  });
});

describe('digital twin API and permissions', () => {
  let t: TestApp;
  beforeAll(async () => { t = await createTestApp(); });
  afterAll(async () => t.close());

  it('lets admin, authority and relief teams view the twin; medical and public cannot', async () => {
    for (const role of ['admin', 'authority', 'relief'] as const) expect((await t.api(role).get('/api/twin/state')).status).toBe(200);
    for (const role of ['medical', 'public'] as const) expect((await t.api(role).get('/api/twin/state')).status).toBe(403);
    expect((await t.api(null).get('/api/twin/state')).status).toBe(401);
  });

  it('only admin and authority can run simulations or capture snapshots', async () => {
    expect((await t.api('relief').post('/api/twin/simulate').send({})).status).toBe(403);
    expect((await t.api('relief').post('/api/twin/snapshots')).status).toBe(403);
    const res = await t.api('authority').post('/api/twin/simulate').send({ horizon_hours: 48, demand_multiplier: 1.5 });
    expect(res.status).toBe(200);
    expect(res.body.scenario.series).toHaveLength(49);
    expect(res.body.baseline.label).toMatch(/Baseline/);
    expect(res.body.assumption_notes.length).toBeGreaterThan(3);
  });

  it('validates scenario inputs', async () => {
    const bad = await t.api('admin').post('/api/twin/simulate').send({ horizon_hours: 1000, demand_multiplier: 20, closed_warehouse_ids: ['nope'] });
    expect(bad.status).toBe(400);
    const zone = await t.api('admin').post('/api/twin/simulate').send({ blocked_zones: [{ lat: 95, lng: 80, radius_km: 2 }] });
    expect(zone.status).toBe(400);
  });

  it('captures, lists and loads snapshots', async () => {
    const cap = await t.api('admin').post('/api/twin/snapshots');
    expect(cap.status).toBe(201);
    const list = await t.api('relief').get('/api/twin/snapshots?hours=24');
    expect(list.status).toBe(200);
    expect(list.body.snapshots.some((s: any) => s.id === cap.body.id)).toBe(true);
    const one = await t.api('relief').get(`/api/twin/snapshots/${cap.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body.state.kpis).toEqual(cap.body.kpis);
    expect((await t.api('admin').get('/api/twin/snapshots/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('saves, lists, opens and deletes scenarios', async () => {
    expect((await t.api('admin').post('/api/twin/scenarios').send({ name: 'x', params: {} })).status).toBe(400);
    const saved = await t.api('authority').post('/api/twin/scenarios').send({ name: 'Very heavy rain', description: 'Committee demo', params: { rainfall_mm: 150 } });
    expect(saved.status).toBe(201);
    expect(saved.body.summary.scenario.risk_score).toBeGreaterThanOrEqual(saved.body.summary.baseline.risk_score);
    const list = await t.api('relief').get('/api/twin/scenarios');
    expect(list.body.scenarios[0].name).toBe('Very heavy rain');
    const one = await t.api('relief').get(`/api/twin/scenarios/${saved.body.id}`);
    expect(one.body.result.params.rainfall_mm).toBe(150);
    expect((await t.api('relief').delete(`/api/twin/scenarios/${saved.body.id}`)).status).toBe(403);
    expect((await t.api('authority').delete(`/api/twin/scenarios/${saved.body.id}`)).status).toBe(200);
    expect((await t.api('authority').get(`/api/twin/scenarios/${saved.body.id}`)).status).toBe(404);
  });
});
