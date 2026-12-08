import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from './database.js';

/** Applies database/migrations/*.sql in filename order, once each. */
export async function runMigrations(db: Database, dir: string, log = console.log): Promise<string[]> {
  await db.exec(`create table if not exists schema_migrations (
    filename text primary key,
    applied_at timestamptz not null default now()
  )`);

  const files = readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  const { rows } = await db.query<{ filename: string }>('select filename from schema_migrations');
  const applied = new Set(rows.map((r) => r.filename));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(dir, file), 'utf8');
    try {
      await db.exec(`begin;\n${sql}\n;insert into schema_migrations (filename) values ('${file.replace(/'/g, "''")}');\ncommit;`);
    } catch (err) {
      await db.exec('rollback').catch(() => undefined);
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
    newlyApplied.push(file);
    log(`[db] applied migration ${file}`);
  }
  return newlyApplied;
}
