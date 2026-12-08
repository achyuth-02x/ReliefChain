import { Router } from 'express';
import type { AppContext } from '../context.js';
import { STAFF_ROLES } from '../auth/auth.js';
import { asyncHandler } from '../utils/errors.js';

/** One call returns every GIS layer the user's role is allowed to see. */
export function mapRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/layers', asyncHandler(async (req, res) => {
    const isStaff = STAFF_ROLES.includes(req.user!.role);
    const db = ctx.db;
    const visibleDisasters = isStaff ? `status not in ('rejected','closed')` : `status in ('verified','active','contained')`;
    const [disasters, locations, facilities, warehouses, vehicles, deliveries, risk] = await Promise.all([
      db.query(`select id, code, title, disaster_type, severity, status, region, lat, lng, affected_people, people_rescued, started_at, source, is_demo
                  from disasters where ${visibleDisasters}`),
      db.query(`select l.* , d.title as disaster_title, d.disaster_type from disaster_locations l join disasters d on d.id = l.disaster_id
                 where d.${visibleDisasters.replace(/status/g, 'status')}`),
      db.query(`select id, name, facility_type, lat, lng, capacity, occupancy, status, contact_phone, is_demo from facilities where status <> 'closed'`),
      isStaff
        ? db.query(`select w.id, w.code, w.name, w.lat, w.lng, w.address, w.is_demo,
                      coalesce((select sum(quantity) from resources r where r.warehouse_id = w.id),0)::int as stock_units,
                      (select count(*)::int from resources r where r.warehouse_id = w.id and r.quantity <= r.low_stock_threshold) as low_stock_items
                    from warehouses w`)
        : Promise.resolve({ rows: [] }),
      isStaff
        ? db.query(`select v.id, v.registration, v.vehicle_type, v.status, v.last_lat, v.last_lng, v.last_seen_at, v.last_source, v.is_demo,
                      t.name as team_name,
                      (select a.id from resource_allocations a where a.vehicle_id = v.id and a.status in ('dispatched','in_transit') limit 1) as active_allocation_id
                    from vehicles v left join relief_teams t on t.id = v.relief_team_id`)
        : Promise.resolve({ rows: [] }),
      isStaff
        ? db.query(`select a.id, a.code, a.status, a.destination_name, a.dest_lat, a.dest_lng, a.quantity, r.name as resource_name, r.unit
                      from resource_allocations a join resources r on r.id = a.resource_id
                     where a.status not in ('cancelled') order by a.created_at desc limit 200`)
        : Promise.resolve({ rows: [] }),
      db.query(`select id, label, lat, lng, risk_level, risk_score, risk_reasons, fetched_at, payload->'current' as current
                  from weather_forecasts order by fetched_at desc`),
    ]);
    res.json({
      disasters: disasters.rows,
      locations: locations.rows,
      facilities: facilities.rows,
      warehouses: warehouses.rows,
      vehicles: vehicles.rows,
      deliveries: deliveries.rows,
      weather: risk.rows,
      generatedAt: new Date().toISOString(),
    });
  }));

  return r;
}
