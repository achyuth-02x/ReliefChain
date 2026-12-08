import express, { Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { AppContext } from './context.js';
import { authMiddleware, requireRole, STAFF_ROLES } from './auth/auth.js';
import { asyncHandler, errorHandler, forbidden, notFound } from './utils/errors.js';
import { authRoutes } from './routes/auth.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { disasterRoutes } from './routes/disasters.js';
import { mapRoutes } from './routes/map.js';
import { weatherRoutes } from './routes/weather.js';
import { assessmentRoutes } from './routes/assessments.js';
import { victimRoutes } from './routes/victims.js';
import { inventoryRoutes } from './routes/inventory.js';
import { allocationRoutes, gpsRoutes } from './routes/allocations.js';
import { blockchainRoutes } from './routes/blockchain.js';
import { notificationRoutes } from './routes/notifications.js';
import { reportRoutes } from './routes/reports.js';
import { userRoutes } from './routes/users.js';
import { settingsRoutes } from './routes/settings.js';
import { publicRoutes } from './routes/public.js';
import { twinRoutes } from './routes/twin.js';
import { systemStatus } from './routes/health.js';

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, cb) => {
        // Allow same-origin / curl (no Origin header) and configured frontends.
        if (!origin || ctx.config.corsOrigins.includes(origin) || ctx.config.corsOrigins.includes('*')) return cb(null, true);
        cb(null, false);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', asyncHandler(async (_req, res) => {
    const status = await systemStatus(ctx);
    res.status(status.database.ok ? 200 : 503).json({ ok: status.database.ok, ...status });
  }));

  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/public', publicRoutes(ctx));

  // Everything below requires a signed-in user.
  const api = Router();
  api.use(authMiddleware(ctx.auth));
  api.use('/dashboard', dashboardRoutes(ctx));
  api.use('/disasters', disasterRoutes(ctx));
  api.use('/map', mapRoutes(ctx));
  api.use('/weather', weatherRoutes(ctx));
  api.use('/assessments', assessmentRoutes(ctx));
  api.use('/victims', victimRoutes(ctx));
  api.use('/allocations', allocationRoutes(ctx));
  api.use('/vehicles', gpsRoutes(ctx));
  api.use('/blockchain', blockchainRoutes(ctx));
  api.use('/notifications', notificationRoutes(ctx));
  api.use('/reports', reportRoutes(ctx));
  api.use('/users', userRoutes(ctx));
  api.use('/settings', settingsRoutes(ctx));
  api.use('/twin', twinRoutes(ctx));
  api.use('/', inventoryRoutes(ctx));

  /** Uploaded images are served only to authorised staff (never publicly). */
  api.get('/files/:kind/:name', requireRole(...STAFF_ROLES), asyncHandler(async (req, res) => {
    const kind = String(req.params.kind);
    if (kind === 'proofs' && req.user!.role === 'medical_team') throw forbidden();
    const file = await ctx.files.read(`${kind}/${req.params.name}`);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(file.buffer);
  }));

  app.use('/api', api);
  app.use('/api', (_req, _res, next) => next(notFound('API endpoint')));
  app.use(errorHandler);
  return app;
}
