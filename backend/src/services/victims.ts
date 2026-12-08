import type { AppContext } from '../context.js';
import type { AuthUser } from '../auth/auth.js';
import { conflict, forbidden, notFound } from '../utils/errors.js';
import { codes } from './codes.js';
import { evaluatePriority, PRIORITY_LABELS, type Priority, type PriorityInput } from './priority.js';

export interface VictimInput extends PriorityInput {
  full_name?: string | null;
  is_anonymous?: boolean;
  contact_phone?: string | null;
  disaster_id?: string | null;
  location_name: string;
  lat?: number | null;
  lng?: number | null;
  medical_notes?: string | null;
}

export async function createVictim(
  ctx: AppContext,
  input: VictimInput,
  actor: AuthUser | null,
  source: 'field_registration' | 'public_request' | 'demo' = 'field_registration',
) {
  const rules = await ctx.settings.priorityRules();
  const result = evaluatePriority(input, rules);
  const anonymous = input.is_anonymous || !input.full_name;
  const publicRef = source === 'public_request' ? codes.publicReference() : null;

  const { victim, note } = await ctx.db.transaction(async (tx) => {
    const { rows } = await tx.query<any>(
      `insert into victims (case_ref, public_reference, full_name, is_anonymous, contact_phone, disaster_id, location_name, lat, lng,
          family_members, medical_emergency, medical_notes, food_need, water_need, shelter_need, vulnerabilities, trapped_or_unsafe,
          medical_status, recommended_priority, priority, priority_score, priority_reasons, source, submitted_by, registered_by, is_demo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19,$20,$21,$22,$23,$24,$25) returning *`,
      [
        codes.victim(), publicRef, anonymous ? null : input.full_name, anonymous, input.contact_phone ?? null, input.disaster_id ?? null,
        input.location_name, input.lat ?? null, input.lng ?? null, input.family_members, input.medical_emergency, input.medical_notes ?? null,
        input.food_need, input.water_need, input.shelter_need, input.vulnerabilities, input.trapped_or_unsafe,
        input.medical_emergency === 'none' ? 'not_required' : 'awaiting',
        result.priority, result.score, JSON.stringify(result.reasons), source,
        source === 'public_request' ? actor?.id ?? null : null, source === 'public_request' ? null : actor?.id ?? null, source === 'demo',
      ],
    );
    const victim = rows[0];
    await tx.query(
      `insert into victim_priority_history (victim_id, change_type, new_priority, score, reasons, changed_by) values ($1,'initial',$2,$3,$4,$5)`,
      [victim.id, result.priority, result.score, JSON.stringify(result.reasons), actor?.id ?? null],
    );
    let note = null;
    if (result.priority === 'P1') {
      note = await ctx.notify.create(
        {
          type: 'critical_victim',
          severity: 'critical',
          title: `P1 case registered: ${victim.case_ref}`,
          message: `${PRIORITY_LABELS.P1} at ${input.location_name}. ${result.reasons.slice(0, 3).map((r) => r.label).join(', ')}.`,
          entityType: 'victim',
          entityId: victim.id,
          targetRoles: input.medical_emergency !== 'none' ? ['admin', 'authority', 'medical_team', 'relief_team'] : ['admin', 'authority', 'relief_team'],
        },
        tx,
      );
    }
    return { victim, note };
  });
  if (note) ctx.notify.emit(note);
  ctx.realtime.change('victim', 'created', victim.id, victim.submitted_by ? [`user:${victim.submitted_by}`] : []);
  return { victim, recommendation: result };
}

export async function updateVictimNeeds(ctx: AppContext, id: string, patch: Partial<VictimInput> & { assistance_status?: string }, actor: AuthUser) {
  const victim = await ctx.db.transaction(async (tx) => {
    const cur = (await tx.query<any>('select * from victims where id = $1 for update', [id])).rows[0];
    if (!cur) throw notFound('Victim');
    const merged = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    const result = evaluatePriority(merged, await ctx.settings.priorityRules());
    const newPriority: Priority = cur.priority_overridden ? cur.priority : result.priority;
    const { rows } = await tx.query<any>(
      `update victims set full_name = $2, contact_phone = $3, location_name = $4, lat = $5, lng = $6, family_members = $7,
          medical_emergency = $8, medical_notes = $9, food_need = $10, water_need = $11, shelter_need = $12, vulnerabilities = $13,
          trapped_or_unsafe = $14, assistance_status = $15, recommended_priority = $16, priority = $17, priority_score = $18,
          priority_reasons = $19, disaster_id = $20,
          medical_status = case when $8 <> 'none' and medical_status = 'not_required' then 'awaiting' else medical_status end
        where id = $1 returning *`,
      [id, merged.is_anonymous ? null : merged.full_name, merged.contact_phone, merged.location_name, merged.lat, merged.lng, merged.family_members,
        merged.medical_emergency, merged.medical_notes, merged.food_need, merged.water_need, merged.shelter_need, merged.vulnerabilities,
        merged.trapped_or_unsafe, merged.assistance_status, result.priority, newPriority, result.score, JSON.stringify(result.reasons), merged.disaster_id],
    );
    if (result.priority !== cur.recommended_priority || newPriority !== cur.priority) {
      await tx.query(
        `insert into victim_priority_history (victim_id, change_type, old_priority, new_priority, score, reasons, changed_by) values ($1,'recalculated',$2,$3,$4,$5,$6)`,
        [id, cur.priority, newPriority, result.score, JSON.stringify(result.reasons), actor.id],
      );
    }
    return rows[0];
  });
  ctx.realtime.change('victim', 'updated', id, victim.submitted_by ? [`user:${victim.submitted_by}`] : []);
  return victim;
}

export async function overridePriority(ctx: AppContext, id: string, priority: Priority, reason: string, actor: AuthUser) {
  const victim = await ctx.db.transaction(async (tx) => {
    const cur = (await tx.query<any>('select * from victims where id = $1 for update', [id])).rows[0];
    if (!cur) throw notFound('Victim');
    if (actor.role === 'medical_team' && cur.medical_emergency === 'none') throw forbidden('Medical team members can only override priority for medical cases.');
    if (cur.priority === priority) throw conflict(`This case is already ${priority}.`);
    const { rows } = await tx.query<any>(
      `update victims set priority = $2, priority_overridden = ($2 <> recommended_priority) where id = $1 returning *`,
      [id, priority],
    );
    await tx.query(
      `insert into victim_priority_history (victim_id, change_type, old_priority, new_priority, score, reasons, override_reason, changed_by)
       values ($1,'override',$2,$3,$4,$5,$6,$7)`,
      [id, cur.priority, priority, cur.priority_score, cur.priority_reasons ? JSON.stringify(cur.priority_reasons) : '[]', reason, actor.id],
    );
    return rows[0];
  });
  ctx.realtime.change('victim', 'updated', id);
  return victim;
}

/** Re-runs the rules for every open case (after an administrator edits them). Overrides are kept. */
export async function recalculateAll(ctx: AppContext, actor: AuthUser) {
  const rules = await ctx.settings.priorityRules();
  const { rows } = await ctx.db.query<any>(`select * from victims where assistance_status not in ('assisted','closed')`);
  let changed = 0;
  for (const v of rows) {
    const r = evaluatePriority(v, rules);
    const newPriority = v.priority_overridden ? v.priority : r.priority;
    if (r.priority === v.recommended_priority && r.score === v.priority_score) continue;
    await ctx.db.transaction(async (tx) => {
      await tx.query(`update victims set recommended_priority = $2, priority = $3, priority_score = $4, priority_reasons = $5 where id = $1`, [v.id, r.priority, newPriority, r.score, JSON.stringify(r.reasons)]);
      await tx.query(
        `insert into victim_priority_history (victim_id, change_type, old_priority, new_priority, score, reasons, changed_by) values ($1,'recalculated',$2,$3,$4,$5,$6)`,
        [v.id, v.priority, newPriority, r.score, JSON.stringify(r.reasons), actor.id],
      );
    });
    changed++;
  }
  ctx.realtime.change('victim', 'updated');
  return { checked: rows.length, changed };
}
