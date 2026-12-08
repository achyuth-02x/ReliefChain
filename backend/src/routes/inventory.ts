import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission, requireRole, STAFF_ROLES } from '../auth/auth.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';
import { lat, lng, optionalText, optionalUuid, parseId, uuid } from '../utils/validation.js';
import { adjustStock, createResource } from '../services/inventory.js';

export const CATEGORIES = ['food', 'water', 'medicine', 'medical_equipment', 'clothing', 'rescue_equipment', 'shelter'] as const;

const resourceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.enum(CATEGORIES),
  unit: z.string().trim().min(1).max(30).default('units'),
  quantity: z.coerce.number().int().min(0, 'Quantity cannot be negative.').max(10_000_000),
  low_stock_threshold: z.coerce.number().int().min(0).max(10_000_000).default(0),
  warehouse_id: uuid,
  expiry_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'), z.literal(''), z.null()]).optional().transform((v) => v || null),
});

/** Resources, warehouses, vehicles, relief teams and facilities. */
export function inventoryRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/resources', requirePermission('viewInventory'), asyncHandler(async (req, res) => {
    const q = z.object({ category: z.enum(CATEGORIES).optional(), warehouse_id: optionalUuid, low_stock: z.enum(['true']).optional(), search: z.string().trim().max(100).optional() }).parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    if (q.category) { params.push(q.category); where.push(`r.category = $${params.length}`); }
    if (q.warehouse_id) { params.push(q.warehouse_id); where.push(`r.warehouse_id = $${params.length}`); }
    if (q.low_stock) where.push('r.quantity <= r.low_stock_threshold');
    if (q.search) { params.push(`%${q.search}%`); where.push(`(r.name ilike $${params.length} or r.code ilike $${params.length})`); }
    const { rows } = await ctx.db.query(
      `select r.*, w.name as warehouse_name, w.code as warehouse_code,
              coalesce((select sum(a.quantity) from resource_allocations a where a.resource_id = r.id and a.status = 'allocated'),0)::int as reserved,
              coalesce((select sum(a.quantity) from resource_allocations a where a.resource_id = r.id and a.status in ('dispatched','in_transit','arrived')),0)::int as in_transit,
              coalesce((select sum(a.quantity) from resource_allocations a where a.resource_id = r.id and a.status in ('distributed','confirmed')),0)::int as distributed,
              (r.quantity <= r.low_stock_threshold) as is_low_stock
         from resources r join warehouses w on w.id = r.warehouse_id
        ${where.length ? 'where ' + where.join(' and ') : ''} order by r.category, r.name`,
      params,
    );
    res.json({ resources: rows });
  }));

  r.post('/resources', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const body = resourceSchema.parse(req.body);
    res.status(201).json({ resource: await createResource(ctx, body, req.user!) });
  }));

  r.post('/resources/:id/adjust', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z
      .object({
        delta: z.coerce.number().int().refine((n) => n !== 0, 'Enter a non-zero amount.'),
        reason: z.string().trim().min(3, 'Give a short reason.').max(300),
      })
      .parse(req.body);
    res.json({ resource: await adjustStock(ctx, id, body.delta, body.reason, req.user!) });
  }));

  r.patch('/resources/:id', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ name: z.string().trim().min(2).max(120).optional(), low_stock_threshold: z.coerce.number().int().min(0).optional(), unit: z.string().trim().min(1).max(30).optional() }).parse(req.body);
    const entries = Object.entries(body).filter(([, v]) => v !== undefined);
    if (!entries.length) { res.json({ resource: (await ctx.db.query('select * from resources where id = $1', [id])).rows[0] }); return; }
    const { rows } = await ctx.db.query(`update resources set ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1 returning *`, [id, ...entries.map(([, v]) => v)]);
    if (!rows[0]) throw notFound('Resource');
    ctx.realtime.change('resource', 'updated', id);
    res.json({ resource: rows[0] });
  }));

  r.get('/warehouses', requireRole(...STAFF_ROLES), asyncHandler(async (_req, res) => {
    const { rows } = await ctx.db.query(
      `select w.*, coalesce((select sum(quantity) from resources r where r.warehouse_id = w.id),0)::int as stock_units,
              (select count(*)::int from resources r where r.warehouse_id = w.id) as item_count from warehouses w order by w.name`,
    );
    res.json({ warehouses: rows });
  }));

  r.post('/warehouses', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const body = z.object({ code: z.string().trim().min(2).max(20), name: z.string().trim().min(2).max(120), address: optionalText(300), lat, lng, manager_name: optionalText(120) }).parse(req.body);
    const { rows } = await ctx.db.query(`insert into warehouses (code, name, address, lat, lng, manager_name) values ($1,$2,$3,$4,$5,$6) returning *`, [body.code.toUpperCase(), body.name, body.address, body.lat, body.lng, body.manager_name]);
    res.status(201).json({ warehouse: rows[0] });
  }));

  r.get('/vehicles', requireRole(...STAFF_ROLES), asyncHandler(async (req, res) => {
    const params: unknown[] = [];
    let where = '';
    if (req.query.mine === 'true' && req.user!.relief_team_id) { params.push(req.user!.relief_team_id); where = 'where v.relief_team_id = $1'; }
    const { rows } = await ctx.db.query(
      `select v.*, t.name as team_name, t.code as team_code, w.name as home_warehouse_name,
              (select a.id from resource_allocations a where a.vehicle_id = v.id and a.status in ('dispatched','in_transit') limit 1) as active_allocation_id,
              (select a.code from resource_allocations a where a.vehicle_id = v.id and a.status in ('dispatched','in_transit') limit 1) as active_allocation_code
         from vehicles v left join relief_teams t on t.id = v.relief_team_id left join warehouses w on w.id = v.home_warehouse_id ${where}
        order by v.registration`,
      params,
    );
    res.json({ vehicles: rows });
  }));

  r.post('/vehicles', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        registration: z.string().trim().min(3).max(30),
        vehicle_type: z.enum(['truck', 'van', 'boat', 'ambulance', 'helicopter', 'other']),
        capacity_kg: z.coerce.number().int().positive().nullable().optional(),
        relief_team_id: optionalUuid,
        home_warehouse_id: optionalUuid,
      })
      .parse(req.body);
    const { rows } = await ctx.db.query(
      `insert into vehicles (registration, vehicle_type, capacity_kg, relief_team_id, home_warehouse_id) values (upper($1),$2,$3,$4,$5) returning *`,
      [body.registration, body.vehicle_type, body.capacity_kg ?? null, body.relief_team_id, body.home_warehouse_id],
    );
    ctx.realtime.change('vehicle', 'created', rows[0].id);
    res.status(201).json({ vehicle: rows[0] });
  }));

  r.patch('/vehicles/:id', requirePermission('manageInventory'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z.object({ status: z.enum(['available', 'maintenance']).optional(), relief_team_id: optionalUuid }).parse(req.body);
    const active = (await ctx.db.query(`select 1 from resource_allocations where vehicle_id = $1 and status in ('dispatched','in_transit')`, [id])).rows[0];
    if (active && body.status) throw conflict('This vehicle is on an active delivery, so its status cannot be changed now.');
    const { rows } = await ctx.db.query(
      `update vehicles set status = coalesce($2, status), relief_team_id = case when $3::boolean then $4::uuid else relief_team_id end where id = $1 returning *`,
      [id, body.status ?? null, 'relief_team_id' in req.body, body.relief_team_id],
    );
    if (!rows[0]) throw notFound('Vehicle');
    ctx.realtime.change('vehicle', 'updated', id);
    res.json({ vehicle: rows[0] });
  }));

  r.get('/teams', requireRole(...STAFF_ROLES), asyncHandler(async (_req, res) => {
    const { rows } = await ctx.db.query(
      `select t.*, (select count(*)::int from vehicles v where v.relief_team_id = t.id) as vehicle_count,
              (select count(*)::int from users u where u.relief_team_id = t.id) as user_count from relief_teams t order by t.name`,
    );
    res.json({ teams: rows });
  }));

  r.get('/facilities', asyncHandler(async (_req, res) => {
    const { rows } = await ctx.db.query(`select * from facilities order by facility_type, name`);
    res.json({ facilities: rows });
  }));

  r.post('/facilities', requirePermission('createDisaster'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(2).max(160),
        facility_type: z.enum(['hospital', 'relief_camp', 'shelter', 'distribution_centre']),
        lat,
        lng,
        capacity: z.coerce.number().int().min(0).nullable().optional(),
        contact_phone: optionalText(30),
        disaster_id: optionalUuid,
      })
      .parse(req.body);
    const { rows } = await ctx.db.query(
      `insert into facilities (name, facility_type, lat, lng, capacity, contact_phone, disaster_id) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [body.name, body.facility_type, body.lat, body.lng, body.capacity ?? null, body.contact_phone, body.disaster_id],
    );
    ctx.realtime.broadcast('facility', 'created', rows[0].id);
    res.status(201).json({ facility: rows[0] });
  }));

  return r;
}
