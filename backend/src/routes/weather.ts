import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { asyncHandler } from '../utils/errors.js';
import { lat, lng } from '../utils/validation.js';
import { RISK_DISCLAIMER } from '../services/risk.js';
import { WeatherService } from '../services/weather.js';

export function weatherRoutes(ctx: AppContext) {
  const r = Router();

  /** Forecast + experimental risk for any location. */
  r.get('/', asyncHandler(async (req, res) => {
    const q = z
      .object({ lat, lng, label: z.string().trim().max(120).optional(), refresh: z.enum(['true', 'false']).optional() })
      .parse(req.query);
    res.json(await ctx.weather.getForecast({ lat: q.lat, lng: q.lng, label: q.label ?? null }, q.refresh === 'true'));
  }));

  /** Cached forecasts + risk for every active disaster region (does not call the provider). */
  r.get('/regions', asyncHandler(async (_req, res) => {
    const [disasters, forecasts] = await Promise.all([
      ctx.db.query<any>(`select id as disaster_id, title, disaster_type, lat, lng, region from disasters where status in ('verified','active') order by started_at desc`),
      ctx.db.query<any>(`select location_key, risk_level, risk_score, risk_reasons, fetched_at, payload->'current' as current from weather_forecasts`),
    ]);
    const byKey = new Map(forecasts.rows.map((f) => [f.location_key, f]));
    const regions = disasters.rows.map((d) => {
      const f = byKey.get(WeatherService.key(d.lat, d.lng));
      return { ...d, risk_level: f?.risk_level ?? null, risk_score: f?.risk_score ?? null, risk_reasons: f?.risk_reasons ?? [], fetched_at: f?.fetched_at ?? null, current: f?.current ?? null };
    });
    res.json({ regions, disclaimer: RISK_DISCLAIMER });
  }));

  return r;
}
