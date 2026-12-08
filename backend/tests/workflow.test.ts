import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, pngBuffer, type TestApp } from './helpers.js';

/**
 * The main demonstration workflow, end to end over HTTP:
 * disaster → map → weather → (AI covered in ai.test) → victims → allocation → dispatch
 * → GPS journey → arrival → distribution → recipient confirmation → audit trail.
 */
describe('end-to-end relief workflow', () => {
  let t: TestApp;
  let disasterId: string;
  let resourceId: string;
  let allocationId: string;
  let allocationCode: string;
  let vehicleId: string;
  let recipientCode: string;
  let startQty: number;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => t.close());

  it('reports health with subsystem status', async () => {
    const res = await t.api(null).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.database.ok).toBe(true);
    expect(res.body.auth.mode).toBe('local');
    expect(res.body.blockchain.state).toBe('disabled');
    expect(res.body.ai.fallback).toBe(true); // Python AI not running in tests: built-in analyser
  });

  it('1. authority records a disaster and it appears on the map', async () => {
    const res = await t.api('authority').post('/api/disasters').send({
      title: 'Test flash flood', disaster_type: 'flood', severity: 'high', region: 'Tamil Nadu – Kanchipuram',
      lat: 12.8342, lng: 79.7036, affected_people: 1200,
    });
    expect(res.status).toBe(201);
    disasterId = res.body.disaster.id;
    expect(res.body.disaster.status).toBe('active');
    const map = await t.api('relief').get('/api/map/layers');
    expect(map.status).toBe(200);
    expect(map.body.disasters.some((d: any) => d.id === disasterId)).toBe(true);
    expect(map.body.facilities.length).toBeGreaterThan(0);
    expect(map.body.vehicles.length).toBeGreaterThan(0);
  });

  it('rejects invalid disaster input with field messages', async () => {
    const res = await t.api('authority').post('/api/disasters').send({ title: 'x', disaster_type: 'meteor', severity: 'high', lat: 200, lng: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    const paths = res.body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['title', 'disaster_type', 'lat']));
  });

  it('PATCH does not reset fields that were not sent', async () => {
    const res = await t.api('authority').patch(`/api/disasters/${disasterId}`).send({ people_rescued: 40 });
    expect(res.status).toBe(200);
    expect(res.body.disaster.people_rescued).toBe(40);
    expect(res.body.disaster.affected_people).toBe(1200);
  });

  it('2. dashboard statistics are computed from records', async () => {
    const res = await t.api('admin').get('/api/dashboard/summary');
    expect(res.status).toBe(200);
    const s = res.body.stats;
    expect(s.total_incidents).toBeGreaterThanOrEqual(5);
    expect(s.critical_victims).toBeGreaterThan(0);
    expect(s.resources_delivered).toBe(495); // seeded confirmed delivery
    expect(res.body.victimsByPriority).toHaveLength(4);
    expect(res.body.resourcesByCategory).toHaveLength(7);
  });

  it('3. registers a victim, shows the reasons, and records the history', async () => {
    const res = await t.api('relief').post('/api/victims').send({
      full_name: 'Test Person', location_name: 'Test village', lat: 12.83, lng: 79.7, disaster_id: disasterId, family_members: 3,
      medical_emergency: 'serious', food_need: 'high', water_need: 'high', shelter_need: 'urgent', vulnerabilities: ['elderly'],
    });
    expect(res.status).toBe(201);
    expect(res.body.recommendation.priority).toBe('P1');
    expect(res.body.recommendation.reasons.length).toBeGreaterThanOrEqual(4);
    const detail = await t.api('authority').get(`/api/victims/${res.body.victim.id}`);
    expect(detail.body.history[0].change_type).toBe('initial');
  });

  it('requires a name or the anonymous flag', async () => {
    const res = await t.api('relief').post('/api/victims').send({ location_name: 'X place', family_members: 1, medical_emergency: 'none', food_need: 'none', water_need: 'none', shelter_need: 'none' });
    expect(res.status).toBe(400);
  });

  it('lets authorised staff override with a recorded reason (and requires the reason)', async () => {
    const list = await t.api('authority').get('/api/victims?priority=P4');
    const v = list.body.victims[0];
    const bad = await t.api('authority').post(`/api/victims/${v.id}/override`).send({ priority: 'P2', reason: 'short' });
    expect(bad.status).toBe(400);
    const ok = await t.api('authority').post(`/api/victims/${v.id}/override`).send({ priority: 'P2', reason: 'Visited household, elderly neighbour depends on them.' });
    expect(ok.status).toBe(200);
    expect(ok.body.victim.priority).toBe('P2');
    expect(ok.body.victim.priority_overridden).toBe(true);
    const detail = await t.api('authority').get(`/api/victims/${v.id}`);
    expect(detail.body.history[0].override_reason).toMatch(/elderly neighbour/);
  });

  it('4. creates an allocation that reserves stock atomically', async () => {
    const resources = await t.api('admin').get('/api/resources?category=food');
    const r = resources.body.resources.find((x: any) => x.warehouse_code === 'WH-CHN-C');
    resourceId = r.id;
    startQty = r.quantity;
    const vehicles = await t.api('admin').get('/api/vehicles');
    const v = vehicles.body.vehicles.find((x: any) => x.registration === 'TN-01-AB-1234');
    vehicleId = v.id;
    const res = await t.api('admin').post('/api/allocations').send({
      resource_id: resourceId, quantity: 300, destination_name: 'Test relief camp', dest_lat: 12.8342, dest_lng: 79.7036,
      disaster_id: disasterId, vehicle_id: vehicleId, relief_team_id: v.relief_team_id,
    });
    expect(res.status).toBe(201);
    allocationId = res.body.allocation.id;
    allocationCode = res.body.allocation.code;
    expect(res.body.allocation.approval_status).toBe('pending');
    expect(res.body.allocation.route_source).toBe('straight_line');
    const after = await t.api('admin').get('/api/resources?category=food');
    expect(after.body.resources.find((x: any) => x.id === resourceId).quantity).toBe(startQty - 300);
  });

  it('prevents over-allocation (inventory can never go negative)', async () => {
    const res = await t.api('admin').post('/api/allocations').send({
      resource_id: resourceId, quantity: 10_000_000, destination_name: 'Too much', dest_lat: 12.8, dest_lng: 79.7,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/available/);
    const adj = await t.api('admin').post(`/api/resources/${resourceId}/adjust`).send({ delta: -99_999_999, reason: 'test write-off' });
    expect(adj.status).toBe(409);
  });

  it('5. requires approval before dispatch', async () => {
    const early = await t.api('admin').post(`/api/allocations/${allocationId}/dispatch`).send({});
    expect(early.status).toBe(409);
    expect(early.body.error.message).toMatch(/approved/);
    const ok = await t.api('authority').post(`/api/allocations/${allocationId}/approve`).send({});
    expect(ok.status).toBe(200);
    expect(ok.body.allocation.approval_status).toBe('approved');
  });

  it('6. dispatches once, returns a one-time recipient code, and blocks duplicate dispatch', async () => {
    const res = await t.api('relief').post(`/api/allocations/${allocationId}/dispatch`).send({});
    expect(res.status).toBe(200);
    expect(res.body.recipientCode).toMatch(/^\d{6}$/);
    expect(res.body.allocation.recipient_code_hash).toBeUndefined();
    recipientCode = res.body.recipientCode;
    const again = await t.api('relief').post(`/api/allocations/${allocationId}/dispatch`).send({});
    expect(again.status).toBe(409);
    const results = await Promise.all([1, 2, 3].map(() => t.api('admin').post(`/api/allocations/${allocationId}/dispatch`).send({})));
    expect(results.every((r) => r.status === 409)).toBe(true);
  });

  it('a relief team cannot act on another team\'s delivery or vehicle', async () => {
    const res = await t.api('relief_odisha').post(`/api/vehicles/${vehicleId}/locations`).send({ lat: 12.9, lng: 79.9 });
    expect(res.status).toBe(403);
    const status = await t.api('relief_odisha').post(`/api/allocations/${allocationId}/status`).send({ status: 'arrived' });
    expect(status.status).toBe(403);
  });

  it('7. records real GPS fixes, moves to in-transit, and computes distance from recorded points', async () => {
    const pts = [[13.05, 80.2], [12.98, 80.05], [12.9, 79.85]];
    for (const [i, [lat, lng]] of pts.entries()) {
      const res = await t.api('relief').post(`/api/vehicles/${vehicleId}/locations`).send({
        lat, lng, accuracy_m: 8, speed_kmh: 40, source: 'device_gps',
        recorded_at: new Date(Date.now() - (pts.length - i) * 20 * 60_000).toISOString(),
      });
      expect(res.status).toBe(201);
      expect(res.body.allocationId).toBe(allocationId);
    }
    const j = await t.api('authority').get(`/api/allocations/${allocationId}`);
    expect(j.status).toBe(200);
    expect(j.body.allocation.status).toBe('in_transit');
    expect(j.body.track).toHaveLength(3);
    expect(j.body.dataSources.hasLiveGps).toBe(true);
    expect(j.body.dataSources.containsDemoData).toBe(false);
    expect(j.body.journey.travelledKm).toBeGreaterThan(30);
    expect(j.body.journey.remainingKm).toBeGreaterThan(0);
    expect(j.body.verification.status).toBe('not_delivered_yet');
  });

  it('rejects bad GPS input (future timestamps, invalid coordinates, poor accuracy)', async () => {
    const future = await t.api('relief').post(`/api/vehicles/${vehicleId}/locations`).send({ lat: 12.9, lng: 79.8, recorded_at: new Date(Date.now() + 3_600_000).toISOString() });
    expect(future.status).toBe(400);
    const invalid = await t.api('relief').post(`/api/vehicles/${vehicleId}/locations`).send({ lat: 95, lng: 79.8 });
    expect(invalid.status).toBe(400);
    const vague = await t.api('relief').post(`/api/vehicles/${vehicleId}/locations`).send({ lat: 12.9, lng: 79.8, accuracy_m: 5000 });
    expect(vague.status).toBe(400);
  });

  it('8. detects arrival by geofence but does NOT mark the goods as delivered', async () => {
    const res = await t.api('relief').post(`/api/vehicles/${vehicleId}/locations`).send({ lat: 12.8345, lng: 79.7038, accuracy_m: 6, source: 'device_gps' });
    expect(res.body.allocationStatus).toBe('arrived');
    const j = await t.api('authority').get(`/api/allocations/${allocationId}`);
    expect(j.body.allocation.status).toBe('arrived');
    expect(j.body.verification.receivedByAffectedPeople).toBe(false);
    expect(j.body.verification.status).toBe('pending_verification');
    expect(j.body.journey.progressPct).toBe(100);
  });

  it('cannot confirm before distribution is recorded', async () => {
    const res = await t.api('relief').post(`/api/allocations/${allocationId}/confirm`).field('quantity_received', '300');
    expect(res.status).toBe(409);
  });

  it('9. records distribution, then the recipient confirms with the one-time code', async () => {
    const dist = await t.api('relief').post(`/api/allocations/${allocationId}/status`).send({ status: 'distributed', distributed_quantity: 300 });
    expect(dist.status).toBe(200);
    const wrong = await t.api(null).post('/api/public/confirm-delivery').field('allocation_code', allocationCode).field('code', recipientCode === '000000' ? '111111' : '000000').field('quantity_received', '300');
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/4 attempts left/);
    const ok = await t
      .api(null)
      .post('/api/public/confirm-delivery')
      .field('allocation_code', allocationCode)
      .field('code', recipientCode)
      .field('quantity_received', '290')
      .field('recipient_label', 'Camp coordinator')
      .attach('photo', pngBuffer(), { filename: 'proof.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    expect(ok.body.confirmation.confirmation_code).toMatch(/^DCF-/);
    expect(ok.body.confirmation.has_discrepancy).toBe(true);
    const again = await t.api(null).post('/api/public/confirm-delivery').field('allocation_code', allocationCode).field('code', recipientCode).field('quantity_received', '290');
    expect(again.status).toBe(409);
  });

  it('10. shows the confirmed journey with timeline and confirmation details', async () => {
    const j = await t.api('authority').get(`/api/allocations/${allocationId}`);
    expect(j.body.allocation.status).toBe('confirmed');
    expect(j.body.verification.receivedByAffectedPeople).toBe(true);
    expect(j.body.confirmation.quantity_received).toBe(290);
    expect(j.body.confirmation.photo_sha256).toMatch(/^[0-9a-f]{64}$/);
    const types = j.body.timeline.map((e: any) => e.event_type);
    expect(types).toEqual(expect.arrayContaining(['allocated', 'approved', 'dispatched', 'in_transit', 'arrived', 'distributed', 'confirmed']));
  });

  it('11. every movement is in the audit trail as an unbroken hash chain', async () => {
    const trail = await t.api('public').get(`/api/blockchain/resources/${resourceId}/trail`);
    expect(trail.status).toBe(200);
    expect(trail.body.chainIntact).toBe(true);
    const ours = trail.body.trail.filter((x: any) => x.allocation_id === allocationId).map((x: any) => x.event_type);
    expect(ours).toEqual(['resource_allocated', 'resource_dispatched', 'vehicle_arrived', 'resource_distributed', 'delivery_confirmed']);
    expect(trail.body.trail[0].event_type).toBe('resource_created');
    // No personal data in the hashed payloads.
    const payloads = JSON.stringify(trail.body.trail.map((x: any) => x.payload));
    expect(payloads).not.toMatch(/Test Person|Camp coordinator|\+91/);
    const last = trail.body.trail[trail.body.trail.length - 1];
    const verify = await t.api('public').get(`/api/blockchain/transactions/${last.id}/verify`);
    expect(verify.body.checks.hashMatches).toBe(true);
    expect(verify.body.checks.linkValid).toBe(true);
    expect(verify.body.verdict).toBe('verified_locally'); // chain disabled in this test
  });

  it('detects tampering of a stored audit record', async () => {
    const { rows } = await t.ctx.db.query<any>(`select id from blockchain_transactions where allocation_id = $1 and event_type = 'delivery_confirmed'`, [allocationId]);
    await t.ctx.db.query(`update blockchain_transactions set payload = jsonb_set(payload, '{details,quantity_received}', '300') where id = $1`, [rows[0].id]);
    const verify = await t.api('admin').get(`/api/blockchain/transactions/${rows[0].id}/verify`);
    expect(verify.body.checks.hashMatches).toBe(false);
    expect(verify.body.verdict).toBe('tampered_or_mismatch');
  });

  it('frees the vehicle after distribution and allows a new dispatch', async () => {
    const vehicles = await t.api('admin').get('/api/vehicles');
    expect(vehicles.body.vehicles.find((x: any) => x.id === vehicleId).status).toBe('available');
  });

  it('notifications were generated and can be marked read', async () => {
    const res = await t.api('authority').get('/api/notifications');
    expect(res.status).toBe(200);
    const types = new Set(res.body.notifications.map((n: any) => n.type));
    expect(types.has('disaster_alert')).toBe(true);
    expect(types.has('delivered')).toBe(true);
    expect(types.has('critical_victim')).toBe(true);
    expect(types.has('low_stock')).toBe(true);
    const before = res.body.unread;
    await t.api('authority').post(`/api/notifications/${res.body.notifications[0].id}/read`).send({});
    const after = await t.api('authority').get('/api/notifications');
    expect(after.body.unread).toBe(before - 1);
    await t.api('authority').post('/api/notifications/read-all').send({});
    expect((await t.api('authority').get('/api/notifications')).body.unread).toBe(0);
  });

  it('reports aggregate the workflow and export CSV', async () => {
    const res = await t.api('authority').get('/api/reports/summary');
    expect(res.status).toBe(200);
    expect(res.body.deliveries.confirmed).toBeGreaterThanOrEqual(2);
    expect(res.body.deliveries.success_rate_pct).toBeGreaterThan(0);
    expect(res.body.victimsByPriority).toHaveLength(4);
    const filtered = await t.api('authority').get('/api/reports/summary?type=cyclone');
    expect(filtered.body.totals.incidents).toBe(1);
    const csv = await t.api('authority').get('/api/reports/export?dataset=allocations');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(allocationCode);
    const victimsCsv = await t.api('authority').get('/api/reports/export?dataset=victims');
    expect(victimsCsv.text).not.toContain('contact_phone');
  });

  it('cancelling an undelivered allocation returns the stock', async () => {
    const before = (await t.api('admin').get('/api/resources?category=food')).body.resources.find((x: any) => x.id === resourceId).quantity;
    const a = await t.api('admin').post('/api/allocations').send({ resource_id: resourceId, quantity: 50, destination_name: 'Temp', dest_lat: 12.9, dest_lng: 80 });
    const c = await t.api('admin').post(`/api/allocations/${a.body.allocation.id}/cancel`).send({ reason: 'Duplicate request' });
    expect(c.status).toBe(200);
    const after = (await t.api('admin').get('/api/resources?category=food')).body.resources.find((x: any) => x.id === resourceId).quantity;
    expect(after).toBe(before);
  });
});
