import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission } from '../auth/auth.js';
import { asyncHandler } from '../utils/errors.js';
import { toCsv } from '../utils/csv.js';
import { DISASTER_TYPES } from './disasters.js';

const filterSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  region: z.string().trim().max(100).optional(),
  type: z.enum(DISASTER_TYPES).optional(),
});
type Filters = z.infer<typeof filterSchema>;

/** Builds a WHERE clause on the disasters alias "d" plus a date range on a given column. */
function filterSql(f: Filters, dateColumn: string, startIndex = 1) {
  const params: unknown[] = [];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${startIndex + params.length - 1}`)); };
  if (f.from) add(`${dateColumn} >= ?::date`, f.from);
  if (f.to) add(`${dateColumn} < (?::date + 1)`, f.to);
  if (f.region) add(`d.region ilike ?`, `%${f.region}%`);
  if (f.type) add(`d.disaster_type = ?`, f.type);
  return { where: where.length ? where.join(' and ') : 'true', params };
}

export function reportRoutes(ctx: AppContext) {
  const r = Router();

  async function buildReport(f: Filters) {
    const vf = filterSql(f, 'v.created_at');
    const af = filterSql(f, 'a.created_at');
    const df = filterSql(f, 'd.started_at');
    const asf = filterSql(f, 'x.created_at');
    const db = ctx.db;
    const [totals, byPriority, deliveries, damage, byLocation, response, byType] = await Promise.all([
      db.query<any>(`select coalesce(sum(d.affected_people),0)::int as affected_population, coalesce(sum(d.people_rescued),0)::int as people_rescued,
                       count(*)::int as incidents from disasters d where d.status <> 'rejected' and ${df.where}`, df.params),
      db.query<any>(`select p.priority, count(v.id)::int as count from (values ('P1'),('P2'),('P3'),('P4')) p(priority)
                       left join (victims v left join disasters d on d.id = v.disaster_id) on v.priority = p.priority and ${vf.where}
                      group by p.priority order by p.priority`, vf.params),
      db.query<any>(`select count(*) filter (where a.status <> 'cancelled')::int as total,
                            count(*) filter (where a.status = 'confirmed')::int as confirmed,
                            count(*) filter (where a.status in ('allocated','dispatched','in_transit','arrived','distributed'))::int as pending,
                            count(*) filter (where a.status in ('arrived','distributed'))::int as pending_verification,
                            count(*) filter (where a.status in ('dispatched','in_transit','arrived','distributed','confirmed'))::int as dispatched,
                            coalesce(sum(a.distributed_quantity),0)::int as units_distributed,
                            coalesce(sum(c.quantity_received),0)::int as units_confirmed,
                            count(*) filter (where c.has_discrepancy)::int as discrepancies
                       from resource_allocations a left join delivery_confirmations c on c.allocation_id = a.id
                       left join disasters d on d.id = a.disaster_id where ${af.where}`, af.params),
      db.query<any>(`select d.id, d.code, d.title, d.disaster_type, d.severity, count(x.id)::int as assessments,
                            round(avg(x.damaged_area_pct)::numeric, 1)::float as avg_damaged_pct,
                            count(*) filter (where coalesce(x.corrected_severity, x.predicted_severity) in ('severe','destroyed'))::int as severe_or_destroyed,
                            count(*) filter (where x.review_status = 'pending_review')::int as pending_review
                       from disasters d left join damage_assessments x on x.disaster_id = d.id
                      where d.status <> 'rejected' and ${asf.where} group by d.id order by assessments desc, d.started_at desc`, asf.params),
      db.query<any>(`select a.destination_name, count(*)::int as deliveries, coalesce(sum(a.quantity),0)::int as units_allocated,
                            coalesce(sum(c.quantity_received),0)::int as units_confirmed,
                            count(*) filter (where a.status = 'confirmed')::int as confirmed
                       from resource_allocations a left join delivery_confirmations c on c.allocation_id = a.id
                       left join disasters d on d.id = a.disaster_id
                      where a.status <> 'cancelled' and ${af.where} group by a.destination_name order by units_allocated desc limit 25`, af.params),
      db.query<any>(`select round(avg(extract(epoch from (a.approved_at - a.created_at)) / 3600)::numeric, 2)::float as approval_hours,
                            round(avg(extract(epoch from (a.dispatched_at - a.approved_at)) / 3600)::numeric, 2)::float as dispatch_hours,
                            round(avg(extract(epoch from (a.arrived_at - a.dispatched_at)) / 3600)::numeric, 2)::float as transit_hours,
                            round(avg(extract(epoch from (a.confirmed_at - a.arrived_at)) / 3600)::numeric, 2)::float as verification_hours,
                            round(avg(extract(epoch from (a.confirmed_at - a.created_at)) / 3600)::numeric, 2)::float as end_to_end_hours,
                            round(avg(extract(epoch from (a.dispatched_at - d.started_at)) / 3600)::numeric, 2)::float as incident_to_dispatch_hours
                       from resource_allocations a left join disasters d on d.id = a.disaster_id where ${af.where}`, af.params),
      db.query<any>(`select d.disaster_type, count(*)::int as incidents, coalesce(sum(d.affected_people),0)::int as affected
                       from disasters d where d.status <> 'rejected' and ${df.where} group by d.disaster_type order by affected desc`, df.params),
    ]);
    const del = deliveries.rows[0];
    return {
      filters: f,
      totals: totals.rows[0],
      victimsByPriority: byPriority.rows,
      deliveries: { ...del, success_rate_pct: del.dispatched > 0 ? Math.round((del.confirmed / del.dispatched) * 1000) / 10 : null },
      damageByDisaster: damage.rows,
      distributionByLocation: byLocation.rows,
      responseTimes: response.rows[0],
      disastersByType: byType.rows,
      generatedAt: new Date().toISOString(),
    };
  }

  r.get('/summary', requirePermission('viewReports'), asyncHandler(async (req, res) => {
    res.json(await buildReport(filterSchema.parse(req.query)));
  }));

  const DATASETS = ['victims', 'allocations', 'disasters', 'distribution', 'damage'] as const;
  r.get('/export', requirePermission('viewReports'), asyncHandler(async (req, res) => {
    const f = filterSchema.parse(req.query);
    const { dataset } = z.object({ dataset: z.enum(DATASETS) }).parse(req.query);
    let rows: Record<string, unknown>[] = [];
    if (dataset === 'victims') {
      const vf = filterSql(f, 'v.created_at');
      // Personal contact details are deliberately excluded from exports.
      rows = (await ctx.db.query<any>(
        `select v.case_ref, v.is_anonymous, v.location_name, v.family_members, v.medical_emergency, v.food_need, v.water_need, v.shelter_need,
                array_to_string(v.vulnerabilities, ';') as vulnerabilities, v.recommended_priority, v.priority, v.priority_overridden,
                v.priority_score, v.assistance_status, v.medical_status, d.title as disaster, v.created_at
           from victims v left join disasters d on d.id = v.disaster_id where ${vf.where} order by v.created_at`, vf.params)).rows;
    } else if (dataset === 'allocations') {
      const af = filterSql(f, 'a.created_at');
      rows = (await ctx.db.query<any>(
        `select a.code, r.name as resource, r.category, a.quantity, r.unit, a.destination_name, a.status, a.approval_status,
                v.registration as vehicle, t.name as team, a.dispatched_at, a.expected_delivery_at, a.arrived_at, a.distributed_quantity,
                c.confirmation_code, c.quantity_received, c.method as confirmation_method, c.confirmed_at, d.title as disaster
           from resource_allocations a join resources r on r.id = a.resource_id left join vehicles v on v.id = a.vehicle_id
           left join relief_teams t on t.id = a.relief_team_id left join delivery_confirmations c on c.allocation_id = a.id
           left join disasters d on d.id = a.disaster_id where ${af.where} order by a.created_at`, af.params)).rows;
    } else if (dataset === 'disasters') {
      const df = filterSql(f, 'd.started_at');
      rows = (await ctx.db.query<any>(
        `select d.code, d.title, d.disaster_type, d.severity, d.status, d.region, d.lat, d.lng, d.affected_people, d.people_rescued, d.started_at, d.source
           from disasters d where ${df.where} order by d.started_at`, df.params)).rows;
    } else {
      const report = await buildReport(f);
      rows = dataset === 'distribution' ? report.distributionByLocation : report.damageByDisaster;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dataset}-report-${stamp}.csv"`);
    res.send('﻿' + toCsv(rows));
  }));

  return r;
}
