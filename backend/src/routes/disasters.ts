import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission, STAFF_ROLES } from '../auth/auth.js';
import { asyncHandler, notFound } from '../utils/errors.js';
import { lat, lng, optionalText, parseId, isoDate, patchOf } from '../utils/validation.js';
import { createDisaster, setDisasterStatus } from '../services/disasters.js';

export const DISASTER_TYPES = ['flood', 'cyclone', 'earthquake', 'fire', 'landslide', 'drought', 'tsunami', 'heatwave', 'other'] as const;
export const SEVERITIES = ['low', 'moderate', 'high', 'critical'] as const;

export const disasterSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(160),
  disaster_type: z.enum(DISASTER_TYPES),
  severity: z.enum(SEVERITIES),
  description: optionalText(4000),
  region: optionalText(160),
  lat,
  lng,
  affected_people: z.coerce.number().int().min(0).max(100_000_000).default(0),
  people_rescued: z.coerce.number().int().min(0).max(100_000_000).default(0),
  started_at: isoDate,
  status: z.enum(['verified', 'active', 'contained', 'closed']).optional(),
});

const locationSchema = z.object({
  name: z.string().trim().min(2).max(160),
  location_type: z.enum(['village', 'town', 'city', 'zone']),
  zone_type: z.enum(['flood_zone', 'fire_zone', 'cyclone_zone', 'earthquake_zone', 'landslide_zone', 'other']).nullable().optional(),
  lat,
  lng,
  radius_m: z.coerce.number().int().positive().max(200_000).nullable().optional(),
  affected_population: z.coerce.number().int().min(0).default(0),
  damage_severity: z.enum(['none', 'low', 'moderate', 'high', 'critical']).default('moderate'),
});

export function disasterRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/', asyncHandler(async (req, res) => {
    const q = z
      .object({ status: z.string().optional(), type: z.enum(DISASTER_TYPES).optional(), search: z.string().trim().max(100).optional() })
      .parse(req.query);
    const isStaff = STAFF_ROLES.includes(req.user!.role);
    const where: string[] = [];
    const params: unknown[] = [];
    if (!isStaff) {
      params.push(req.user!.id);
      where.push(`(status in ('verified','active','contained') or reported_by = $${params.length})`);
    }
    if (q.status) {
      params.push(q.status.split(','));
      where.push(`status = any($${params.length}::text[])`);
    }
    if (q.type) {
      params.push(q.type);
      where.push(`disaster_type = $${params.length}`);
    }
    if (q.search) {
      params.push(`%${q.search}%`);
      where.push(`(title ilike $${params.length} or region ilike $${params.length} or code ilike $${params.length})`);
    }
    const { rows } = await ctx.db.query(
      `select d.*, (select count(*)::int from disaster_locations l where l.disaster_id = d.id) as location_count,
              (select count(*)::int from victims v where v.disaster_id = d.id) as victim_count
         from disasters d ${where.length ? 'where ' + where.join(' and ') : ''} order by started_at desc`,
      params,
    );
    res.json({ disasters: rows });
  }));

  r.get('/:id', asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = (await ctx.db.query<any>('select * from disasters where id = $1', [id])).rows[0];
    const isStaff = STAFF_ROLES.includes(req.user!.role);
    if (!d || (!isStaff && !['verified', 'active', 'contained'].includes(d.status) && d.reported_by !== req.user!.id)) throw notFound('Disaster');
    const [locations, facilities, assessments] = await Promise.all([
      ctx.db.query('select * from disaster_locations where disaster_id = $1 order by affected_population desc', [id]),
      ctx.db.query('select * from facilities where disaster_id = $1', [id]),
      isStaff
        ? ctx.db.query('select id, code, predicted_severity, corrected_severity, damaged_area_pct, analysis_mode, review_status, created_at from damage_assessments where disaster_id = $1 order by created_at desc', [id])
        : Promise.resolve({ rows: [] }),
    ]);
    res.json({ disaster: d, locations: locations.rows, facilities: facilities.rows, assessments: assessments.rows });
  }));

  r.post('/', requirePermission('createDisaster'), asyncHandler(async (req, res) => {
    const body = disasterSchema.parse(req.body);
    res.status(201).json({ disaster: await createDisaster(ctx, body, req.user!, 'official') });
  }));

  r.patch('/:id', requirePermission('updateDisaster'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = patchOf(disasterSchema.omit({ status: true })).parse(req.body);
    const entries = Object.entries(body).filter(([, v]) => v !== undefined);
    if (!entries.length) { res.json({ disaster: (await ctx.db.query('select * from disasters where id = $1', [id])).rows[0] }); return; }
    const sets = entries.map(([k], i) => `${k} = $${i + 2}`).join(', ');
    const { rows } = await ctx.db.query(`update disasters set ${sets} where id = $1 returning *`, [id, ...entries.map(([, v]) => v)]);
    if (!rows[0]) throw notFound('Disaster');
    ctx.realtime.broadcast('disaster', 'updated', id);
    res.json({ disaster: rows[0] });
  }));

  r.post('/:id/status', requirePermission('updateDisaster'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { status } = z.object({ status: z.enum(['verified', 'active', 'contained', 'closed', 'rejected']) }).parse(req.body);
    res.json({ disaster: await setDisasterStatus(ctx, id, status, req.user!) });
  }));

  r.post('/:id/locations', requirePermission('updateDisaster'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = locationSchema.parse(req.body);
    const exists = (await ctx.db.query('select 1 from disasters where id = $1', [id])).rows[0];
    if (!exists) throw notFound('Disaster');
    const { rows } = await ctx.db.query(
      `insert into disaster_locations (disaster_id, name, location_type, zone_type, lat, lng, radius_m, affected_population, damage_severity)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [id, body.name, body.location_type, body.zone_type ?? null, body.lat, body.lng, body.radius_m ?? null, body.affected_population, body.damage_severity],
    );
    ctx.realtime.broadcast('disaster', 'updated', id);
    res.status(201).json({ location: rows[0] });
  }));

  return r;
}
