import { Router } from 'express';
import type { AppContext } from '../context.js';
import { requireRole, STAFF_ROLES } from '../auth/auth.js';
import { asyncHandler } from '../utils/errors.js';

/** Every figure is computed from database records at request time. */
export function dashboardRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/summary', requireRole(...STAFF_ROLES), asyncHandler(async (_req, res) => {
    const db = ctx.db;
    const [stats, byCategory, byPriority, bySeverity, alerts, updates, chain, trend] = await Promise.all([
      db.query<any>(`
        select
          (select count(*)::int from disasters where status <> 'rejected') as total_incidents,
          (select count(*)::int from disasters where status in ('verified','active')) as active_incidents,
          (select coalesce(sum(affected_people),0)::int from disasters where status <> 'rejected') as affected_people,
          (select count(*)::int from victims where priority = 'P1' and assistance_status not in ('assisted','closed')) as critical_victims,
          (select coalesce(sum(people_rescued),0)::int from disasters where status <> 'rejected') as people_rescued,
          (select count(*)::int from victims) as registered_victims,
          (select coalesce(sum(quantity),0)::int from resources) as resources_available,
          (select coalesce(sum(quantity),0)::int from resource_allocations where status in ('dispatched','in_transit','arrived','distributed','confirmed')) as resources_dispatched,
          (select coalesce(sum(c.quantity_received),0)::int from delivery_confirmations c) as resources_delivered,
          (select count(*)::int from resource_allocations where status in ('allocated','dispatched','in_transit','arrived','distributed')) as pending_deliveries,
          (select count(*)::int from resource_allocations where status in ('arrived','distributed')) as awaiting_verification,
          (select count(*)::int from resources where quantity <= low_stock_threshold) as low_stock_items`),
      db.query<any>(`
        select c.category,
          coalesce((select sum(quantity) from resources r where r.category = c.category),0)::int as available,
          coalesce((select sum(a.quantity) from resource_allocations a join resources r on r.id = a.resource_id
                    where r.category = c.category and a.status in ('dispatched','in_transit','arrived','distributed')),0)::int as in_progress,
          coalesce((select sum(dc.quantity_received) from delivery_confirmations dc join resource_allocations a on a.id = dc.allocation_id
                    join resources r on r.id = a.resource_id where r.category = c.category),0)::int as delivered
        from (values ('food'),('water'),('medicine'),('medical_equipment'),('clothing'),('rescue_equipment'),('shelter')) as c(category)`),
      db.query<any>(`select p.priority, count(v.id)::int as count from (values ('P1'),('P2'),('P3'),('P4')) p(priority)
                     left join victims v on v.priority = p.priority and v.assistance_status not in ('closed') group by p.priority order by p.priority`),
      db.query<any>(`select s.severity, count(d.id)::int as count from (values ('low'),('moderate'),('high'),('critical')) s(severity)
                     left join disasters d on d.severity = s.severity and d.status not in ('rejected','closed') group by s.severity`),
      db.query<any>(`select id, type, severity, title, message, created_at from notifications
                     where severity in ('critical','warning') and target_user_id is null order by created_at desc limit 8`),
      db.query<any>(`select id, code, title, disaster_type, severity, status, region, affected_people, updated_at, is_demo
                     from disasters where status <> 'rejected' order by updated_at desc limit 6`),
      db.query<any>(`select t.id, t.tx_label, t.event_type, t.chain_status, t.tx_hash, t.data_hash, t.created_at, r.code as resource_code, r.name as resource_name
                     from blockchain_transactions t join resources r on r.id = t.resource_id order by t.seq desc limit 8`),
      db.query<any>(`select to_char(d::date, 'YYYY-MM-DD') as day,
                       (select count(*)::int from victims v where v.created_at::date = d::date) as victims,
                       (select count(*)::int from resource_allocations a where a.dispatched_at::date = d::date) as dispatches,
                       (select count(*)::int from delivery_confirmations c where c.confirmed_at::date = d::date) as confirmations
                     from generate_series(current_date - 6, current_date, interval '1 day') d order by d`),
    ]);
    res.json({
      stats: stats.rows[0],
      resourcesByCategory: byCategory.rows,
      victimsByPriority: byPriority.rows,
      disastersBySeverity: bySeverity.rows,
      alerts: alerts.rows,
      recentDisasters: updates.rows,
      recentTransactions: chain.rows,
      activity: trend.rows,
      generatedAt: new Date().toISOString(),
    });
  }));

  return r;
}
