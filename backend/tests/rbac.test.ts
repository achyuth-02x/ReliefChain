import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp, type TestRole } from './helpers.js';

describe('authentication and role-based access', () => {
  let t: TestApp;
  beforeAll(async () => { t = await createTestApp(); });
  afterAll(async () => t.close());

  it('rejects requests without a token and with a forged token', async () => {
    expect((await t.api(null).get('/api/victims')).status).toBe(401);
    const forged = await t.api(null).get('/api/victims').set('Authorization', 'Bearer abc.def.ghi');
    expect(forged.status).toBe(401);
  });

  it('rejects wrong passwords without revealing whether the email exists', async () => {
    const a = await t.api(null).post('/api/auth/login').send({ email: 'admin@relief.demo', password: 'wrong-password1' });
    const b = await t.api(null).post('/api/auth/login').send({ email: 'nobody@relief.demo', password: 'wrong-password1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('self-registration always creates a Public User, even if a role is sent', async () => {
    const res = await t.api(null).post('/api/auth/register').send({ email: 'new.person@example.com', password: 'Secure123', full_name: 'New Person', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('public');
    const weak = await t.api(null).post('/api/auth/register').send({ email: 'weak@example.com', password: 'short', full_name: 'Weak' });
    expect(weak.status).toBe(400);
    const dup = await t.api(null).post('/api/auth/register').send({ email: 'NEW.person@example.com', password: 'Secure123', full_name: 'Dup' });
    expect(dup.status).toBe(409);
  });

  it('/me returns the role and permission list', async () => {
    const res = await t.api('medical').get('/api/auth/me');
    expect(res.body.user.role).toBe('medical_team');
    expect(res.body.permissions).toContain('updateMedical');
    expect(res.body.permissions).not.toContain('manageUsers');
  });

  // [method, url, body, roles that must be allowed]
  const matrix: [string, string, unknown, TestRole[]][] = [
    ['get', '/api/users', null, ['admin']],
    ['get', '/api/reports/summary', null, ['admin', 'authority']],
    ['get', '/api/dashboard/summary', null, ['admin', 'authority', 'relief', 'medical']],
    ['get', '/api/victims', null, ['admin', 'authority', 'relief', 'medical']],
    ['get', '/api/resources', null, ['admin', 'authority', 'relief']],
    ['get', '/api/allocations', null, ['admin', 'authority', 'relief']],
    ['get', '/api/assessments', null, ['admin', 'authority', 'relief', 'medical']],
    ['post', '/api/disasters', { title: 'RBAC test incident', disaster_type: 'fire', severity: 'low', lat: 10, lng: 77 }, ['admin', 'authority']],
    ['put', '/api/settings/risk-thresholds', { rain24hMm: { moderate: 35.6, high: 64.5, critical: 115.6 }, rain72hMm: { moderate: 80, high: 150, critical: 250 }, windGustKmh: { moderate: 40, high: 62, critical: 89 }, maxTempC: { moderate: 40, high: 45, critical: 47 } }, ['admin']],
  ];
  const roles: TestRole[] = ['admin', 'authority', 'relief', 'medical', 'public'];

  for (const [method, url, body, allowed] of matrix) {
    it(`${method.toUpperCase()} ${url} is limited to ${allowed.join(', ')}`, async () => {
      for (const role of roles) {
        const req = (t.api(role) as any)[method](url);
        const res = body ? await req.send(body) : await req;
        if (allowed.includes(role)) expect([200, 201], `${role} should be allowed`).toContain(res.status);
        else expect(res.status, `${role} should be forbidden`).toBe(403);
      }
    });
  }

  it('medical team only sees medical cases', async () => {
    const res = await t.api('medical').get('/api/victims');
    expect(res.body.victims.length).toBeGreaterThan(0);
    expect(res.body.victims.every((v: any) => v.medical_emergency !== 'none')).toBe(true);
    const nonMedical = (await t.api('admin').get('/api/victims')).body.victims.find((v: any) => v.medical_emergency === 'none');
    expect((await t.api('medical').get(`/api/victims/${nonMedical.id}`)).status).toBe(404);
    const medicalCase = res.body.victims[0];
    const upd = await t.api('medical').post(`/api/victims/${medicalCase.id}/medical`).send({ medical_status: 'in_treatment', medical_notes: 'IV fluids started.' });
    expect(upd.status).toBe(200);
    expect(upd.body.victim.medical_status).toBe('in_treatment');
  });

  it('relief teams only see their own deliveries', async () => {
    const mine = await t.api('relief').get('/api/allocations');
    const me = await t.api('relief').get('/api/auth/me');
    expect(mine.body.allocations.length).toBeGreaterThan(0);
    expect(mine.body.allocations.every((a: any) => a.relief_team_id === me.body.user.relief_team_id)).toBe(true);
    const other = (await t.api('admin').get('/api/allocations')).body.allocations.find((a: any) => a.relief_team_id !== me.body.user.relief_team_id);
    expect((await t.api('relief').get(`/api/allocations/${other.id}`)).status).toBe(403);
  });

  it('public users see verified incidents and their own reports only', async () => {
    const res = await t.api('public').get('/api/disasters');
    expect(res.body.disasters.every((d: any) => ['verified', 'active', 'contained'].includes(d.status) || d.source === 'public_report')).toBe(true);
    const map = await t.api('public').get('/api/map/layers');
    expect(map.body.vehicles).toEqual([]);
    expect(map.body.warehouses).toEqual([]);
  });

  it('public users can submit and track assistance requests with a secure reference', async () => {
    const res = await t.api('public').post('/api/public/requests').send({
      is_anonymous: true, location_name: 'Near the temple tank', family_members: 2, medical_emergency: 'none',
      food_need: 'high', water_need: 'low', shelter_need: 'none', vulnerabilities: [],
    });
    expect(res.status).toBe(201);
    expect(res.body.reference).toMatch(/^REQ-/);
    const track = await t.api(null).get(`/api/public/track/${res.body.reference}`);
    expect(track.status).toBe(200);
    expect(track.body.status).toBe('registered');
    expect(track.body).not.toHaveProperty('full_name');
    expect((await t.api(null).get('/api/public/track/REQ-AAAAA-AAAAA-AAAAA')).status).toBe(404);
    expect((await t.api(null).get('/api/public/track/garbage')).status).toBe(400);
    const mine = await t.api('public').get('/api/public/my-requests');
    expect(mine.body.requests.some((r: any) => r.public_reference === res.body.reference)).toBe(true);
  });

  it('public disaster reports start unverified and need authority verification', async () => {
    const res = await t.api('public').post('/api/public/reports').send({ title: 'Tree fall blocking road', disaster_type: 'other', lat: 13.1, lng: 77.6 });
    expect(res.status).toBe(201);
    expect(res.body.report.status).toBe('reported');
    const list = await t.api('authority').get('/api/disasters?status=reported');
    const d = list.body.disasters.find((x: any) => x.code === res.body.report.code);
    const v = await t.api('authority').post(`/api/disasters/${d.id}/status`).send({ status: 'verified' });
    expect(v.body.disaster.status).toBe('verified');
  });

  it('administrators manage roles but cannot lock themselves out', async () => {
    const users = (await t.api('admin').get('/api/users')).body.users;
    const admin = users.find((u: any) => u.role === 'admin');
    const self = await t.api('admin').patch(`/api/users/${admin.id}`).send({ role: 'public' });
    expect(self.status).toBe(409);
    const pub = users.find((u: any) => u.email === 'new.person@example.com');
    const noTeam = await t.api('admin').patch(`/api/users/${pub.id}`).send({ role: 'relief_team' });
    expect(noTeam.status).toBe(400);
    const ok = await t.api('admin').patch(`/api/users/${pub.id}`).send({ role: 'medical_team' });
    expect(ok.body.user.role).toBe('medical_team');
    const off = await t.api('admin').patch(`/api/users/${pub.id}`).send({ is_active: false });
    expect(off.body.user.is_active).toBe(false);
    const login = await t.api(null).post('/api/auth/login').send({ email: 'new.person@example.com', password: 'Secure123' });
    expect(login.status).toBe(403);
  });

  it('uploaded files are only served to staff and reject path traversal', async () => {
    expect((await t.api('public').get('/api/files/proofs/x.png')).status).toBe(403);
    expect((await t.api('admin').get('/api/files/proofs/..%2F..%2Fetc%2Fpasswd')).status).toBe(404);
  });

  it('unknown API routes return a JSON 404', async () => {
    const res = await t.api('admin').get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});
