import type { AppContext } from '../context.js';
import type { AuthUser } from '../auth/auth.js';
import { conflict, notFound } from '../utils/errors.js';
import { codes } from './codes.js';

export interface DisasterInput {
  title: string;
  disaster_type: string;
  severity: 'low' | 'moderate' | 'high' | 'critical';
  description?: string | null;
  region?: string | null;
  lat: number;
  lng: number;
  affected_people?: number;
  people_rescued?: number;
  started_at?: string | null;
  status?: 'reported' | 'verified' | 'active' | 'contained' | 'closed';
}

export async function createDisaster(ctx: AppContext, input: DisasterInput, actor: AuthUser | null, source: 'official' | 'public_report' | 'demo' = 'official') {
  const isPublic = source === 'public_report';
  const status = isPublic ? 'reported' : input.status ?? 'active';
  const { rows } = await ctx.db.query<any>(
    `insert into disasters (code, title, disaster_type, severity, status, description, region, lat, lng, affected_people, people_rescued,
        started_at, source, reported_by, verified_by, is_demo)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12::timestamptz, now()),$13,$14,$15,$16) returning *`,
    [codes.disaster(), input.title, input.disaster_type, input.severity, status, input.description ?? null, input.region ?? null, input.lat, input.lng,
      input.affected_people ?? 0, input.people_rescued ?? 0, input.started_at ?? null, source, actor?.id ?? null,
      !isPublic && status !== 'reported' ? actor?.id ?? null : null, source === 'demo'],
  );
  const d = rows[0];
  await ctx.notify.create(
    isPublic
      ? {
          type: 'disaster_alert',
          severity: 'warning',
          title: `Public report needs verification: ${d.title}`,
          message: `A public user reported a ${d.disaster_type} near ${d.region ?? `${d.lat.toFixed(3)}, ${d.lng.toFixed(3)}`}. Verify before responding.`,
          entityType: 'disaster',
          entityId: d.id,
          targetRoles: ['admin', 'authority'],
        }
      : {
          type: 'disaster_alert',
          severity: d.severity === 'critical' || d.severity === 'high' ? 'critical' : 'warning',
          title: `New ${d.severity} ${d.disaster_type}: ${d.title}`,
          message: `${d.region ?? 'Location on map'} · ${d.affected_people.toLocaleString('en-IN')} people affected.`,
          entityType: 'disaster',
          entityId: d.id,
        },
  );
  if (isPublic) ctx.realtime.change('disaster', 'created', d.id, [`user:${actor?.id}`]);
  else ctx.realtime.broadcast('disaster', 'created', d.id);
  return d;
}

export async function setDisasterStatus(ctx: AppContext, id: string, status: string, actor: AuthUser) {
  const cur = (await ctx.db.query<any>('select * from disasters where id = $1', [id])).rows[0];
  if (!cur) throw notFound('Disaster');
  if (cur.status === status) throw conflict(`The incident is already ${status}.`);
  const { rows } = await ctx.db.query<any>(
    `update disasters set status = $2, verified_by = case when $2 in ('verified','active') and verified_by is null then $3 else verified_by end,
        ended_at = case when $2 = 'closed' then now() else ended_at end where id = $1 returning *`,
    [id, status, actor.id],
  );
  if (cur.status === 'reported' && ['verified', 'active'].includes(status)) {
    await ctx.notify.create({
      type: 'disaster_alert',
      severity: rows[0].severity === 'critical' || rows[0].severity === 'high' ? 'critical' : 'warning',
      title: `Verified ${rows[0].disaster_type}: ${rows[0].title}`,
      message: `The reported incident has been verified and is now ${status}.`,
      entityType: 'disaster',
      entityId: id,
    });
  }
  ctx.realtime.broadcast('disaster', 'updated', id);
  return rows[0];
}
