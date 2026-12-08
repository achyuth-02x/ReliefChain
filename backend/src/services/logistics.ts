import bcrypt from 'bcryptjs';
import type { AppContext } from '../context.js';
import type { Queryable } from '../db/database.js';
import type { AuthUser } from '../auth/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { codes } from './codes.js';
import { haversineKm } from './geo.js';
import { planRoute } from './routing.js';

/**
 * Relief resource journey:
 *   allocated (pending approval) → approved → dispatched → in_transit → arrived
 *   → distributed → confirmed
 * Rules enforced here (and backed by DB constraints):
 *  - stock is reserved atomically; inventory can never go negative
 *  - an allocation can be dispatched once; a vehicle can only be on one active journey
 *  - "arrived" never implies "delivered": distribution and confirmation are separate steps
 *  - every key step is written to the blockchain audit trail
 */

type Actor = AuthUser | null; // null = system / background job

const ACTIVE = ['dispatched', 'in_transit'];

async function lockAllocation(tx: Queryable, id: string) {
  const { rows } = await tx.query<any>(
    `select a.*, r.code as resource_code, r.name as resource_name, r.unit, r.category, r.warehouse_id,
            w.code as warehouse_code, w.name as warehouse_name, w.lat as wh_lat, w.lng as wh_lng,
            v.registration as vehicle_registration, t.code as team_code
       from resource_allocations a
       join resources r on r.id = a.resource_id
       join warehouses w on w.id = r.warehouse_id
       left join vehicles v on v.id = a.vehicle_id
       left join relief_teams t on t.id = a.relief_team_id
      where a.id = $1 for update of a`,
    [id],
  );
  if (!rows[0]) throw notFound('Allocation');
  return rows[0];
}

async function addEvent(tx: Queryable, allocationId: string, type: string, from: string | null, to: string | null, actor: Actor, note?: string | null, lat?: number | null, lng?: number | null) {
  await tx.query(
    `insert into delivery_events (allocation_id, event_type, status_from, status_to, note, lat, lng, actor_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [allocationId, type, from, to, note ?? null, lat ?? null, lng ?? null, actor?.id ?? null],
  );
}

function assertTeamAccess(actor: Actor, alloc: any) {
  if (actor?.role === 'relief_team' && alloc.relief_team_id !== actor.relief_team_id) {
    throw forbidden('This delivery is assigned to a different relief team.');
  }
}

function afterCommit(ctx: AppContext, allocationId: string, notifications: any[] = []) {
  ctx.realtime.change('allocation', 'updated', allocationId);
  for (const n of notifications) ctx.notify.emit(n);
  void ctx.ledger.scheduleAnchor();
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

// ------------------------------------------------------------------ create / approve

export interface NewAllocation {
  resource_id: string;
  quantity: number;
  destination_name: string;
  dest_lat: number;
  dest_lng: number;
  disaster_id?: string | null;
  destination_facility_id?: string | null;
  vehicle_id?: string | null;
  relief_team_id?: string | null;
  expected_delivery_at?: string | null;
  notes?: string | null;
}

export async function createAllocation(ctx: AppContext, input: NewAllocation, actor: Actor) {
  const wh = (
    await ctx.db.query<any>(`select w.lat, w.lng, r.quantity as before_qty from resources r join warehouses w on w.id = r.warehouse_id where r.id = $1`, [input.resource_id])
  ).rows[0];
  if (!wh) throw notFound('Resource');
  const route = await planRoute({ lat: wh.lat, lng: wh.lng }, { lat: input.dest_lat, lng: input.dest_lng }, { enabled: ctx.config.routingEnabled, baseUrl: ctx.config.routingUrl }, ctx.fetchImpl);

  const { alloc, note } = await ctx.db.transaction(async (tx) => {
    const r = (await tx.query<any>('select * from resources where id = $1 for update', [input.resource_id])).rows[0];
    if (r.quantity < input.quantity) throw conflict(`Only ${r.quantity} ${r.unit} of ${r.name} are available.`);
    const upd = await tx.query('update resources set quantity = quantity - $2 where id = $1 and quantity >= $2', [input.resource_id, input.quantity]);
    if (upd.rowCount !== 1) throw conflict('Stock changed while allocating. Please try again.');

    const { rows } = await tx.query<any>(
      `insert into resource_allocations (code, resource_id, quantity, disaster_id, destination_name, dest_lat, dest_lng, destination_facility_id,
          vehicle_id, relief_team_id, expected_delivery_at, notes, allocated_by, planned_distance_km, planned_route, route_source)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning *`,
      [codes.allocation(), input.resource_id, input.quantity, input.disaster_id ?? null, input.destination_name, input.dest_lat, input.dest_lng,
        input.destination_facility_id ?? null, input.vehicle_id ?? null, input.relief_team_id ?? null, input.expected_delivery_at ?? null,
        input.notes ?? null, actor?.id ?? null, route.distanceKm, JSON.stringify(route.geometry), route.source],
    );
    const alloc = rows[0];
    await addEvent(tx, alloc.id, 'allocated', null, 'allocated', actor, `${input.quantity} ${r.unit} of ${r.name} reserved for ${input.destination_name}. Awaiting approval.`);
    const note = await ctx.notify.create(
      {
        type: 'allocation',
        severity: 'info',
        title: `New allocation ${alloc.code} awaiting approval`,
        message: `${input.quantity} ${r.unit} of ${r.name} → ${input.destination_name}.`,
        entityType: 'allocation',
        entityId: alloc.id,
        targetRoles: ['admin', 'authority'],
      },
      tx,
    );
    return { alloc, note };
  });
  afterCommit(ctx, alloc.id, [note]);
  ctx.realtime.change('resource', 'updated', input.resource_id);
  await ctx.notify.checkLowStock(input.resource_id, wh.before_qty);
  return alloc;
}

export async function approveAllocation(ctx: AppContext, id: string, actor: Actor) {
  const result = await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    if (a.approval_status === 'approved') throw conflict('This allocation is already approved.');
    if (a.approval_status === 'rejected' || a.status === 'cancelled') throw conflict('This allocation was rejected or cancelled.');
    const { rows } = await tx.query<any>(
      `update resource_allocations set approval_status = 'approved', approved_by = $2, approved_at = now() where id = $1 returning *`,
      [id, actor?.id ?? null],
    );
    await addEvent(tx, id, 'approved', 'allocated', 'allocated', actor, 'Allocation approved.');
    const ledger = await ctx.ledger.record(tx, {
      resourceId: a.resource_id,
      allocationId: id,
      eventType: 'resource_allocated',
      details: {
        allocation_code: a.code,
        resource_code: a.resource_code,
        category: a.category,
        quantity: a.quantity,
        unit: a.unit,
        warehouse_code: a.warehouse_code,
        destination_name: a.destination_name,
        destination: [round(a.dest_lat), round(a.dest_lng)],
        approved_by_role: actor?.role ?? 'system',
      },
    });
    return { alloc: rows[0], ledger };
  });
  afterCommit(ctx, id);
  ctx.realtime.change('blockchain', 'created', result.ledger.id);
  return result.alloc;
}

export async function rejectAllocation(ctx: AppContext, id: string, actor: Actor, reason: string) {
  const alloc = await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    if (a.approval_status !== 'pending' || a.status !== 'allocated') throw conflict('Only allocations awaiting approval can be rejected.');
    await tx.query('update resources set quantity = quantity + $2 where id = $1', [a.resource_id, a.quantity]);
    const { rows } = await tx.query<any>(
      `update resource_allocations set approval_status = 'rejected', status = 'cancelled', approved_by = $2, approved_at = now() where id = $1 returning *`,
      [id, actor?.id ?? null],
    );
    await addEvent(tx, id, 'rejected', 'allocated', 'cancelled', actor, `Rejected: ${reason}. Stock returned to inventory.`);
    return rows[0];
  });
  afterCommit(ctx, id);
  ctx.realtime.change('resource', 'updated', alloc.resource_id);
  return alloc;
}

// ------------------------------------------------------------------ dispatch

export async function dispatchAllocation(
  ctx: AppContext,
  id: string,
  actor: Actor,
  input: { vehicle_id?: string | null; relief_team_id?: string | null; expected_delivery_at?: string | null } = {},
) {
  const recipientCode = codes.recipientCode();
  const codeHash = await bcrypt.hash(recipientCode, 10);
  const { alloc, note } = await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    assertTeamAccess(actor, a);
    if (a.status !== 'allocated') throw conflict(`This allocation has already been ${a.status.replace('_', ' ')}. It cannot be dispatched again.`);
    if (a.approval_status !== 'approved') throw conflict('This allocation must be approved before dispatch.');

    const vehicleId = input.vehicle_id ?? a.vehicle_id;
    if (!vehicleId) throw badRequest('Assign a vehicle before dispatching.');
    const v = (await tx.query<any>('select * from vehicles where id = $1 for update', [vehicleId])).rows[0];
    if (!v) throw notFound('Vehicle');
    if (v.status !== 'available') throw conflict(`Vehicle ${v.registration} is ${v.status.replace('_', ' ')} and cannot be dispatched.`);
    const teamId = input.relief_team_id ?? a.relief_team_id ?? v.relief_team_id;
    if (actor?.role === 'relief_team' && teamId !== actor.relief_team_id) throw forbidden('You can only dispatch with your own team.');

    const plannedKm = a.planned_distance_km ?? haversineKm({ lat: a.wh_lat, lng: a.wh_lng }, { lat: a.dest_lat, lng: a.dest_lng });
    const expected = input.expected_delivery_at ?? a.expected_delivery_at ?? new Date(Date.now() + Math.max(60, (plannedKm / 30) * 60) * 60_000).toISOString();

    const { rows } = await tx.query<any>(
      `update resource_allocations set status = 'dispatched', vehicle_id = $2, relief_team_id = $3, dispatched_at = now(),
          expected_delivery_at = $4, recipient_code_hash = $5, recipient_code_attempts = 0
        where id = $1 and status = 'allocated' returning *`,
      [id, vehicleId, teamId, expected, codeHash],
    );
    if (!rows[0]) throw conflict('This allocation was dispatched by someone else a moment ago.');
    await tx.query(`update vehicles set status = 'on_mission' where id = $1`, [vehicleId]);
    await addEvent(tx, id, 'dispatched', 'allocated', 'dispatched', actor, `Dispatched from ${a.warehouse_name} with vehicle ${v.registration}.`, a.wh_lat, a.wh_lng);
    const team = teamId ? (await tx.query<any>('select code from relief_teams where id = $1', [teamId])).rows[0] : null;
    await ctx.ledger.record(tx, {
      resourceId: a.resource_id,
      allocationId: id,
      eventType: 'resource_dispatched',
      details: {
        allocation_code: a.code,
        quantity: a.quantity,
        unit: a.unit,
        from_warehouse: a.warehouse_code,
        vehicle_registration: v.registration,
        team_code: team?.code ?? null,
        expected_delivery_at: new Date(expected).toISOString(),
        planned_distance_km: plannedKm,
        route_source: a.route_source ?? 'straight_line',
      },
    });
    const note = await ctx.notify.create(
      {
        type: 'dispatch',
        severity: 'info',
        title: `Dispatched: ${a.code}`,
        message: `${a.quantity} ${a.unit} of ${a.resource_name} left ${a.warehouse_name} on ${v.registration} for ${a.destination_name}.`,
        entityType: 'allocation',
        entityId: id,
      },
      tx,
    );
    return { alloc: rows[0], note };
  });
  afterCommit(ctx, id, [note]);
  ctx.realtime.change('vehicle', 'updated', alloc.vehicle_id);
  const { recipient_code_hash: _h, ...safe } = alloc;
  return { allocation: safe, recipientCode };
}

export async function regenerateRecipientCode(ctx: AppContext, id: string, actor: Actor) {
  const code = codes.recipientCode();
  const hash = await bcrypt.hash(code, 10);
  await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    if (!['dispatched', 'in_transit', 'arrived', 'distributed'].includes(a.status)) throw conflict('A recipient code is only needed for dispatched deliveries.');
    await tx.query('update resource_allocations set recipient_code_hash = $2, recipient_code_attempts = 0 where id = $1', [id, hash]);
    await addEvent(tx, id, 'note', a.status, a.status, actor, 'A new recipient confirmation code was issued.');
  });
  return code;
}

// ------------------------------------------------------------------ status updates

export async function updateDeliveryStatus(
  ctx: AppContext,
  id: string,
  actor: Actor,
  input: { status: 'in_transit' | 'arrived' | 'distributed'; distributed_quantity?: number | null; note?: string | null; lat?: number | null; lng?: number | null; detection?: 'manual' | 'gps_geofence' },
  q?: Queryable,
) {
  const run = async (tx: Queryable) => {
    const a = await lockAllocation(tx, id);
    assertTeamAccess(actor, a);
    const allowed: Record<string, string[]> = { in_transit: ['dispatched'], arrived: ['dispatched', 'in_transit'], distributed: ['arrived'] };
    if (!allowed[input.status].includes(a.status)) {
      throw conflict(`Cannot change status from "${a.status.replace('_', ' ')}" to "${input.status.replace('_', ' ')}".`);
    }
    let alloc: any;
    if (input.status === 'in_transit') {
      alloc = (await tx.query<any>(`update resource_allocations set status = 'in_transit' where id = $1 returning *`, [id])).rows[0];
      await addEvent(tx, id, 'in_transit', a.status, 'in_transit', actor, input.note ?? 'Vehicle is on the way.', input.lat, input.lng);
    } else if (input.status === 'arrived') {
      alloc = (await tx.query<any>(`update resource_allocations set status = 'arrived', arrived_at = now() where id = $1 returning *`, [id])).rows[0];
      const how = input.detection === 'gps_geofence' ? 'Arrival detected from GPS (within destination radius).' : 'Arrival marked by relief team.';
      await addEvent(tx, id, 'arrived', a.status, 'arrived', actor, input.note ?? `${how} Awaiting distribution and recipient confirmation.`, input.lat, input.lng);
      await ctx.ledger.record(tx, {
        resourceId: a.resource_id,
        allocationId: id,
        eventType: 'vehicle_arrived',
        details: {
          allocation_code: a.code,
          vehicle_registration: a.vehicle_registration,
          destination_name: a.destination_name,
          arrival_position: input.lat != null && input.lng != null ? [round(input.lat), round(input.lng)] : null,
          detection: input.detection ?? 'manual',
        },
      });
    } else {
      const qty = input.distributed_quantity;
      if (qty == null || qty < 0) throw badRequest('Enter the quantity distributed to affected people.');
      if (qty > a.quantity) throw badRequest(`Distributed quantity cannot exceed the ${a.quantity} ${a.unit} dispatched.`);
      alloc = (
        await tx.query<any>(`update resource_allocations set status = 'distributed', distributed_at = now(), distributed_quantity = $2 where id = $1 returning *`, [id, qty])
      ).rows[0];
      await tx.query(`update vehicles set status = 'available' where id = $1 and status = 'on_mission'`, [a.vehicle_id]);
      await addEvent(tx, id, 'distributed', 'arrived', 'distributed', actor, input.note ?? `${qty} ${a.unit} distributed. Pending recipient verification.`);
      await ctx.ledger.record(tx, {
        resourceId: a.resource_id,
        allocationId: id,
        eventType: 'resource_distributed',
        details: { allocation_code: a.code, distributed_quantity: qty, unit: a.unit, destination_name: a.destination_name },
      });
    }
    return alloc;
  };
  const alloc = q ? await run(q) : await ctx.db.transaction(run);
  if (!q) {
    afterCommit(ctx, id);
    if (input.status === 'distributed') ctx.realtime.change('vehicle', 'updated', alloc.vehicle_id);
  }
  return alloc;
}

export async function cancelAllocation(ctx: AppContext, id: string, actor: Actor, reason: string) {
  const alloc = await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    if (!['allocated', 'dispatched', 'in_transit'].includes(a.status)) throw conflict('Only deliveries that have not arrived can be cancelled.');
    await tx.query('update resources set quantity = quantity + $2 where id = $1', [a.resource_id, a.quantity]);
    if (a.vehicle_id && a.status !== 'allocated') await tx.query(`update vehicles set status = 'available' where id = $1`, [a.vehicle_id]);
    const { rows } = await tx.query<any>(`update resource_allocations set status = 'cancelled' where id = $1 returning *`, [id]);
    await addEvent(tx, id, 'cancelled', a.status, 'cancelled', actor, `Cancelled: ${reason}. Stock returned to ${a.warehouse_name}.`);
    return rows[0];
  });
  afterCommit(ctx, id);
  ctx.realtime.change('resource', 'updated', alloc.resource_id);
  return alloc;
}

// ------------------------------------------------------------------ confirmation

interface ConfirmInput {
  quantity_received: number;
  recipient_label?: string | null;
  notes?: string | null;
}

async function writeConfirmation(
  ctx: AppContext,
  tx: Queryable,
  a: any,
  method: 'recipient_code' | 'relief_worker',
  actor: Actor,
  input: ConfirmInput,
  photo: { relativePath: string; sha256: string } | null,
) {
  const distributed = a.distributed_quantity ?? a.quantity;
  if (input.quantity_received > a.quantity) throw badRequest(`Quantity received cannot exceed the ${a.quantity} ${a.unit} dispatched.`);
  const hasDiscrepancy = input.quantity_received !== distributed;
  const confirmationCode = codes.confirmation();
  const { rows } = await tx.query<any>(
    `insert into delivery_confirmations (confirmation_code, allocation_id, method, confirmed_by, recipient_label, quantity_received,
        has_discrepancy, photo_path, photo_sha256, notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [confirmationCode, a.id, method, actor?.id ?? null, input.recipient_label ?? null, input.quantity_received, hasDiscrepancy,
      photo?.relativePath ?? null, photo?.sha256 ?? null, input.notes ?? null],
  );
  await tx.query(`update resource_allocations set status = 'confirmed', confirmed_at = now(), recipient_code_hash = null where id = $1`, [a.id]);
  await addEvent(
    tx, a.id, 'confirmed', 'distributed', 'confirmed', actor,
    `Receipt confirmed by ${method === 'recipient_code' ? 'the recipient (one-time code)' : 'an authorised relief worker'}: ${input.quantity_received} ${a.unit} received.` +
      (hasDiscrepancy ? ` Discrepancy: ${distributed} ${a.unit} were recorded as distributed.` : ''),
  );
  await ctx.ledger.record(tx, {
    resourceId: a.resource_id,
    allocationId: a.id,
    eventType: 'delivery_confirmed',
    details: {
      allocation_code: a.code,
      confirmation_code: confirmationCode,
      method,
      quantity_received: input.quantity_received,
      unit: a.unit,
      has_discrepancy: hasDiscrepancy,
      proof_photo_sha256: photo?.sha256 ?? null,
    },
  });
  const note = await ctx.notify.create(
    {
      type: 'delivered',
      severity: hasDiscrepancy ? 'warning' : 'success',
      title: `Delivery confirmed: ${a.code}`,
      message: `${input.quantity_received} ${a.unit} of ${a.resource_name} received at ${a.destination_name} (${confirmationCode}).${hasDiscrepancy ? ' Quantity discrepancy recorded.' : ''}`,
      entityType: 'allocation',
      entityId: a.id,
    },
    tx,
  );
  return { confirmation: rows[0], note };
}

export async function confirmByWorker(ctx: AppContext, id: string, actor: AuthUser, input: ConfirmInput, photoBuffer?: Buffer) {
  const photo = photoBuffer ? await ctx.files.saveImage('proofs', photoBuffer) : null;
  const { confirmation, note } = await ctx.db.transaction(async (tx) => {
    const a = await lockAllocation(tx, id);
    assertTeamAccess(actor, a);
    if (a.status === 'confirmed') throw conflict('This delivery has already been confirmed.');
    if (a.status !== 'distributed') throw conflict('Record the distribution to affected people before confirming receipt.');
    return writeConfirmation(ctx, tx, a, 'relief_worker', actor, input, photo);
  });
  afterCommit(ctx, id, [note]);
  return confirmation;
}

export const MAX_CODE_ATTEMPTS = 5;

/** Public confirmation by the receiving coordinator using the one-time code (no login). */
export async function confirmByRecipientCode(
  ctx: AppContext,
  input: ConfirmInput & { allocation_code: string; code: string },
  photoBuffer?: Buffer,
) {
  const found = (await ctx.db.query<any>('select id from resource_allocations where upper(code) = upper($1)', [input.allocation_code.trim()])).rows[0];
  if (!found) throw notFound('Delivery');
  const photo = photoBuffer ? await ctx.files.saveImage('proofs', photoBuffer) : null;

  // Attempt counting happens in its own transaction so failed attempts are persisted.
  const a0 = (await ctx.db.query<any>('select status, recipient_code_hash, recipient_code_attempts from resource_allocations where id = $1', [found.id])).rows[0];
  if (a0.status === 'confirmed') throw conflict('This delivery has already been confirmed.');
  if (!['arrived', 'distributed'].includes(a0.status)) throw conflict('This delivery has not reached its destination yet.');
  if (!a0.recipient_code_hash) throw conflict('No confirmation code is active for this delivery. Ask the relief coordinator for a new code.');
  if (a0.recipient_code_attempts >= MAX_CODE_ATTEMPTS) throw conflict('Too many incorrect attempts. Ask the relief coordinator to issue a new code.');
  const ok = await bcrypt.compare(input.code.trim(), a0.recipient_code_hash);
  if (!ok) {
    const { rows } = await ctx.db.query<any>('update resource_allocations set recipient_code_attempts = recipient_code_attempts + 1 where id = $1 returning recipient_code_attempts', [found.id]);
    const left = Math.max(0, MAX_CODE_ATTEMPTS - rows[0].recipient_code_attempts);
    throw badRequest(`Incorrect confirmation code. ${left} attempt${left === 1 ? '' : 's'} left.`);
  }

  const { confirmation, note } = await ctx.db.transaction(async (tx) => {
    let a = await lockAllocation(tx, found.id);
    if (a.status === 'confirmed') throw conflict('This delivery has already been confirmed.');
    if (a.status === 'arrived') {
      // Recipient confirms goods were handed over: record the distribution first.
      await updateDeliveryStatus(ctx, a.id, null, { status: 'distributed', distributed_quantity: input.quantity_received, note: 'Distribution recorded from recipient confirmation.' }, tx);
      a = await lockAllocation(tx, found.id);
    }
    return writeConfirmation(ctx, tx, a, 'recipient_code', null, input, photo);
  });
  afterCommit(ctx, found.id, [note]);
  ctx.realtime.change('vehicle', 'updated');
  return confirmation;
}

// ------------------------------------------------------------------ GPS

export interface GpsInput {
  lat: number;
  lng: number;
  accuracy_m?: number | null;
  speed_kmh?: number | null;
  heading?: number | null;
  recorded_at?: string | null;
  source: 'device_gps' | 'manual' | 'demo';
}

export async function recordVehicleLocation(ctx: AppContext, vehicleId: string, actor: Actor, input: GpsInput) {
  const recordedAt = input.recorded_at ? new Date(input.recorded_at) : new Date();
  if (Number.isNaN(recordedAt.getTime())) throw badRequest('recorded_at is not a valid date.');
  if (recordedAt.getTime() > Date.now() + 5 * 60_000) throw badRequest('recorded_at is in the future. Check the device clock.');
  if (input.accuracy_m != null && input.accuracy_m > 2000) throw badRequest('GPS accuracy is too low (over 2 km). Wait for a better fix.');

  const v = (await ctx.db.query<any>('select * from vehicles where id = $1', [vehicleId])).rows[0];
  if (!v) throw notFound('Vehicle');
  if (actor?.role === 'relief_team' && v.relief_team_id !== actor.relief_team_id) throw forbidden('You can only send locations for your own team\'s vehicles.');

  const active = (
    await ctx.db.query<any>(`select * from resource_allocations where vehicle_id = $1 and status = any($2::text[]) order by dispatched_at desc limit 1`, [vehicleId, ACTIVE])
  ).rows[0];

  const point = (
    await ctx.db.query<any>(
      `insert into vehicle_locations (vehicle_id, allocation_id, lat, lng, accuracy_m, speed_kmh, heading, source, recorded_at, recorded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
      [vehicleId, active?.id ?? null, input.lat, input.lng, input.accuracy_m ?? null, input.speed_kmh ?? null, input.heading ?? null, input.source, recordedAt.toISOString(), actor?.id ?? null],
    )
  ).rows[0];
  await ctx.db.query(
    `update vehicles set last_lat = $2, last_lng = $3, last_seen_at = $4, last_source = $5 where id = $1 and (last_seen_at is null or last_seen_at <= $4)`,
    [vehicleId, input.lat, input.lng, recordedAt.toISOString(), input.source],
  );

  let allocationStatus: string | null = active?.status ?? null;
  if (active) {
    if (active.status === 'dispatched') {
      await updateDeliveryStatus(ctx, active.id, actor, { status: 'in_transit', note: 'First GPS position received after dispatch.', lat: input.lat, lng: input.lng });
      allocationStatus = 'in_transit';
    }
    const distM = haversineKm(input, { lat: active.dest_lat, lng: active.dest_lng }) * 1000;
    if (distM <= ctx.config.arrivalRadiusM) {
      await updateDeliveryStatus(ctx, active.id, actor, { status: 'arrived', lat: input.lat, lng: input.lng, detection: 'gps_geofence' });
      allocationStatus = 'arrived';
    }
  }
  ctx.realtime.vehicleLocation({ vehicle_id: vehicleId, registration: v.registration, allocation_id: active?.id ?? null, allocation_status: allocationStatus, ...point });
  ctx.realtime.change('vehicle', 'updated', vehicleId);
  return { point, allocationId: active?.id ?? null, allocationStatus };
}

// ------------------------------------------------------------------ background checks

export async function checkDelays(ctx: AppContext) {
  const { rows } = await ctx.db.query<any>(
    `select a.id, a.code, a.destination_name, a.expected_delivery_at, r.name as resource_name
       from resource_allocations a join resources r on r.id = a.resource_id
      where a.status in ('dispatched','in_transit') and a.expected_delivery_at < now() and not a.delay_notified`,
  );
  for (const a of rows) {
    await ctx.db.transaction(async (tx) => {
      await tx.query('update resource_allocations set delay_notified = true where id = $1', [a.id]);
      await addEvent(tx, a.id, 'delayed', null, null, null, `Expected delivery time ${new Date(a.expected_delivery_at).toISOString()} has passed.`);
    });
    await ctx.notify.create({
      type: 'delay',
      severity: 'warning',
      title: `Delivery delayed: ${a.code}`,
      message: `${a.resource_name} for ${a.destination_name} has passed its expected delivery time.`,
      entityType: 'allocation',
      entityId: a.id,
    });
    ctx.realtime.change('allocation', 'updated', a.id);
  }
  return rows.length;
}

// ------------------------------------------------------------------ demo replay (clearly labelled)

const replays = new Map<string, NodeJS.Timeout>();

/**
 * DEMONSTRATION ONLY: moves a vehicle along the planned route by inserting GPS points
 * marked source = 'demo'. The UI labels every such point as simulated. Never used
 * automatically; an administrator must start it explicitly.
 */
export async function startDemoReplay(ctx: AppContext, allocationId: string, opts: { steps?: number; intervalMs?: number } = {}) {
  if (!ctx.config.demoFeatures) throw forbidden('Demo features are disabled (DEMO_FEATURES=false).');
  const a = (
    await ctx.db.query<any>(
      `select a.*, w.lat as wh_lat, w.lng as wh_lng from resource_allocations a join resources r on r.id = a.resource_id
         join warehouses w on w.id = r.warehouse_id where a.id = $1`,
      [allocationId],
    )
  ).rows[0];
  if (!a) throw notFound('Allocation');
  if (!ACTIVE.includes(a.status)) throw conflict('Start a demo replay only for a dispatched or in-transit delivery.');
  if (replays.has(allocationId)) throw conflict('A demo replay is already running for this delivery.');

  const last = (await ctx.db.query<any>('select lat, lng from vehicle_locations where allocation_id = $1 order by recorded_at desc limit 1', [allocationId])).rows[0];
  const start = last ?? { lat: a.wh_lat, lng: a.wh_lng };
  const coords: number[][] = a.planned_route?.coordinates?.length > 2 ? a.planned_route.coordinates : [[start.lng, start.lat], [a.dest_lng, a.dest_lat]];
  // Build a path from the current position to the destination along the planned geometry.
  const nearestIdx = coords.reduce((best, c, i) => (haversineKm({ lat: c[1], lng: c[0] }, start) < haversineKm({ lat: coords[best][1], lng: coords[best][0] }, start) ? i : best), 0);
  const path = [[start.lng, start.lat], ...coords.slice(nearestIdx + 1)];
  if (path.length < 2) path.push([a.dest_lng, a.dest_lat]);
  const steps = opts.steps ?? 20;
  const points: { lat: number; lng: number }[] = [];
  const segLens = path.slice(1).map((c, i) => haversineKm({ lat: path[i][1], lng: path[i][0] }, { lat: c[1], lng: c[0] }));
  const total = segLens.reduce((x, y) => x + y, 0) || 1;
  for (let s = 1; s <= steps; s++) {
    let d = (total * s) / steps;
    let i = 0;
    while (i < segLens.length - 1 && d > segLens[i]) d -= segLens[i++];
    const f = segLens[i] ? Math.min(1, d / segLens[i]) : 1;
    points.push({ lat: path[i][1] + (path[i + 1][1] - path[i][1]) * f, lng: path[i][0] + (path[i + 1][0] - path[i][0]) * f });
  }

  const intervalMs = opts.intervalMs ?? 3000;
  let idx = 0;
  const timer = setInterval(async () => {
    const p = points[idx++];
    if (!p) {
      clearInterval(timer);
      replays.delete(allocationId);
      return;
    }
    try {
      const r = await recordVehicleLocation(ctx, a.vehicle_id, null, { ...p, speed_kmh: 32, accuracy_m: 10, source: 'demo' });
      if (r.allocationStatus === 'arrived' || !r.allocationId) {
        clearInterval(timer);
        replays.delete(allocationId);
      }
    } catch (err) {
      console.warn('[demo] replay stopped:', (err as Error).message);
      clearInterval(timer);
      replays.delete(allocationId);
    }
  }, intervalMs);
  replays.set(allocationId, timer);
  return { steps: points.length, intervalMs, label: 'DEMONSTRATION DATA: simulated GPS points marked source=demo' };
}

export function stopAllReplays() {
  for (const t of replays.values()) clearInterval(t);
  replays.clear();
}
