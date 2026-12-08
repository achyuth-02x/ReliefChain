import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { PNG } from 'pngjs';
import { config, type AppConfig } from '../src/config.js';
import { createContext, type AppContext } from '../src/context.js';
import { createDatabase } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrate.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemoData } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

export type TestRole = 'admin' | 'authority' | 'relief' | 'relief_odisha' | 'medical' | 'public';
const EMAIL: Record<TestRole, string> = {
  admin: 'admin@relief.demo',
  authority: 'authority@relief.demo',
  relief: 'relief@relief.demo',
  relief_odisha: 'relief.odisha@relief.demo',
  medical: 'medical@relief.demo',
  public: 'public@relief.demo',
};

export interface TestApp {
  ctx: AppContext;
  app: ReturnType<typeof createApp>;
  seed: Awaited<ReturnType<typeof seedDemoData>> | null;
  token: (role: TestRole) => Promise<string>;
  api: (role: TestRole | null) => {
    get: (url: string) => request.Test;
    post: (url: string) => request.Test;
    patch: (url: string) => request.Test;
    put: (url: string) => request.Test;
    delete: (url: string) => request.Test;
  };
  close: () => Promise<void>;
}

export async function createTestApp(opts: { overrides?: Partial<AppConfig>; fetchImpl?: typeof fetch; seed?: boolean; databaseUrl?: string } = {}): Promise<TestApp> {
  const cfg: AppConfig = {
    ...config,
    isTest: true,
    authMode: 'local',
    jwtSecret: 'test-secret-'.padEnd(40, 'x'),
    chainEnabled: false,
    routingEnabled: false,
    demoFeatures: true,
    backgroundJobs: false,
    uploadDir: mkdtempSync(path.join(tmpdir(), 'relief-test-')),
    aiServiceUrl: 'http://ai.test',
    ...opts.overrides,
  };
  const db = createDatabase({ url: opts.databaseUrl, pgliteDir: null });
  const ctx = createContext(cfg, { db, fetchImpl: opts.fetchImpl ?? (async () => { throw new Error('network disabled in tests'); }) as typeof fetch });
  await runMigrations(db, cfg.migrationsDir, () => {});
  const seed = opts.seed === false ? null : await seedDemoData(ctx, { log: () => {} });
  const app = createApp(ctx);
  const tokens = new Map<TestRole, string>();

  const token = async (role: TestRole) => {
    if (!tokens.has(role)) {
      const res = await request(app).post('/api/auth/login').send({ email: EMAIL[role], password: DEMO_PASSWORD });
      if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status} ${JSON.stringify(res.body)}`);
      tokens.set(role, res.body.token);
    }
    return tokens.get(role)!;
  };

  const api = (role: TestRole | null) => {
    const wrap = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => (url: string) => {
      const t = request(app)[method](url);
      if (!role) return t;
      // supertest's Test is thenable; inject the token lazily.
      const original = t.then.bind(t);
      (t as any).then = (resolve: any, reject: any) => token(role).then((tk) => { t.set('Authorization', `Bearer ${tk}`); return original(resolve, reject); }, reject);
      return t;
    };
    return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), delete: wrap('delete') };
  };

  return { ctx, app, seed, token, api, close: () => db.close() };
}

export { DEMO_ACCOUNTS, DEMO_PASSWORD };

/** A small valid PNG (64x64, water-blue) for upload tests. */
export function pngBuffer(color: [number, number, number] = [30, 90, 200]) {
  const png = new PNG({ width: 64, height: 64 });
  for (let i = 0; i < 64 * 64; i++) {
    png.data[i * 4] = color[0]; png.data[i * 4 + 1] = color[1]; png.data[i * 4 + 2] = color[2]; png.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(png);
}
