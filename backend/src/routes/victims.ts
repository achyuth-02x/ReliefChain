import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission } from '../auth/auth.js';
import { asyncHandler, notFound } from '../utils/errors.js';
import { optionalText, optionalUuid, parseId, patchOf } from '../utils/validation.js';
import { createVictim, overridePriority, recalculateAll, updateVictimNeeds } from '../services/victims.js';
import { evaluatePriority, PRIORITIES, PRIORITY_LABELS, VULNERABILITIES } from '../services/priority.js';

const nullableCoord = (min: number, max: number) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(min).max(max).nullable());

export const victimBase = z.object({
    full_name: optionalText(120),
    is_anonymous: z.boolean().default(false),
    contact_phone: z.union([z.string().trim().regex(/^[+\d][\d\s-]{6,19}$/, 'Enter a valid phone number.'), z.literal(''), z.null()]).optional().transform((v) => v || null),
    disaster_id: optionalUuid,
    location_name: z.string().trim().min(2, 'Enter the location.').max(200),
    lat: nullableCoord(-90, 90).optional(),
    lng: nullableCoord(-180, 180).optional(),
    family_members: z.coerce.number().int().min(1, 'At least 1 person.').max(100),
    medical_emergency: z.enum(['none', 'minor', 'serious', 'critical']),
    medical_notes: optionalText(2000),
    food_need: z.enum(['none', 'low', 'high']),
    water_need: z.enum(['none', 'low', 'high']),
    shelter_need: z.enum(['none', 'temporary', 'urgent']),
    vulnerabilities: z.array(z.enum(VULNERABILITIES)).max(VULNERABILITIES.length).default([]),
    trapped_or_unsafe: z.boolean().default(false),
});

export const victimSchema = victimBase
  .refine((v) => v.is_anonymous || !!v.full_name, { message: 'Enter a name or mark the case as anonymous.', path: ['full_name'] })
  .refine((v) => (v.lat == null) === (v.lng == null), { message: 'Provide both latitude and longitude, or neither.', path: ['lng'] });

const victimPatch = patchOf(victimBase);

const ASSISTANCE = ['registered', 'assistance_assigned', 'in_progress', 'assisted', 'closed'] as const;

export function victimRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/', requirePermission('viewVictims'), asyncHandler(async (req, res) => {
    const q = z
      .object({
        priority: z.enum(PRIORITIES).optional(),
        status: z.enum(ASSISTANCE).optional(),
        disaster_id: optionalUuid,
        medical: z.enum(['true', 'false']).optional(),
        search: z.string().trim().max(100).optional(),
      })
      .parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    // Medical teams only see medical cases.
    if (req.user!.role === 'medical_team' || q.medical === 'true') where.push(`v.medical_emergency <> 'none'`);
    if (q.priority) { params.push(q.priority); where.push(`v.priority = $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`v.assistance_status = $${params.length}`); }
    if (q.disaster_id) { params.push(q.disaster_id); where.push(`v.disaster_id = $${params.length}`); }
    if (q.search) { params.push(`%${q.search}%`); where.push(`(v.case_ref ilike $${params.length} or v.full_name ilike $${params.length} or v.location_name ilike $${params.length})`); }
    const { rows } = await ctx.db.query(
      `select v.*, d.title as disaster_title from victims v left join disasters d on d.id = v.disaster_id
        ${where.length ? 'where ' + where.join(' and ') : ''}
        order by v.priority asc, v.priority_score desc, v.created_at desc limit 500`,
      params,
    );
    res.json({ victims: rows });
  }));

  /** Preview the recommendation without saving (used by the registration form). */
  r.post('/preview-priority', requirePermission('registerVictim'), asyncHandler(async (req, res) => {
    const body = victimSchema.parse(req.body);
    res.json(evaluatePriority(body, await ctx.settings.priorityRules()));
  }));

  r.get('/:id', requirePermission('viewVictims'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const v = (await ctx.db.query<any>(`select v.*, d.title as disaster_title from victims v left join disasters d on d.id = v.disaster_id where v.id = $1`, [id])).rows[0];
    if (!v || (req.user!.role === 'medical_team' && v.medical_emergency === 'none')) throw notFound('Victim');
    const history = await ctx.db.query(
      `select h.*, u.full_name as changed_by_name, u.role as changed_by_role from victim_priority_history h left join users u on u.id = h.changed_by
        where h.victim_id = $1 order by h.created_at desc`,
      [id],
    );
    res.json({ victim: v, history: history.rows, labels: PRIORITY_LABELS });
  }));

  r.post('/', requirePermission('registerVictim'), asyncHandler(async (req, res) => {
    const body = victimSchema.parse(req.body);
    res.status(201).json(await createVictim(ctx, body, req.user!, 'field_registration'));
  }));

  r.patch('/:id', requirePermission('updateVictim'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = victimPatch
      .extend({ assistance_status: z.enum(ASSISTANCE).optional() })
      .parse(req.body);
    res.json({ victim: await updateVictimNeeds(ctx, id, body as any, req.user!) });
  }));

  r.post('/:id/override', requirePermission('overridePriority'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z
      .object({ priority: z.enum(PRIORITIES), reason: z.string().trim().min(10, 'Explain the override in at least 10 characters.').max(1000) })
      .parse(req.body);
    res.json({ victim: await overridePriority(ctx, id, body.priority, body.reason, req.user!) });
  }));

  r.post('/:id/medical', requirePermission('updateMedical'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z
      .object({ medical_status: z.enum(['awaiting', 'in_treatment', 'treated', 'referred']), medical_notes: optionalText(2000) })
      .parse(req.body);
    const { rows } = await ctx.db.query(
      `update victims set medical_status = $2, medical_notes = coalesce($3, medical_notes),
          assistance_status = case when $2 in ('in_treatment') and assistance_status = 'registered' then 'in_progress' else assistance_status end
        where id = $1 and medical_emergency <> 'none' returning *`,
      [id, body.medical_status, body.medical_notes],
    );
    if (!rows[0]) throw notFound('Medical case');
    ctx.realtime.change('victim', 'updated', id);
    res.json({ victim: rows[0] });
  }));

  r.post('/recalculate', requirePermission('manageSettings'), asyncHandler(async (req, res) => {
    res.json(await recalculateAll(ctx, req.user!));
  }));

  return r;
}
