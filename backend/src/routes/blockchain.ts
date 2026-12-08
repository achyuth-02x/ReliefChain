import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission } from '../auth/auth.js';
import { asyncHandler, notFound } from '../utils/errors.js';
import { optionalUuid, parseId } from '../utils/validation.js';
import { LEDGER_EVENTS } from '../services/ledger.js';

/** Explorer-style, read-only views of the audit trail (any signed-in user: transparency). */
export function blockchainRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/status', asyncHandler(async (_req, res) => {
    res.json(await ctx.ledger.status());
  }));

  r.get('/transactions', asyncHandler(async (req, res) => {
    const q = z
      .object({
        resource_id: optionalUuid,
        allocation_id: optionalUuid,
        event_type: z.enum(LEDGER_EVENTS).optional(),
        status: z.enum(['pending', 'confirmed', 'failed']).optional(),
        search: z.string().trim().max(120).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    if (q.resource_id) { params.push(q.resource_id); where.push(`t.resource_id = $${params.length}`); }
    if (q.allocation_id) { params.push(q.allocation_id); where.push(`t.allocation_id = $${params.length}`); }
    if (q.event_type) { params.push(q.event_type); where.push(`t.event_type = $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`t.chain_status = $${params.length}`); }
    if (q.search) {
      params.push(`%${q.search}%`);
      where.push(`(t.tx_label ilike $${params.length} or t.tx_hash ilike $${params.length} or t.data_hash ilike $${params.length} or r.code ilike $${params.length} or a.code ilike $${params.length})`);
    }
    params.push(q.limit);
    const { rows } = await ctx.db.query(
      `select t.id, t.seq, t.tx_label, t.event_type, t.data_hash, t.prev_data_hash, t.chain_status, t.chain_event_id, t.tx_hash,
              t.block_number, t.chain_id, t.from_account, t.contract_address, t.last_error, t.created_at, t.anchored_at,
              t.resource_id, t.allocation_id, r.code as resource_code, r.name as resource_name, a.code as allocation_code,
              p.tx_label as prev_tx_label
         from blockchain_transactions t join resources r on r.id = t.resource_id
         left join resource_allocations a on a.id = t.allocation_id
         left join blockchain_transactions p on p.id = t.prev_tx_id
        ${where.length ? 'where ' + where.join(' and ') : ''} order by t.seq desc limit $${params.length}`,
      params,
    );
    res.json({ transactions: rows });
  }));

  r.get('/transactions/:id', asyncHandler(async (req, res) => {
    const { rows } = await ctx.db.query(
      `select t.*, r.code as resource_code, r.name as resource_name, a.code as allocation_code, p.tx_label as prev_tx_label
         from blockchain_transactions t join resources r on r.id = t.resource_id
         left join resource_allocations a on a.id = t.allocation_id left join blockchain_transactions p on p.id = t.prev_tx_id
        where t.id = $1`,
      [parseId(req.params.id)],
    );
    if (!rows[0]) throw notFound('Transaction');
    res.json({ transaction: rows[0] });
  }));

  r.get('/transactions/:id/verify', asyncHandler(async (req, res) => {
    const result = await ctx.ledger.verify(String(req.params.id));
    if (!result) throw notFound('Transaction');
    res.json(result);
  }));

  /** Complete audit trail of one resource, with chain-integrity check across all records. */
  r.get('/resources/:id/trail', asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const resource = (await ctx.db.query<any>('select r.id, r.code, r.name, r.category, r.unit, w.name as warehouse_name from resources r join warehouses w on w.id = r.warehouse_id where r.id = $1', [id])).rows[0];
    if (!resource) throw notFound('Resource');
    const { rows } = await ctx.db.query<any>(
      `select t.*, a.code as allocation_code from blockchain_transactions t left join resource_allocations a on a.id = t.allocation_id
        where t.resource_id = $1 order by t.seq`,
      [id],
    );
    let intact = true;
    for (let i = 0; i < rows.length; i++) {
      const expectedPrev = i === 0 ? null : rows[i - 1].data_hash;
      rows[i].link_ok = rows[i].prev_data_hash === expectedPrev;
      if (!rows[i].link_ok) intact = false;
    }
    res.json({ resource, trail: rows, chainIntact: intact });
  }));

  r.post('/sync', requirePermission('syncChain'), asyncHandler(async (_req, res) => {
    await ctx.ledger.scheduleAnchor();
    res.json(await ctx.ledger.status());
  }));

  return r;
}
