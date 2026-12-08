import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission } from '../auth/auth.js';
import { asyncHandler, notFound } from '../utils/errors.js';
import { lat, lng, uuid } from '../utils/validation.js';
import { CATEGORIES } from '../services/twin.js';
import { DEFAULT_SCENARIO, runScenario, SIM_ASSUMPTIONS, ASSUMPTION_NOTES, SIM_DISCLAIMER, type ScenarioParams } from '../services/twinSim.js';

const point = z.object({ lat, lng });

export const scenarioSchema = z.object({
  horizon_hours: z.coerce.number().int().min(6, 'Horizon must be at least 6 hours.').max(168, 'Horizon can be at most 168 hours (7 days).').default(72),
  demand_multiplier: z.coerce.number().min(0.25).max(5).default(1),
  rainfall_mm: z.coerce.number().min(0).max(600).default(0),
  closed_warehouse_ids: z.array(uuid).max(50).default([]),
  closed_facility_ids: z.array(uuid).max(100).default([]),
  unavailable_vehicle_ids: z.array(uuid).max(100).default([]),
  blocked_zones: z
    .array(point.extend({ radius_km: z.coerce.number().min(0.2).max(50), label: z.string().trim().max(80).nullish() }))
    .max(20)
    .default([]),
  displaced_people: z.coerce.number().int().min(0).max(200_000).default(0),
  displaced_at: point.nullish().transform((v) => v ?? null),
  restocks: z
    .array(z.object({ warehouse_id: uuid, category: z.enum(CATEGORIES), units: z.coerce.number().int().min(1).max(10_000_000), at_hour: z.coerce.number().int().min(0).max(168) }))
    .max(50)
    .default([]),
});

const saveSchema = z.object({
  name: z.string().trim().min(3, 'Name must be at least 3 characters.').max(120),
  description: z.string().trim().max(1000).nullish(),
  params: scenarioSchema,
});

const summaryOf = (r: ReturnType<typeof runScenario>) => ({ baseline: r.baseline.kpis, scenario: r.scenario.kpis });

/** Digital twin: live state, recorded snapshots for replay, and what-if simulation. */
export function twinRoutes(ctx: AppContext) {
  const r = Router();
  const view = requirePermission('viewTwin');
  const simulate = requirePermission('runSimulation');

  r.get('/state', view, asyncHandler(async (_req, res) => {
    res.json(await ctx.twin.state());
  }));

  r.get('/snapshots', view, asyncHandler(async (req, res) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(1000).default(200), hours: z.coerce.number().min(1).max(24 * 30).optional() }).parse(req.query);
    const since = q.hours ? new Date(Date.now() - q.hours * 3_600_000) : null;
    res.json({ snapshots: await ctx.twin.listSnapshots({ limit: q.limit, since }) });
  }));

  r.get('/snapshots/:id', view, asyncHandler(async (req, res) => {
    const snap = await ctx.twin.getSnapshot(uuid.parse(req.params.id));
    if (!snap) throw notFound('Snapshot');
    res.json(snap);
  }));

  r.post('/snapshots', simulate, asyncHandler(async (req, res) => {
    const out = await ctx.twin.capture('manual', req.user!.id);
    res.status(201).json(out.snapshot);
  }));

  r.get('/simulation/defaults', view, (_req, res) => {
    res.json({ params: DEFAULT_SCENARIO, assumptions: SIM_ASSUMPTIONS, assumption_notes: ASSUMPTION_NOTES, disclaimer: SIM_DISCLAIMER });
  });

  /** Runs a what-if scenario from the current live state without saving it. */
  r.post('/simulate', simulate, asyncHandler(async (req, res) => {
    const params = scenarioSchema.parse(req.body ?? {}) as ScenarioParams;
    const state = await ctx.twin.state();
    res.json(runScenario(state, params));
  }));

  r.get('/scenarios', view, asyncHandler(async (_req, res) => {
    const { rows } = await ctx.db.query(
      `select s.id, s.name, s.description, s.params, s.summary, s.based_on_snapshot_at, s.created_at, u.full_name as created_by_name
         from twin_scenarios s left join users u on u.id = s.created_by order by s.created_at desc limit 100`,
    );
    res.json({ scenarios: rows });
  }));

  r.get('/scenarios/:id', view, asyncHandler(async (req, res) => {
    const { rows } = await ctx.db.query(
      `select s.*, u.full_name as created_by_name from twin_scenarios s left join users u on u.id = s.created_by where s.id = $1`,
      [uuid.parse(req.params.id)],
    );
    if (!rows[0]) throw notFound('Scenario');
    res.json(rows[0]);
  }));

  /** Runs the scenario against the current state and stores inputs + results. */
  r.post('/scenarios', simulate, asyncHandler(async (req, res) => {
    const body = saveSchema.parse(req.body ?? {});
    const state = await ctx.twin.state();
    const result = runScenario(state, body.params as ScenarioParams);
    const { rows } = await ctx.db.query(
      `insert into twin_scenarios (name, description, params, summary, result, based_on_snapshot_at, created_by)
       values ($1,$2,$3,$4,$5,$6,$7) returning id, name, description, params, summary, based_on_snapshot_at, created_at`,
      [body.name, body.description ?? null, JSON.stringify(body.params), JSON.stringify(summaryOf(result)), JSON.stringify(result), state.generated_at, req.user!.id],
    );
    ctx.realtime.change('twin', 'created', rows[0].id);
    res.status(201).json({ ...rows[0], result });
  }));

  r.delete('/scenarios/:id', simulate, asyncHandler(async (req, res) => {
    const { rowCount } = await ctx.db.query(`delete from twin_scenarios where id = $1`, [uuid.parse(req.params.id)]);
    if (!rowCount) throw notFound('Scenario');
    ctx.realtime.change('twin', 'deleted', String(req.params.id));
    res.json({ ok: true });
  }));

  return r;
}
