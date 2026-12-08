import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { asyncHandler } from '../utils/errors.js';
import { parseId } from '../utils/validation.js';

/** Visibility rule: personal notifications, or broadcasts to the user's role (null roles = all staff). */
const VISIBLE = `(n.target_user_id = $1 or (n.target_user_id is null and ((n.target_roles is null and $2 <> 'public') or $2 = any(n.target_roles))))`;

export function notificationRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/', asyncHandler(async (req, res) => {
    const q = z.object({ unread: z.enum(['true']).optional(), type: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const params: unknown[] = [req.user!.id, req.user!.role];
    let extra = '';
    if (q.unread) extra += ' and nr.notification_id is null';
    if (q.type) { params.push(q.type); extra += ` and n.type = $${params.length}`; }
    params.push(q.limit);
    const [list, count] = await Promise.all([
      ctx.db.query(
        `select n.*, nr.read_at, (nr.notification_id is not null) as is_read from notifications n
           left join notification_reads nr on nr.notification_id = n.id and nr.user_id = $1
          where ${VISIBLE} ${extra} order by n.created_at desc limit $${params.length}`,
        params,
      ),
      ctx.db.query<any>(
        `select count(*)::int as unread from notifications n left join notification_reads nr on nr.notification_id = n.id and nr.user_id = $1
          where ${VISIBLE} and nr.notification_id is null`,
        [req.user!.id, req.user!.role],
      ),
    ]);
    res.json({ notifications: list.rows, unread: count.rows[0].unread });
  }));

  r.post('/:id/read', asyncHandler(async (req, res) => {
    await ctx.db.query(`insert into notification_reads (notification_id, user_id) values ($1, $2) on conflict do nothing`, [parseId(req.params.id), req.user!.id]);
    res.json({ ok: true });
  }));

  r.post('/read-all', asyncHandler(async (req, res) => {
    const { rowCount } = await ctx.db.query(
      `insert into notification_reads (notification_id, user_id)
       select n.id, $1 from notifications n where ${VISIBLE} on conflict do nothing`,
      [req.user!.id, req.user!.role],
    );
    res.json({ ok: true, marked: rowCount });
  }));

  return r;
}
