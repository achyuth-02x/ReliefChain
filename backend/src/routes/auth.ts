import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { authMiddleware, PERMISSIONS, ROLE_LABELS } from '../auth/auth.js';
import { asyncHandler } from '../utils/errors.js';

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter.')
  .regex(/\d/, 'Password must contain a number.');

export function authRoutes(ctx: AppContext) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: ctx.config.isTest ? 1000 : 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many attempts. Please wait a few minutes.' } } });

  r.get('/config', (_req, res) => {
    res.json({
      mode: ctx.auth.mode,
      supabaseUrl: ctx.auth.mode === 'supabase' ? ctx.config.supabaseUrl : null,
      // The anon key is designed to be public; it only works together with RLS policies.
      supabaseAnonKey: ctx.auth.mode === 'supabase' ? ctx.config.supabaseAnonKey : null,
      demoAccounts: ctx.auth.mode === 'local' && ctx.config.demoFeatures,
    });
  });

  r.post('/login', limiter, asyncHandler(async (req, res) => {
    const body = z.object({ email: z.string().trim().email('Enter a valid email address.'), password: z.string().min(1, 'Enter your password.') }).parse(req.body);
    res.json(await ctx.auth.login(body.email, body.password));
  }));

  r.post('/register', limiter, asyncHandler(async (req, res) => {
    const body = z
      .object({
        email: z.string().trim().email('Enter a valid email address.'),
        password,
        full_name: z.string().trim().min(2, 'Enter your full name.').max(120),
        phone: z.union([z.string().trim().regex(/^[+\d][\d\s-]{6,19}$/, 'Enter a valid phone number.'), z.literal('')]).optional(),
      })
      .parse(req.body);
    // Self-registration always creates a Public User. Administrators assign other roles.
    const user = await ctx.auth.register({ ...body, phone: body.phone || null }, 'public');
    ctx.realtime.change('user', 'created', user.id);
    res.status(201).json({ token: ctx.auth.issueToken(user), user });
  }));

  r.get('/me', authMiddleware(ctx.auth), (req, res) => {
    const role = req.user!.role;
    const permissions = Object.entries(PERMISSIONS)
      .filter(([, roles]) => (roles as string[]).includes(role))
      .map(([p]) => p);
    res.json({ user: req.user, roleLabel: ROLE_LABELS[role], permissions });
  });

  return r;
}
