import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AuthService, requirePermission, ROLES } from '../auth/auth.js';
import { asyncHandler, badRequest, conflict, HttpError, notFound } from '../utils/errors.js';
import { optionalUuid, parseId } from '../utils/validation.js';

export function userRoutes(ctx: AppContext) {
  const r = Router();
  r.use(requirePermission('manageUsers'));

  r.get('/', asyncHandler(async (_req, res) => {
    const { rows } = await ctx.db.query(
      `select u.id, u.email, u.full_name, u.role, u.phone, u.relief_team_id, u.is_active, u.last_login_at, u.created_at, u.is_demo,
              t.name as team_name from users u left join relief_teams t on t.id = u.relief_team_id order by u.created_at`,
    );
    res.json({ users: rows });
  }));

  /** Create staff accounts (local auth mode). In Supabase mode, users sign up and an admin assigns the role. */
  r.post('/', asyncHandler(async (req, res) => {
    if (ctx.auth.mode !== 'local') throw new HttpError(400, 'In Supabase mode, ask the person to sign up, then assign their role here.', 'wrong_auth_mode');
    const body = z
      .object({
        email: z.string().trim().email(),
        full_name: z.string().trim().min(2).max(120),
        password: z.string().min(8).max(128).regex(/[A-Za-z]/).regex(/\d/),
        role: z.enum(ROLES),
        relief_team_id: optionalUuid,
      })
      .parse(req.body);
    if (body.role === 'relief_team' && !body.relief_team_id) throw badRequest('Relief team members must be assigned to a team.');
    const { rows } = await ctx.db.query(
      `insert into users (email, full_name, role, relief_team_id, password_hash) values (lower($1),$2,$3,$4,$5)
       returning id, email, full_name, role, relief_team_id, is_active, created_at`,
      [body.email, body.full_name, body.role, body.relief_team_id, await AuthService.hashPassword(body.password)],
    );
    ctx.realtime.change('user', 'created', rows[0].id);
    res.status(201).json({ user: rows[0] });
  }));

  r.patch('/:id', asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ role: z.enum(ROLES).optional(), is_active: z.boolean().optional(), relief_team_id: optionalUuid }).parse(req.body);
    const target = (await ctx.db.query<any>('select * from users where id = $1', [id])).rows[0];
    if (!target) throw notFound('User');
    if (id === req.user!.id && (body.role && body.role !== 'admin' || body.is_active === false)) {
      throw conflict('You cannot remove your own administrator access or deactivate yourself.');
    }
    if ((body.role && body.role !== 'admin') || body.is_active === false) {
      if (target.role === 'admin') {
        const others = (await ctx.db.query<any>(`select count(*)::int as n from users where role = 'admin' and is_active and id <> $1`, [id])).rows[0].n;
        if (others === 0) throw conflict('At least one active administrator must remain.');
      }
    }
    const newRole = body.role ?? target.role;
    const teamId = 'relief_team_id' in req.body ? body.relief_team_id : target.relief_team_id;
    if (newRole === 'relief_team' && !teamId) throw badRequest('Relief team members must be assigned to a team.');
    const { rows } = await ctx.db.query(
      `update users set role = $2, is_active = coalesce($3, is_active), relief_team_id = $4 where id = $1
       returning id, email, full_name, role, relief_team_id, is_active`,
      [id, newRole, body.is_active ?? null, newRole === 'relief_team' ? teamId : teamId ?? null],
    );
    ctx.realtime.change('user', 'updated', id, [`user:${id}`]);
    res.json({ user: rows[0] });
  }));

  return r;
}
