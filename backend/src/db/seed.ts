import type { AppContext } from '../context.js';
import { AuthService, type AuthUser } from '../auth/auth.js';
import { createDisaster } from '../services/disasters.js';
import { createResource } from '../services/inventory.js';
import { createVictim, overridePriority } from '../services/victims.js';
import {
  approveAllocation, confirmByRecipientCode, createAllocation, dispatchAllocation, recordVehicleLocation, updateDeliveryStatus,
} from '../services/logistics.js';

/**
 * DEMONSTRATION DATA. Every seeded row is flagged is_demo / source = 'demo' and the UI
 * shows a "Demo" badge. Locations are real Indian places but the incidents, people,
 * stock and journeys are fictional scenarios for the project demonstration.
 * The seed goes through the same service functions as the API, so the blockchain
 * hash chain, notifications and delivery events are produced exactly as in real use.
 */

export const DEMO_PASSWORD = 'Demo@1234';

export const DEMO_ACCOUNTS = [
  { email: 'admin@relief.demo', full_name: 'Asha Menon', role: 'admin' },
  { email: 'authority@relief.demo', full_name: 'Rajesh Kumar (SDMA)', role: 'authority' },
  { email: 'relief@relief.demo', full_name: 'Priya Natarajan', role: 'relief_team', team: 'LOG-B' },
  { email: 'relief.odisha@relief.demo', full_name: 'Bikram Das', role: 'relief_team', team: 'LOG-C' },
  { email: 'medical@relief.demo', full_name: 'Dr. Farah Siddiqui', role: 'medical_team', team: 'MED-D' },
  { email: 'public@relief.demo', full_name: 'Karthik Reddy', role: 'public' },
] as const;

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

export async function seedDemoData(ctx: AppContext, opts: { log?: (m: string) => void } = {}) {
  const log = opts.log ?? ((m: string) => console.log(`[seed] ${m}`));
  const db = ctx.db;
  const one = async <T = any>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

  // ---------------- teams & warehouses
  const teams: Record<string, string> = {};
  for (const t of [
    { code: 'RES-A', name: 'Rescue Team Alpha', type: 'rescue', lead: 'Inspector Vikram Singh', phone: '+91 98400 11111', members: 24 },
    { code: 'LOG-B', name: 'Logistics Team Bravo (Chennai)', type: 'logistics', lead: 'Priya Natarajan', phone: '+91 98400 22222', members: 12 },
    { code: 'LOG-C', name: 'Logistics Team Charlie (Odisha)', type: 'logistics', lead: 'Bikram Das', phone: '+91 94370 33333', members: 10 },
    { code: 'MED-D', name: 'Medical Team Delta', type: 'medical', lead: 'Dr. Farah Siddiqui', phone: '+91 98450 44444', members: 8 },
  ]) {
    teams[t.code] = (await one(`insert into relief_teams (code, name, team_type, lead_name, contact_phone, member_count, is_demo) values ($1,$2,$3,$4,$5,$6,true) returning id`, [t.code, t.name, t.type, t.lead, t.phone, t.members])).id;
  }
  const wh: Record<string, string> = {};
  for (const w of [
    { code: 'WH-CHN-C', name: 'Chennai Central Relief Warehouse', address: 'Park Town, Chennai', lat: 13.0878, lng: 80.2785 },
    { code: 'WH-CHN-G', name: 'Guindy Relief Depot', address: 'Guindy Industrial Estate, Chennai', lat: 13.0067, lng: 80.2206 },
    { code: 'WH-BBS', name: 'Bhubaneswar State Relief Depot', address: 'Unit 8, Bhubaneswar', lat: 20.2961, lng: 85.8245 },
    { code: 'WH-KZD', name: 'Kozhikode Regional Warehouse', address: 'Kallai Road, Kozhikode', lat: 11.2588, lng: 75.7804 },
    { code: 'WH-HLD', name: 'Haldwani Forest Fire Depot', address: 'Nainital Road, Haldwani', lat: 29.2183, lng: 79.513 },
  ]) {
    wh[w.code] = (await one(`insert into warehouses (code, name, address, lat, lng, capacity_units, manager_name, is_demo) values ($1,$2,$3,$4,$5,50000,'Warehouse Manager',true) returning id`, [w.code, w.name, w.address, w.lat, w.lng])).id;
  }

  // ---------------- users
  const hash = await AuthService.hashPassword(DEMO_PASSWORD);
  const users: Record<string, AuthUser> = {};
  for (const u of DEMO_ACCOUNTS) {
    users[u.role === 'relief_team' && u.email.includes('odisha') ? 'relief_odisha' : u.role] = await one<AuthUser>(
      `insert into users (email, full_name, role, relief_team_id, password_hash, is_demo) values ($1,$2,$3,$4,$5,true)
       returning id, email, full_name, role, relief_team_id, phone, is_active`,
      [u.email, u.full_name, u.role, 'team' in u ? teams[u.team] : null, hash],
    );
  }
  const { admin, authority, relief_team: relief, relief_odisha: reliefOdisha, medical_team: medical, public: pub } = users;
  log(`created ${DEMO_ACCOUNTS.length} demo accounts (password ${DEMO_PASSWORD})`);

  // ---------------- disasters & locations
  const D: Record<string, any> = {};
  const disasters = [
    { key: 'chennai', title: 'Chennai Urban Flooding', disaster_type: 'flood', severity: 'critical', region: 'Tamil Nadu – Chennai', lat: 12.9791, lng: 80.2212, affected_people: 48200, people_rescued: 3150, startedHoursAgo: 60, description: 'Prolonged heavy rainfall has flooded low-lying southern suburbs. Velachery, Pallikaranai and Mudichur are worst affected.' },
    { key: 'puri', title: 'Cyclone Landfall – Puri Coast', disaster_type: 'cyclone', severity: 'high', region: 'Odisha – Puri', lat: 19.8135, lng: 85.8312, affected_people: 26400, people_rescued: 1880, startedHoursAgo: 40, description: 'Severe cyclonic storm made landfall near Puri. Power lines down, coastal villages evacuated to cyclone shelters.' },
    { key: 'wayanad', title: 'Wayanad Landslide', disaster_type: 'landslide', severity: 'critical', region: 'Kerala – Wayanad', lat: 11.488, lng: 76.144, affected_people: 6100, people_rescued: 940, startedHoursAgo: 120, status: 'contained', description: 'Multiple landslides after intense rainfall in the Meppadi area. Search and rescue ongoing; access roads partially cleared.' },
    { key: 'nainital', title: 'Nainital Forest Fire', disaster_type: 'fire', severity: 'moderate', region: 'Uttarakhand – Nainital', lat: 29.3803, lng: 79.4636, affected_people: 1200, people_rescued: 85, startedHoursAgo: 30, description: 'Forest fire spreading along ridges near Nainital. Smoke affecting nearby villages.' },
  ] as const;
  for (const d of disasters) {
    const row = await createDisaster(ctx, { ...d, status: 'status' in d ? d.status : 'active', started_at: hoursAgo(d.startedHoursAgo) }, authority, 'demo');
    await db.query(`update disasters set created_at = $2, updated_at = $2 where id = $1`, [row.id, hoursAgo(d.startedHoursAgo - 1)]);
    D[d.key] = row;
  }
  const locs = [
    ['chennai', 'Velachery', 'zone', 'flood_zone', 12.9791, 80.2212, 2500, 18000, 'critical'],
    ['chennai', 'Pallikaranai Marsh', 'zone', 'flood_zone', 12.9396, 80.2142, 3000, 9500, 'high'],
    ['chennai', 'Mudichur', 'village', 'flood_zone', 12.9132, 80.0717, 1800, 7200, 'critical'],
    ['chennai', 'Tambaram', 'town', 'flood_zone', 12.9249, 80.1, 2200, 13500, 'high'],
    ['puri', 'Puri Town', 'town', 'cyclone_zone', 19.8135, 85.8312, 9000, 15800, 'high'],
    ['puri', 'Konark', 'town', 'cyclone_zone', 19.8876, 86.0945, 5000, 5200, 'moderate'],
    ['puri', 'Satapada', 'village', 'cyclone_zone', 19.668, 85.443, 4000, 5400, 'high'],
    ['wayanad', 'Mundakkai', 'village', 'landslide_zone', 11.488, 76.144, 1500, 3200, 'critical'],
    ['wayanad', 'Chooralmala', 'village', 'landslide_zone', 11.4716, 76.1295, 1200, 2900, 'high'],
    ['nainital', 'Bhowali Ridge', 'zone', 'fire_zone', 29.3836, 79.5153, 3500, 1200, 'moderate'],
  ] as const;
  for (const [key, name, type, zone, lat, lng, radius, pop, sev] of locs) {
    await db.query(
      `insert into disaster_locations (disaster_id, name, location_type, zone_type, lat, lng, radius_m, affected_population, damage_severity) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [D[key].id, name, type, zone, lat, lng, radius, pop, sev],
    );
  }
  // An unverified public report (shows the verification workflow).
  const report = await createDisaster(ctx, { title: 'Waterlogging reported near Yelahanka underpass', disaster_type: 'flood', severity: 'low', region: 'Karnataka – Bengaluru', lat: 13.1007, lng: 77.5963, affected_people: 150, description: 'Knee-deep water on the service road after evening rain.' }, pub, 'public_report');
  await db.query(`update disasters set is_demo = true where id = $1`, [report.id]);

  // ---------------- facilities
  const F: Record<string, string> = {};
  for (const f of [
    ['chn_hosp', 'Government General Hospital, Chennai', 'hospital', 13.081, 80.277, 2500, 1900, 'chennai'],
    ['tbm_hosp', 'Tambaram Government Hospital', 'hospital', 12.9229, 80.1275, 400, 310, 'chennai'],
    ['vel_camp', 'Velachery Corporation School Relief Camp', 'relief_camp', 12.9815, 80.218, 800, 640, 'chennai'],
    ['mud_camp', 'Mudichur Community Hall Relief Camp', 'relief_camp', 12.9155, 80.0745, 500, 470, 'chennai'],
    ['chn_dc', 'Adyar Distribution Centre', 'distribution_centre', 13.0012, 80.2565, null, 0, 'chennai'],
    ['puri_hosp', 'District Headquarters Hospital, Puri', 'hospital', 19.806, 85.827, 600, 420, 'puri'],
    ['sata_shelter', 'Satapada Multipurpose Cyclone Shelter', 'shelter', 19.6702, 85.4468, 1500, 1320, 'puri'],
    ['konark_shelter', 'Konark Cyclone Shelter', 'shelter', 19.8902, 86.0921, 1000, 760, 'puri'],
    ['kpt_hosp', 'General Hospital, Kalpetta', 'hospital', 11.6085, 76.083, 350, 280, 'wayanad'],
    ['mep_camp', 'Meppadi Relief Camp', 'relief_camp', 11.5551, 76.1335, 900, 870, 'wayanad'],
    ['bhowali_camp', 'Bhowali Relief Camp', 'relief_camp', 29.3889, 79.5101, 300, 95, 'nainital'],
  ] as const) {
    const [key, name, type, lat, lng, cap, occ, dkey] = f;
    F[key] = (await one(`insert into facilities (name, facility_type, lat, lng, capacity, occupancy, disaster_id, is_demo) values ($1,$2,$3,$4,$5,$6,$7,true) returning id`, [name, type, lat, lng, cap, occ, D[dkey].id])).id;
  }

  // ---------------- vehicles
  const V: Record<string, string> = {};
  for (const v of [
    ['TN-01-AB-1234', 'truck', 8000, 'LOG-B', 'WH-CHN-C'],
    ['TN-09-CD-5678', 'van', 2000, 'LOG-B', 'WH-CHN-G'],
    ['TN-22-BT-0042', 'boat', 600, 'RES-A', 'WH-CHN-G'],
    ['TN-07-AM-0108', 'ambulance', 800, 'MED-D', 'WH-CHN-C'],
    ['OD-02-EF-4321', 'truck', 9000, 'LOG-C', 'WH-BBS'],
    ['OD-33-GH-2468', 'van', 2500, 'LOG-C', 'WH-BBS'],
    ['KL-11-JK-8765', 'truck', 7000, 'RES-A', 'WH-KZD'],
    ['UK-04-LM-1357', 'truck', 6000, 'RES-A', 'WH-HLD'],
  ] as const) {
    const [reg, type, cap, team, home] = v;
    const w = await one(`select lat, lng from warehouses where id = $1`, [wh[home]]);
    V[reg] = (await one(
      `insert into vehicles (registration, vehicle_type, capacity_kg, relief_team_id, home_warehouse_id, last_lat, last_lng, last_seen_at, last_source, is_demo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'demo',true) returning id`,
      [reg, type, cap, teams[team], wh[home], w.lat, w.lng, hoursAgo(3)],
    )).id;
  }

  // ---------------- resources (creates "resource_created" ledger records)
  const R: Record<string, any> = {};
  for (const r of [
    ['food_chn', 'Dry ration food packets (5 kg)', 'food', 'packets', 4200, 800, 'WH-CHN-C'],
    ['water_chn', 'Packaged drinking water (20 L cans)', 'water', 'cans', 3100, 600, 'WH-CHN-G'],
    ['med_chn', 'ORS & essential medicine kits', 'medicine', 'kits', 950, 200, 'WH-CHN-C'],
    ['firstaid_chn', 'First aid trauma kits', 'medical_equipment', 'kits', 160, 150, 'WH-CHN-C'],
    ['cloth_chn', 'Blankets and clothing sets', 'clothing', 'sets', 2400, 400, 'WH-CHN-G'],
    ['boat_chn', 'Inflatable rescue boats', 'rescue_equipment', 'boats', 14, 4, 'WH-CHN-G'],
    ['tarp_chn', 'Tarpaulin shelter kits', 'shelter', 'kits', 600, 100, 'WH-CHN-C'],
    ['food_bbs', 'Cooked meal packets', 'food', 'packets', 5200, 1000, 'WH-BBS'],
    ['water_bbs', 'Water purification tablets (strip of 10)', 'water', 'strips', 9000, 1500, 'WH-BBS'],
    ['tarp_bbs', 'Tarpaulin shelter kits', 'shelter', 'kits', 380, 120, 'WH-BBS'],
    ['med_bbs', 'Medicine kits (fever, wound care)', 'medicine', 'kits', 220, 150, 'WH-BBS'],
    ['rescue_kzd', 'Search and rescue tool sets', 'rescue_equipment', 'sets', 42, 10, 'WH-KZD'],
    ['food_kzd', 'Dry ration food packets (5 kg)', 'food', 'packets', 1600, 300, 'WH-KZD'],
    ['tent_kzd', 'Family tents', 'shelter', 'tents', 210, 50, 'WH-KZD'],
    ['mask_hld', 'N95 masks', 'medical_equipment', 'boxes', 320, 60, 'WH-HLD'],
  ] as const) {
    const [key, name, cat, unit, qty, low, w] = r;
    R[key] = await createResource(ctx, { name, category: cat, unit, quantity: qty, low_stock_threshold: low, warehouse_id: wh[w] }, admin, true);
  }
  log(`created ${Object.keys(R).length} resource stock lines`);

  // ---------------- victims (priority computed by the rule engine)
  const victims: { v: Parameters<typeof createVictim>[1]; by: AuthUser; hoursAgo: number; status?: string }[] = [
    { by: relief, hoursAgo: 50, v: { full_name: 'Lakshmi Raman', location_name: 'Velachery, 4th Main Road', lat: 12.9802, lng: 80.2201, disaster_id: D.chennai.id, family_members: 4, medical_emergency: 'critical', medical_notes: 'Elderly man with chest pain, needs evacuation.', food_need: 'high', water_need: 'high', shelter_need: 'urgent', vulnerabilities: ['elderly'], trapped_or_unsafe: false } },
    { by: relief, hoursAgo: 49, v: { is_anonymous: true, location_name: 'Mudichur, Varadharajapuram', lat: 12.9125, lng: 80.0699, disaster_id: D.chennai.id, family_members: 6, medical_emergency: 'none', food_need: 'high', water_need: 'high', shelter_need: 'urgent', vulnerabilities: ['child_under_5', 'pregnant'], trapped_or_unsafe: true } },
    { by: authority, hoursAgo: 46, v: { full_name: 'Suresh Babu', location_name: 'Pallikaranai, Narayanapuram', lat: 12.9372, lng: 80.2125, disaster_id: D.chennai.id, family_members: 3, medical_emergency: 'serious', medical_notes: 'Leg fracture, immobile.', food_need: 'low', water_need: 'high', shelter_need: 'temporary', vulnerabilities: ['disability'], trapped_or_unsafe: false } },
    { by: relief, hoursAgo: 40, v: { full_name: 'Meena Kumari', location_name: 'Tambaram West', lat: 12.9235, lng: 80.0981, disaster_id: D.chennai.id, family_members: 5, medical_emergency: 'minor', food_need: 'high', water_need: 'low', shelter_need: 'temporary', vulnerabilities: ['child_under_5'], trapped_or_unsafe: false } },
    { by: relief, hoursAgo: 30, v: { full_name: 'Arjun Prakash', location_name: 'Velachery Bypass Road', lat: 12.9766, lng: 80.2235, disaster_id: D.chennai.id, family_members: 2, medical_emergency: 'none', food_need: 'low', water_need: 'low', shelter_need: 'none', vulnerabilities: [], trapped_or_unsafe: false } },
    { by: medical, hoursAgo: 28, v: { full_name: 'Fatima Begum', location_name: 'Velachery Relief Camp', lat: 12.9815, lng: 80.218, disaster_id: D.chennai.id, family_members: 1, medical_emergency: 'serious', medical_notes: 'Diabetic, insulin supply exhausted.', food_need: 'low', water_need: 'none', shelter_need: 'none', vulnerabilities: ['chronic_illness', 'elderly'], trapped_or_unsafe: false } },
    { by: reliefOdisha, hoursAgo: 36, v: { full_name: 'Sanjay Behera', location_name: 'Satapada fishing hamlet', lat: 19.6695, lng: 85.4412, disaster_id: D.puri.id, family_members: 7, medical_emergency: 'none', food_need: 'high', water_need: 'high', shelter_need: 'urgent', vulnerabilities: ['elderly', 'child_under_5'], trapped_or_unsafe: false } },
    { by: reliefOdisha, hoursAgo: 34, v: { full_name: 'Pramila Sahoo', location_name: 'Puri, Penthakata', lat: 19.7962, lng: 85.8329, disaster_id: D.puri.id, family_members: 4, medical_emergency: 'critical', medical_notes: 'Head injury from falling debris.', food_need: 'low', water_need: 'low', shelter_need: 'urgent', vulnerabilities: [], trapped_or_unsafe: false } },
    { by: authority, hoursAgo: 30, v: { is_anonymous: true, location_name: 'Konark, Gop Road', lat: 19.8855, lng: 86.0901, disaster_id: D.puri.id, family_members: 3, medical_emergency: 'none', food_need: 'low', water_need: 'low', shelter_need: 'temporary', vulnerabilities: [], trapped_or_unsafe: false } },
    { by: medical, hoursAgo: 26, v: { full_name: 'Gita Mohanty', location_name: 'Konark Cyclone Shelter', lat: 19.8902, lng: 86.0921, disaster_id: D.puri.id, family_members: 2, medical_emergency: 'minor', medical_notes: 'Fever and dehydration.', food_need: 'none', water_need: 'low', shelter_need: 'none', vulnerabilities: ['pregnant'], trapped_or_unsafe: false } },
    { by: authority, hoursAgo: 100, v: { full_name: 'Joseph Mathew', location_name: 'Mundakkai', lat: 11.4892, lng: 76.1428, disaster_id: D.wayanad.id, family_members: 5, medical_emergency: 'serious', medical_notes: 'Crush injuries, stabilised at field post.', food_need: 'high', water_need: 'high', shelter_need: 'urgent', vulnerabilities: ['elderly'], trapped_or_unsafe: false }, status: 'in_progress' },
    { by: authority, hoursAgo: 96, v: { full_name: 'Anitha Varghese', location_name: 'Chooralmala', lat: 11.4716, lng: 76.1295, disaster_id: D.wayanad.id, family_members: 4, medical_emergency: 'none', food_need: 'high', water_need: 'low', shelter_need: 'urgent', vulnerabilities: ['child_under_5'], trapped_or_unsafe: false }, status: 'assisted' },
    { by: relief, hoursAgo: 20, v: { full_name: 'Ramesh Chand', location_name: 'Bhowali', lat: 29.3862, lng: 79.5134, disaster_id: D.nainital.id, family_members: 3, medical_emergency: 'minor', medical_notes: 'Smoke inhalation, mild.', food_need: 'none', water_need: 'none', shelter_need: 'temporary', vulnerabilities: ['elderly'], trapped_or_unsafe: false } },
    { by: relief, hoursAgo: 8, v: { full_name: 'Deepa Srinivasan', location_name: 'Mudichur Main Road', lat: 12.9141, lng: 80.0731, disaster_id: D.chennai.id, family_members: 8, medical_emergency: 'none', food_need: 'high', water_need: 'high', shelter_need: 'temporary', vulnerabilities: ['single_parent', 'child_under_5'], trapped_or_unsafe: false } },
  ];
  const created: any[] = [];
  for (const item of victims) {
    const { victim } = await createVictim(ctx, { is_anonymous: false, ...item.v } as any, item.by, 'demo');
    await db.query(`update victims set created_at = $2, updated_at = $2, assistance_status = coalesce($3, assistance_status) where id = $1`, [victim.id, hoursAgo(item.hoursAgo), item.status ?? null]);
    await db.query(`update victim_priority_history set created_at = $2 where victim_id = $1`, [victim.id, hoursAgo(item.hoursAgo)]);
    created.push(victim);
  }
  // A human override with a recorded reason (decision support, not automation).
  const meena = created[3];
  await overridePriority(ctx, meena.id, 'P1', 'Field visit: infant showing signs of severe dehydration; escalated to P1 after medical triage.', authority);
  // A public assistance request with a secure tracking reference.
  const { victim: publicReq } = await createVictim(ctx, { full_name: 'Karthik Reddy', is_anonymous: false, location_name: 'Medavakkam, near lake bund', lat: 12.9171, lng: 80.1923, disaster_id: D.chennai.id, family_members: 4, medical_emergency: 'none', food_need: 'low', water_need: 'high', shelter_need: 'none', vulnerabilities: ['elderly'], trapped_or_unsafe: false } as any, pub, 'public_request');
  await db.query(`update victims set is_demo = true where id = $1`, [publicReq.id]);
  log(`registered ${created.length + 1} affected households (public reference ${publicReq.public_reference})`);

  // ---------------- allocations through the full lifecycle
  // A1: Chennai food → Velachery camp: delivered and confirmed by the recipient code.
  const a1 = await createAllocation(ctx, { resource_id: R.food_chn.id, quantity: 500, destination_name: 'Velachery Corporation School Relief Camp', dest_lat: 12.9815, dest_lng: 80.218, disaster_id: D.chennai.id, destination_facility_id: F.vel_camp, vehicle_id: V['TN-01-AB-1234'], relief_team_id: teams['LOG-B'], notes: 'Priority: families at camp since day 1.' }, admin);
  await approveAllocation(ctx, a1.id, authority);
  const d1 = await dispatchAllocation(ctx, a1.id, relief);
  for (const [i, p] of ([[13.0702, 80.2643], [13.0405, 80.2451], [13.0102, 80.2290], [12.9905, 80.2214]] as const).entries()) {
    await recordVehicleLocation(ctx, V['TN-01-AB-1234'], null, { lat: p[0], lng: p[1], speed_kmh: 24, accuracy_m: 12, source: 'demo', recorded_at: hoursAgo(20 - i * 0.25) });
  }
  await updateDeliveryStatus(ctx, a1.id, relief, { status: 'arrived', lat: 12.9813, lng: 80.2182, detection: 'manual' });
  await updateDeliveryStatus(ctx, a1.id, relief, { status: 'distributed', distributed_quantity: 500 });
  await confirmByRecipientCode(ctx, { allocation_code: a1.code, code: d1.recipientCode, quantity_received: 495, recipient_label: 'Camp coordinator', notes: '5 packets damaged by water during unloading.' });
  await setTimes(a1.id, { created_at: 30, approved_at: 29, dispatched_at: 21, arrived_at: 18.8, distributed_at: 17, confirmed_at: 16.5 });

  // A2: Chennai water → Mudichur camp: in transit with DEMO GPS points.
  const a2 = await createAllocation(ctx, { resource_id: R.water_chn.id, quantity: 1200, destination_name: 'Mudichur Community Hall Relief Camp', dest_lat: 12.9155, dest_lng: 80.0745, disaster_id: D.chennai.id, destination_facility_id: F.mud_camp, vehicle_id: V['TN-09-CD-5678'], relief_team_id: teams['LOG-B'] }, authority);
  await approveAllocation(ctx, a2.id, authority);
  await dispatchAllocation(ctx, a2.id, relief, { expected_delivery_at: new Date(Date.now() + 45 * 60_000).toISOString() });
  const track = [[13.0012, 80.2101], [12.9934, 80.1952], [12.9851, 80.1802], [12.9725, 80.1655], [12.9601, 80.1489], [12.9493, 80.1355], [12.9388, 80.1218]];
  for (const [i, p] of track.entries()) {
    await recordVehicleLocation(ctx, V['TN-09-CD-5678'], null, { lat: p[0], lng: p[1], speed_kmh: 26 + (i % 3), accuracy_m: 9, source: 'demo', recorded_at: new Date(Date.now() - (track.length - i) * 4 * 60_000).toISOString() });
  }
  await setTimes(a2.id, { created_at: 3, approved_at: 2.5, dispatched_at: 0.6 });

  // A3: Odisha tarpaulins → Satapada shelter: approved, ready to dispatch.
  const a3 = await createAllocation(ctx, { resource_id: R.tarp_bbs.id, quantity: 150, destination_name: 'Satapada Multipurpose Cyclone Shelter', dest_lat: 19.6702, dest_lng: 85.4468, disaster_id: D.puri.id, destination_facility_id: F.sata_shelter, vehicle_id: V['OD-02-EF-4321'], relief_team_id: teams['LOG-C'] }, admin);
  await approveAllocation(ctx, a3.id, authority);
  await setTimes(a3.id, { created_at: 5, approved_at: 4 });

  // A4: Odisha medicine → Puri hospital: awaiting approval (pushes stock below threshold).
  const a4 = await createAllocation(ctx, { resource_id: R.med_bbs.id, quantity: 90, destination_name: 'District Headquarters Hospital, Puri', dest_lat: 19.806, dest_lng: 85.827, disaster_id: D.puri.id, destination_facility_id: F.puri_hosp, vehicle_id: V['OD-33-GH-2468'], relief_team_id: teams['LOG-C'] }, admin);
  await setTimes(a4.id, { created_at: 1 });

  // A5: Kerala rescue tools → Meppadi camp: arrived, pending verification.
  const a5 = await createAllocation(ctx, { resource_id: R.rescue_kzd.id, quantity: 12, destination_name: 'Meppadi Relief Camp', dest_lat: 11.5551, dest_lng: 76.1335, disaster_id: D.wayanad.id, destination_facility_id: F.mep_camp, vehicle_id: V['KL-11-JK-8765'], relief_team_id: teams['RES-A'] }, admin);
  await approveAllocation(ctx, a5.id, authority);
  await dispatchAllocation(ctx, a5.id, admin);
  await updateDeliveryStatus(ctx, a5.id, admin, { status: 'arrived', lat: 11.5549, lng: 76.1338, detection: 'manual' });
  await setTimes(a5.id, { created_at: 14, approved_at: 13, dispatched_at: 11, arrived_at: 7 });

  // A6: Kerala tents → Meppadi camp: distributed, awaiting recipient confirmation.
  const a6 = await createAllocation(ctx, { resource_id: R.tent_kzd.id, quantity: 40, destination_name: 'Meppadi Relief Camp', dest_lat: 11.5551, dest_lng: 76.1335, disaster_id: D.wayanad.id, destination_facility_id: F.mep_camp, vehicle_id: V['UK-04-LM-1357'], relief_team_id: teams['RES-A'] }, admin);
  await approveAllocation(ctx, a6.id, authority);
  await db.query(`update vehicles set relief_team_id = $2 where id = $1`, [V['UK-04-LM-1357'], teams['RES-A']]);
  await dispatchAllocation(ctx, a6.id, admin);
  await updateDeliveryStatus(ctx, a6.id, admin, { status: 'arrived', detection: 'manual' });
  await updateDeliveryStatus(ctx, a6.id, admin, { status: 'distributed', distributed_quantity: 38 });
  await setTimes(a6.id, { created_at: 26, approved_at: 25, dispatched_at: 22, arrived_at: 15, distributed_at: 12 });

  await db.query(`update resource_allocations set is_demo = true`);
  await db.query(`update notifications set created_at = created_at - interval '5 minutes' where type = 'disaster_alert'`);
  log('created 6 relief allocations covering every delivery stage');

  async function setTimes(id: string, t: Record<string, number>) {
    const entries = Object.entries(t);
    await db.query(
      `update resource_allocations set ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1`,
      [id, ...entries.map(([, h]) => hoursAgo(h))],
    );
    // Keep the delivery timeline consistent with the adjusted times.
    const map: Record<string, string> = { allocated: 'created_at', approved: 'approved_at', dispatched: 'dispatched_at', arrived: 'arrived_at', distributed: 'distributed_at', confirmed: 'confirmed_at' };
    for (const [evt, col] of Object.entries(map)) {
      if (t[col] !== undefined) await db.query(`update delivery_events set created_at = $3 where allocation_id = $1 and event_type = $2`, [id, evt, hoursAgo(t[col])]);
    }
    if (t.dispatched_at !== undefined) await db.query(`update delivery_events set created_at = $2 where allocation_id = $1 and event_type = 'in_transit'`, [id, hoursAgo(t.dispatched_at - 0.1)]);
    if (t.confirmed_at !== undefined) await db.query(`update delivery_confirmations set confirmed_at = $2, created_at = $2 where allocation_id = $1`, [id, hoursAgo(t.confirmed_at)]);
  }

  log('done. All records are flagged as demonstration data.');
  return { users, disasters: D, resources: R, allocations: { a1, a2, a3, a4, a5, a6 }, publicReference: publicReq.public_reference };
}
