import { createServer } from 'node:http';
import { config } from './config.js';
import { createContext } from './context.js';
import { createApp } from './app.js';
import { runMigrations } from './db/migrate.js';
import { seedDemoData } from './db/seed.js';
import { checkDelays, stopAllReplays } from './services/logistics.js';

async function main() {
  const ctx = createContext(config);
  console.log(`[db] using ${ctx.db.description}`);
  await runMigrations(ctx.db, config.migrationsDir);

  const { rows } = await ctx.db.query<{ n: number }>('select count(*)::int as n from users');
  if (rows[0].n === 0) {
    if (config.authMode === 'local' && config.demoFeatures) {
      console.log('[seed] empty database: loading demonstration data...');
      await seedDemoData(ctx);
    } else {
      console.log('[seed] empty database. Run "npm run seed" for demo data, or set ADMIN_EMAILS and sign up.');
    }
  }

  const app = createApp(ctx);
  const server = createServer(app);
  ctx.realtime.attach(server, config.corsOrigins, (token) => ctx.auth.authenticate(token));

  const timers: NodeJS.Timeout[] = [];
  if (config.backgroundJobs) {
    const safe = (name: string, fn: () => Promise<unknown>) => () => fn().catch((e) => console.warn(`[job:${name}]`, (e as Error).message));
    timers.push(setInterval(safe('chain', () => ctx.ledger.scheduleAnchor()), 15_000));
    timers.push(setInterval(safe('delays', () => checkDelays(ctx)), 60_000));
    timers.push(setInterval(safe('weather', () => ctx.weather.refreshActiveDisasters()), config.weatherCacheMinutes * 60_000));
    timers.push(setInterval(safe('twin', () => ctx.twin.capture('scheduled')), config.twinSnapshotMinutes * 60_000));
    // Keep the digital twin in sync: record a snapshot shortly after data changes (rate-limited).
    ctx.realtime.onChange((e) => { if (e.entity !== 'twin' && e.entity !== 'notification') ctx.twin.notifyChange(); });
    setTimeout(safe('twin', () => ctx.twin.capture('startup')), 5_000);
    setTimeout(safe('chain', () => ctx.ledger.scheduleAnchor()), 1_000);
    setTimeout(safe('weather', () => ctx.weather.refreshActiveDisasters()), 3_000);
  }

  server.listen(config.port, async () => {
    console.log(`\n  Backend API ready on http://localhost:${config.port}/api`);
    console.log(`  Auth mode: ${ctx.auth.mode}${ctx.auth.mode === 'local' && config.jwtSecretGenerated ? ' (JWT_SECRET not set: sessions reset on restart)' : ''}`);
    const chain = await ctx.ledger.status();
    console.log(`  Blockchain: ${chain.state}: ${chain.message}`);
    const ai = await ctx.ai.health();
    console.log(`  AI service: ${!ai.online ? ai.message : 'fallback' in ai && ai.fallback ? `built-in analyser (Python AI service not running)` : `online (${ai.mode}, ${ai.model_name})`}\n`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[server] ${signal} received, shutting down...`);
    timers.forEach(clearInterval);
    stopAllReplays();
    ctx.twin.stop();
    ctx.realtime.close();
    server.close();
    await ctx.db.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] failed to start:', err);
  process.exit(1);
});
