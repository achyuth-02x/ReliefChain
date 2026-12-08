import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { can, requirePermission } from '../auth/auth.js';
import { asyncHandler, forbidden, notFound } from '../utils/errors.js';
import { imageUpload } from '../utils/storage.js';
import { formNumber, isoDate, lat, lng, optionalText, optionalUuid, parseId, uuid } from '../utils/validation.js';
import {
  approveAllocation, cancelAllocation, confirmByWorker, createAllocation, dispatchAllocation, recordVehicleLocation,
  regenerateRecipientCode, rejectAllocation, startDemoReplay, updateDeliveryStatus,
} from '../services/logistics.js';
import { computeJourney } from '../services/geo.js';

const STATUSES = ['allocated', 'dispatched', 'in_transit', 'arrived', 'distributed', 'confirmed', 'cancelled'] as const;

export function allocationRoutes(ctx: AppContext) {
  const r = Router();
  const upload = imageUpload(ctx.config.maxUploadBytes);

  const baseSelect = `
    select a.id, a.code, a.resource_id, a.quantity, a.disaster_id, a.destination_name, a.dest_lat, a.dest_lng, a.destination_facility_id,
           a.vehicle_id, a.relief_team_id, a.status, a.approval_status, a.approved_at, a.dispatched_at, a.expected_delivery_at, a.arrived_at,
           a.distributed_at, a.distributed_quantity, a.confirmed_at, a.planned_distance_km, a.route_source, a.notes, a.is_demo, a.created_at, a.updated_at,
           a.recipient_code_attempts, (a.recipient_code_hash is not null) as has_recipient_code,
           r.code as resource_code, r.name as resource_name, r.category, r.unit,
           w.id as warehouse_id, w.code as warehouse_code, w.name as warehouse_name, w.lat as warehouse_lat, w.lng as warehouse_lng,
           v.registration as vehicle_registration, v.vehicle_type, t.name as team_name, t.code as team_code, d.title as disaster_title,
           ab.full_name as allocated_by_name, ap.full_name as approved_by_name,
           c.confirmation_code, c.quantity_received, c.method as confirmation_method, c.confirmed_at as confirmation_time, c.has_discrepancy
      from resource_allocations a
      join resources r on r.id = a.resource_id
      join warehouses w on w.id = r.warehouse_id
      left join vehicles v on v.id = a.vehicle_id
      left join relief_teams t on t.id = a.relief_team_id
      left join disasters d on d.id = a.disaster_id
      left join users ab on ab.id = a.allocated_by
      left join users ap on ap.id = a.approved_by
      left join delivery_confirmations c on c.allocation_id = a.id`;

  r.get('/', requirePermission('viewTracking'), asyncHandler(async (req, res) => {
    const q = z.object({ status: z.string().optional(), resource_id: optionalUuid, mine: z.enum(['true']).optional() }).parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    if (req.user!.role === 'relief_team' || q.mine) { params.push(req.user!.relief_team_id); where.push(`a.relief_team_id = $${params.length}`); }
    if (q.status) {
      const list = q.status.split(',').filter((s) => (STATUSES as readonly string[]).includes(s));
      params.push(list);
      where.push(`a.status = any($${params.length}::text[])`);
    }
    if (q.resource_id) { params.push(q.resource_id); where.push(`a.resource_id = $${params.length}`); }
    const { rows } = await ctx.db.query(`${baseSelect} ${where.length ? 'where ' + where.join(' and ') : ''} order by a.created_at desc limit 300`, params);
    res.json({ allocations: rows });
  }));

  r.post('/', requirePermission('createAllocation'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        resource_id: uuid,
        quantity: z.coerce.number().int().positive('Quantity must be at least 1.').max(10_000_000),
        destination_name: z.string().trim().min(2).max(200),
        dest_lat: lat,
        dest_lng: lng,
        disaster_id: optionalUuid,
        destination_facility_id: optionalUuid,
        vehicle_id: optionalUuid,
        relief_team_id: optionalUuid,
        expected_delivery_at: isoDate,
        notes: optionalText(1000),
      })
      .parse(req.body);
    res.status(201).json({ allocation: await createAllocation(ctx, body, req.user!) });
  }));

  /** Full journey view: route, recorded GPS track, computed distances, timeline and confirmation. */
  r.get('/:id', requirePermission('viewTracking'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const a = (await ctx.db.query<any>(`${baseSelect} where a.id = $1`, [id])).rows[0];
    if (!a) throw notFound('Allocation');
    if (req.user!.role === 'relief_team' && a.relief_team_id !== req.user!.relief_team_id) throw forbidden('This delivery is assigned to a different relief team.');
    const [route, points, events, confirmation, chain] = await Promise.all([
      ctx.db.query<any>('select planned_route from resource_allocations where id = $1', [id]),
      ctx.db.query<any>('select id, lat, lng, accuracy_m, speed_kmh, heading, source, recorded_at, received_at from vehicle_locations where allocation_id = $1 order by recorded_at', [id]),
      ctx.db.query<any>('select e.*, u.full_name as actor_name, u.role as actor_role from delivery_events e left join users u on u.id = e.actor_id where allocation_id = $1 order by e.created_at', [id]),
      ctx.db.query<any>('select c.*, u.full_name as confirmed_by_name from delivery_confirmations c left join users u on u.id = c.confirmed_by where allocation_id = $1', [id]),
      ctx.db.query<any>('select id, tx_label, event_type, chain_status, tx_hash, data_hash, block_number, created_at from blockchain_transactions where allocation_id = $1 order by seq', [id]),
    ]);
    const started = ['dispatched', 'in_transit', 'arrived', 'distributed', 'confirmed'].includes(a.status);
    const arrived = ['arrived', 'distributed', 'confirmed'].includes(a.status);
    const journey = started
      ? computeJourney({
          origin: { lat: a.warehouse_lat, lng: a.warehouse_lng },
          destination: { lat: a.dest_lat, lng: a.dest_lng },
          plannedRouteKm: a.planned_distance_km,
          points: points.rows,
          arrived,
        })
      : null;
    const sources = [...new Set(points.rows.map((p) => p.source))];
    res.json({
      allocation: a,
      plannedRoute: route.rows[0]?.planned_route ?? null,
      track: points.rows,
      current: points.rows[points.rows.length - 1] ?? null,
      journey,
      dataSources: {
        sources,
        containsDemoData: sources.includes('demo'),
        hasLiveGps: sources.includes('device_gps'),
        message: points.rows.length === 0
          ? 'No GPS positions recorded yet for this journey.'
          : sources.includes('demo')
            ? 'Contains DEMONSTRATION data (simulated GPS points). Not real vehicle tracking.'
            : sources.includes('device_gps')
              ? 'Positions recorded from the relief team device GPS.'
              : 'Positions entered manually by the relief team.',
      },
      timeline: events.rows,
      confirmation: confirmation.rows[0] ?? null,
      verification: {
        receivedByAffectedPeople: a.status === 'confirmed',
        status: a.status === 'confirmed' ? 'confirmed' : arrived ? 'pending_verification' : 'not_delivered_yet',
      },
      blockchain: chain.rows,
    });
  }));

  r.post('/:id/approve', requirePermission('approveAllocation'), asyncHandler(async (req, res) => {
    res.json({ allocation: await approveAllocation(ctx, parseId(req.params.id), req.user!) });
  }));

  r.post('/:id/reject', requirePermission('approveAllocation'), asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters).').max(500) }).parse(req.body);
    res.json({ allocation: await rejectAllocation(ctx, parseId(req.params.id), req.user!, reason) });
  }));

  r.post('/:id/dispatch', requirePermission('dispatch'), asyncHandler(async (req, res) => {
    const body = z.object({ vehicle_id: optionalUuid, relief_team_id: optionalUuid, expected_delivery_at: isoDate }).parse(req.body ?? {});
    const result = await dispatchAllocation(ctx, parseId(req.params.id), req.user!, body);
    res.json({
      ...result,
      recipientCodeNotice: 'Share this one-time code only with the receiving camp coordinator. It is shown once and stored only as a hash.',
    });
  }));

  r.post('/:id/status', requirePermission('updateDelivery'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        status: z.enum(['in_transit', 'arrived', 'distributed']),
        distributed_quantity: z.coerce.number().int().min(0).nullable().optional(),
        note: optionalText(500),
        lat: lat.nullable().optional(),
        lng: lng.nullable().optional(),
      })
      .parse(req.body);
    res.json({ allocation: await updateDeliveryStatus(ctx, parseId(req.params.id), req.user!, { ...body, detection: 'manual' }) });
  }));

  r.post('/:id/cancel', requirePermission('createAllocation'), asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters).').max(500) }).parse(req.body);
    res.json({ allocation: await cancelAllocation(ctx, parseId(req.params.id), req.user!, reason) });
  }));

  r.post('/:id/recipient-code', requirePermission('approveAllocation'), asyncHandler(async (req, res) => {
    res.json({ recipientCode: await regenerateRecipientCode(ctx, parseId(req.params.id), req.user!) });
  }));

  r.post('/:id/confirm', requirePermission('confirmDelivery'), upload.single('photo'), asyncHandler(async (req, res) => {
    const body = z
      .object({ quantity_received: formNumber, recipient_label: optionalText(120), notes: optionalText(1000) })
      .parse(req.body);
    const confirmation = await confirmByWorker(ctx, parseId(req.params.id), req.user!, body, req.file?.buffer);
    res.status(201).json({ confirmation });
  }));

  r.post('/:id/demo-replay', requirePermission('manageSettings'), asyncHandler(async (req, res) => {
    res.json(await startDemoReplay(ctx, parseId(req.params.id)));
  }));

  return r;
}

export function gpsRoutes(ctx: AppContext) {
  const r = Router();
  /** Relief team devices post real GPS fixes here (browser geolocation or a GPS tracker). */
  r.post('/:vehicleId/locations', requirePermission('postGps'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        lat,
        lng,
        accuracy_m: z.coerce.number().min(0).nullable().optional(),
        speed_kmh: z.coerce.number().min(0).max(400).nullable().optional(),
        heading: z.coerce.number().min(0).max(360).nullable().optional(),
        recorded_at: isoDate,
        source: z.enum(['device_gps', 'manual']).default('device_gps'),
      })
      .parse(req.body);
    if (!can(req.user!.role, 'postGps')) throw forbidden();
    res.status(201).json(await recordVehicleLocation(ctx, parseId(req.params.vehicleId, 'vehicle id'), req.user!, body));
  }));

  r.get('/:vehicleId/locations', requirePermission('viewTracking'), asyncHandler(async (req, res) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(5000).default(500) }).parse(req.query);
    const { rows } = await ctx.db.query(
      'select * from vehicle_locations where vehicle_id = $1 order by recorded_at desc limit $2',
      [parseId(req.params.vehicleId, 'vehicle id'), q.limit],
    );
    res.json({ locations: rows.reverse() });
  }));
  return r;
}
