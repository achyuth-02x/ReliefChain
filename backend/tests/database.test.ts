import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as ioClient } from 'socket.io-client';
import { createTestApp, type TestApp } from './helpers.js';

/**
 * Row Level Security policies, run on the embedded PGlite database and, when
 * TEST_DATABASE_URL is set, on a real PostgreSQL server too.
 */
const targets: { name: string; url?: string }[] = [{ name: 'PGlite' }];
if (process.env.TEST_DATABASE_URL) targets.push({ name: 'PostgreSQL', url: process.env.TEST_DATABASE_URL });

for (const target of targets) {
  describe(`database constraints and RLS (${target.name})`, () => {
    let t: TestApp;
    beforeAll(async () => {
      if (target.url) {
        // Fresh schema for a repeatable run.
        const { createDatabase } = await import('../src/db/database.js');
        const db = createDatabase({ url: target.url });
        await db.exec('drop schema if exists public cascade; create schema public; grant all on schema public to public;');
        await db.close();
      }
      t = await createTestApp({ databaseUrl: target.url });
    });
    afterAll(async () => t?.close());

    /** Runs queries as a signed-in Supabase-style user (role "authenticated" + JWT sub claim). */
    async function asUser(userId: string | null, sql: string, params: unknown[] = []) {
      return t.ctx.db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
        await tx.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
        return (await tx.query<any>(sql, params)).rows;
      });
    }
    const userId = async (email: string) => (await t.ctx.db.query<any>('select id from users where email = $1', [email])).rows[0].id;

    it('enables RLS on every application table', async () => {
      const { rows } = await t.ctx.db.query<any>(
        `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'schema_migrations' and not c.relrowsecurity`,
      );
      expect(rows.map((r) => r.relname)).toEqual([]);
    });

    it('anonymous database access sees nothing', async () => {
      await expect(asUser(null, 'select * from victims')).rejects.toThrow(/permission denied/);
    });

    it('a public user sees only their own requests and no other people', async () => {
      const pub = await userId('public@relief.demo');
      const rows = await asUser(pub, 'select submitted_by from victims');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.submitted_by === pub)).toBe(true);
      expect(await asUser(pub, 'select * from users where id <> $1', [pub])).toEqual([]);
      expect(await asUser(pub, 'select * from resources')).toEqual([]);
    });

    it('a public user cannot raise their own role', async () => {
      const pub = await userId('public@relief.demo');
      const rows = await asUser(pub, `update users set role = 'admin' where id = $1 returning id`, [pub]);
      expect(rows).toEqual([]);
    });

    it('medical team sees only medical cases; relief team sees only its allocations', async () => {
      const med = await userId('medical@relief.demo');
      const v = await asUser(med, 'select medical_emergency from victims');
      expect(v.length).toBeGreaterThan(0);
      expect(v.every((r) => r.medical_emergency !== 'none')).toBe(true);
      const rel = await userId('relief@relief.demo');
      const team = (await t.ctx.db.query<any>('select relief_team_id from users where id = $1', [rel])).rows[0].relief_team_id;
      const a = await asUser(rel, 'select relief_team_id from resource_allocations');
      expect(a.length).toBeGreaterThan(0);
      expect(a.every((r) => r.relief_team_id === team)).toBe(true);
    });

    it('the blockchain mirror is readable by any signed-in user but not writable', async () => {
      const pub = await userId('public@relief.demo');
      expect((await asUser(pub, 'select id from blockchain_transactions')).length).toBeGreaterThan(0);
      const upd = await asUser(pub, `update blockchain_transactions set data_hash = '0x00' returning id`);
      expect(upd).toEqual([]);
    });

    it('CHECK constraints block negative stock and invalid coordinates', async () => {
      await expect(t.ctx.db.query(`update resources set quantity = -1 where code = (select code from resources limit 1)`)).rejects.toThrow();
      await expect(t.ctx.db.query(`insert into warehouses (code, name, lat, lng) values ('BAD', 'Bad', 91, 0)`)).rejects.toThrow();
    });

    it('a vehicle cannot have two active journeys (unique partial index)', async () => {
      const a = (await t.ctx.db.query<any>(`select vehicle_id from resource_allocations where status in ('dispatched','in_transit') limit 1`)).rows[0];
      const r = (await t.ctx.db.query<any>('select id from resources limit 1')).rows[0];
      await expect(
        t.ctx.db.query(
          `insert into resource_allocations (code, resource_id, quantity, destination_name, dest_lat, dest_lng, vehicle_id, status, approval_status)
           values ('ALC-DUPLI1', $1, 1, 'x', 1, 1, $2, 'dispatched', 'approved')`,
          [r.id, a.vehicle_id],
        ),
      ).rejects.toThrow();
    });

    it('migrations are idempotent', async () => {
      const { runMigrations } = await import('../src/db/migrate.js');
      expect(await runMigrations(t.ctx.db, t.ctx.config.migrationsDir, () => {})).toEqual([]);
    });
  });
}

describe('realtime updates over WebSocket', () => {
  let t: TestApp;
  let server: Server;
  let url: string;
  beforeAll(async () => {
    t = await createTestApp();
    server = createServer(t.app);
    t.ctx.realtime.attach(server, ['*'], (token) => t.ctx.auth.authenticate(token));
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    t.ctx.realtime.close();
    server.close();
    await t.close();
  });

  it('rejects sockets without a valid token', async () => {
    const s = ioClient(url, { auth: { token: 'bad' }, transports: ['websocket'], reconnection: false });
    const err = await new Promise<Error>((resolve) => s.on('connect_error', resolve));
    expect(err.message).toBe('unauthorized');
    s.close();
  });

  it('pushes data changes, GPS positions and notifications to staff', async () => {
    const token = await t.token('authority');
    const s = ioClient(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    await new Promise((resolve) => s.on('ready', resolve));
    const changed = new Promise<any>((resolve) => s.on('data:changed', (e) => e.entity === 'disaster' && resolve(e)));
    const note = new Promise<any>((resolve) => s.on('notification:new', resolve));
    await t.api('admin').post('/api/disasters').send({ title: 'Realtime test fire', disaster_type: 'fire', severity: 'high', lat: 12, lng: 77 });
    expect((await changed).action).toBe('created');
    expect((await note).type).toBe('disaster_alert');

    const gps = new Promise<any>((resolve) => s.on('vehicle:location', resolve));
    const vehicles = (await t.api('admin').get('/api/vehicles')).body.vehicles;
    const v = vehicles.find((x: any) => x.registration === 'TN-09-CD-5678');
    await t.api('relief').post(`/api/vehicles/${v.id}/locations`).send({ lat: 12.93, lng: 80.11, accuracy_m: 10 });
    const p = await gps;
    expect(p.registration).toBe('TN-09-CD-5678');
    expect(p.source).toBe('device_gps');
    s.close();
  });
});
