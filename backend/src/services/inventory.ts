import type { AppContext } from '../context.js';
import type { AuthUser } from '../auth/auth.js';
import { conflict, notFound } from '../utils/errors.js';
import { codes } from './codes.js';

export interface ResourceInput {
  name: string;
  category: 'food' | 'water' | 'medicine' | 'medical_equipment' | 'clothing' | 'rescue_equipment' | 'shelter';
  unit: string;
  quantity: number;
  low_stock_threshold: number;
  warehouse_id: string;
  expiry_date?: string | null;
}

export async function createResource(ctx: AppContext, input: ResourceInput, actor: AuthUser | null, isDemo = false) {
  const resource = await ctx.db.transaction(async (tx) => {
    const wh = (await tx.query<any>('select code, name from warehouses where id = $1', [input.warehouse_id])).rows[0];
    if (!wh) throw notFound('Warehouse');
    const { rows } = await tx.query<any>(
      `insert into resources (code, name, category, unit, quantity, low_stock_threshold, warehouse_id, expiry_date, created_by, is_demo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
      [codes.resource(), input.name, input.category, input.unit, input.quantity, input.low_stock_threshold, input.warehouse_id, input.expiry_date ?? null, actor?.id ?? null, isDemo],
    );
    const r = rows[0];
    await ctx.ledger.record(tx, {
      resourceId: r.id,
      eventType: 'resource_created',
      details: { resource_code: r.code, name: r.name, category: r.category, initial_quantity: r.quantity, unit: r.unit, warehouse_code: wh.code },
    });
    return r;
  });
  ctx.realtime.change('resource', 'created', resource.id);
  ctx.realtime.change('blockchain', 'created');
  void ctx.ledger.scheduleAnchor();
  return resource;
}

/** Restock (+) or write-off (−). The database CHECK constraint is the final guard against negative stock. */
export async function adjustStock(ctx: AppContext, id: string, delta: number, reason: string, actor: AuthUser) {
  const before = (await ctx.db.query<any>('select quantity from resources where id = $1', [id])).rows[0];
  if (!before) throw notFound('Resource');
  const { rows } = await ctx.db.query<any>(
    `update resources set quantity = quantity + $2 where id = $1 and quantity + $2 >= 0 returning *`,
    [id, delta],
  );
  if (!rows[0]) throw conflict(`Cannot remove ${Math.abs(delta)} units: only ${before.quantity} are in stock.`);
  console.info(`[inventory] ${actor.email} adjusted ${rows[0].code} by ${delta} (${reason})`);
  ctx.realtime.change('resource', 'updated', id);
  if (delta < 0) await ctx.notify.checkLowStock(id, before.quantity);
  return rows[0];
}
