import type { AppContext } from '../context.js';

/** Status of every subsystem. Optional services report "offline" instead of failing. */
export async function systemStatus(ctx: AppContext) {
  let database: { ok: boolean; kind: string; description: string; error?: string };
  try {
    await ctx.db.query('select 1');
    database = { ok: true, kind: ctx.db.kind, description: ctx.db.description };
  } catch (err) {
    database = { ok: false, kind: ctx.db.kind, description: ctx.db.description, error: (err as Error).message };
  }
  const [ai, chain, weather] = await Promise.all([
    ctx.ai.health(),
    ctx.ledger.status().catch((err) => ({ state: 'offline', message: (err as Error).message })),
    ctx.db
      .query<any>('select max(fetched_at) as last_fetch, count(*)::int as locations from weather_forecasts')
      .then((r) => r.rows[0])
      .catch(() => null),
  ]);
  return {
    database,
    auth: { mode: ctx.auth.mode, jwtSecretGenerated: ctx.auth.mode === 'local' && ctx.config.jwtSecretGenerated },
    ai,
    blockchain: chain,
    weather: { provider: 'Open-Meteo', lastFetch: weather?.last_fetch ?? null, cachedLocations: weather?.locations ?? 0 },
    routing: { enabled: ctx.config.routingEnabled, provider: ctx.config.routingUrl },
    realtime: { connectedClients: ctx.realtime.connected },
    demoFeatures: ctx.config.demoFeatures,
    uptimeSeconds: Math.round((Date.now() - ctx.startedAt.getTime()) / 1000),
    version: '1.0.0',
  };
}
