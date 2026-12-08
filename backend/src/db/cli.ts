import { rmSync } from 'node:fs';
import { config } from '../config.js';
import { createContext } from '../context.js';
import { runMigrations } from './migrate.js';
import { seedDemoData } from './seed.js';

const command = process.argv[2];

async function main() {
  if (command === 'reset' && !config.databaseUrl) {
    rmSync(config.pgliteDataDir, { recursive: true, force: true });
    console.log(`[db] removed embedded database at ${config.pgliteDataDir}`);
  }
  const ctx = createContext(config);
  console.log(`[db] using ${ctx.db.description}`);
  try {
    if (command === 'reset' && config.databaseUrl) {
      if (config.env === 'production') throw new Error('Refusing to reset a database in production.');
      console.log('[db] dropping all tables in the public schema...');
      await ctx.db.exec(`drop schema public cascade; create schema public; grant all on schema public to public;`);
    }
    await runMigrations(ctx.db, config.migrationsDir);
    if (command === 'seed' || command === 'reset') {
      const { rows } = await ctx.db.query<{ n: number }>('select count(*)::int as n from users');
      if (rows[0].n > 0 && command === 'seed') {
        console.log('[seed] database already has users; skipping. Use "npm run db:reset" to start over.');
      } else {
        await seedDemoData(ctx);
      }
    }
    if (command === 'chain-sync' || command === 'seed' || command === 'reset') {
      const status = await ctx.ledger.status();
      if (status.state === 'connected') {
        await ctx.ledger.scheduleAnchor();
        const after = await ctx.ledger.status();
        console.log(`[chain] anchored; ${after.confirmed} confirmed, ${after.pending} pending, ${after.failed} failed.`);
      } else {
        console.log(`[chain] ${status.message}`);
      }
    }
    if (command === 'chain-reanchor') {
      const n = await ctx.ledger.resetForReanchor();
      console.log(`[chain] marked ${n} records for re-anchoring.`);
      await ctx.ledger.scheduleAnchor();
      const after = await ctx.ledger.status();
      console.log(`[chain] ${after.state}: ${after.confirmed} confirmed, ${after.pending} pending, ${after.failed} failed.`);
    }
    if (!['migrate', 'seed', 'reset', 'chain-sync', 'chain-reanchor'].includes(command)) {
      console.log('Usage: tsx src/db/cli.ts <migrate|seed|reset|chain-sync|chain-reanchor>');
    }
  } finally {
    await ctx.db.close();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
