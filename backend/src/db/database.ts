import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

/** Anything that can run a parameterised query: the database or an open transaction. */
export interface Queryable {
  query<T = Record<string, any>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends Queryable {
  kind: 'postgres' | 'pglite';
  description: string;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Runs a multi-statement SQL script (used for migrations). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

// Return int8 / numeric as JS numbers so both drivers give identical results.
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => Number.parseFloat(v));
pg.types.setTypeParser(1082, (v) => v); // keep DATE as 'YYYY-MM-DD'

class PostgresDatabase implements Database {
  kind = 'postgres' as const;
  description: string;
  private pool: pg.Pool;

  constructor(url: string, ssl: boolean) {
    this.pool = new pg.Pool({
      connectionString: url,
      ssl: ssl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    this.pool.on('error', (err) => console.error('[db] idle client error:', err.message));
    const host = (() => {
      try {
        return new URL(url).host;
      } catch {
        return 'configured host';
      }
    })();
    this.description = `PostgreSQL (${host})`;
  }

  async query<T>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const res = await this.pool.query(text, params as any[]);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const tx: Queryable = {
      query: async <R>(text: string, params: unknown[] = []) => {
        const res = await client.query(text, params as any[]);
        return { rows: res.rows as R[], rowCount: res.rowCount ?? 0 };
      },
    };
    try {
      await client.query('begin');
      const result = await fn(tx);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

class PgliteDatabase implements Database {
  kind = 'pglite' as const;
  description: string;
  private db: PGlite;

  constructor(dataDir: string | null) {
    if (dataDir) mkdirSync(dataDir, { recursive: true });
    this.db = dataDir ? new PGlite(dataDir) : new PGlite();
    this.description = dataDir ? `Embedded PostgreSQL (PGlite) at ${dataDir}` : 'Embedded PostgreSQL (in-memory)';
  }

  async query<T>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const res = await this.db.query<T>(text, params as any[]);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    return this.db.transaction(async (t) =>
      fn({
        query: async <R>(text: string, params: unknown[] = []) => {
          const res = await t.query<R>(text, params as any[]);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
      }),
    );
  }

  async close() {
    await this.db.close();
  }
}

export interface DatabaseOptions {
  url?: string;
  ssl?: boolean;
  /** PGlite data directory; null = in-memory (tests). */
  pgliteDir?: string | null;
}

export function createDatabase(opts: DatabaseOptions): Database {
  if (opts.url) return new PostgresDatabase(opts.url, opts.ssl ?? false);
  return new PgliteDatabase(opts.pgliteDir ?? null);
}
