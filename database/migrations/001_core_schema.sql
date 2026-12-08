-- =====================================================================
-- 001_core_schema.sql
-- Core schema for the AI + GIS + Blockchain Disaster Relief Platform.
-- Runs unchanged on Supabase, plain PostgreSQL 14+ and PGlite (the
-- embedded zero-install Postgres used when DATABASE_URL is empty).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Compatibility shims. On Supabase these already exist and are skipped.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

create schema if not exists auth;

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'auth' and p.proname = 'uid'
  ) then
    -- Same behaviour as Supabase's auth.uid(): reads the JWT subject claim.
    execute $fn$
      create function auth.uid() returns uuid language sql stable as $body$
        select coalesce(
          nullif(current_setting('request.jwt.claim.sub', true), ''),
          nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub'
        )::uuid
      $body$
    $fn$;
  end if;
end $$;

-- Shared trigger to maintain updated_at columns.
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Organisation: relief teams, warehouses, users
-- ---------------------------------------------------------------------
create table if not exists relief_teams (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  team_type     text not null check (team_type in ('rescue','medical','logistics','distribution')),
  lead_name     text,
  contact_phone text,
  member_count  integer not null default 0 check (member_count >= 0),
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists warehouses (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  address     text,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  capacity_units integer check (capacity_units is null or capacity_units >= 0),
  manager_name text,
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists users (
  id             uuid primary key default gen_random_uuid(), -- equals auth.users.id in Supabase mode
  email          text not null,
  full_name      text not null,
  role           text not null default 'public'
                 check (role in ('admin','authority','relief_team','medical_team','public')),
  phone          text,
  password_hash  text,            -- only used in local-auth mode; null for Supabase users
  relief_team_id uuid references relief_teams(id) on delete set null,
  is_active      boolean not null default true,
  last_login_at  timestamptz,
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists users_email_lower_idx on users (lower(email));
create index if not exists users_role_idx on users (role);

-- ---------------------------------------------------------------------
-- Disasters and GIS
-- ---------------------------------------------------------------------
create table if not exists disasters (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  title           text not null,
  disaster_type   text not null check (disaster_type in
                    ('flood','cyclone','earthquake','fire','landslide','drought','tsunami','heatwave','other')),
  severity        text not null check (severity in ('low','moderate','high','critical')),
  status          text not null default 'reported'
                  check (status in ('reported','verified','active','contained','closed','rejected')),
  description     text,
  region          text,             -- state / district, used for report filtering
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  affected_people integer not null default 0 check (affected_people >= 0),
  people_rescued  integer not null default 0 check (people_rescued >= 0),
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  source          text not null default 'official' check (source in ('official','public_report','demo')),
  reported_by     uuid references users(id) on delete set null,
  verified_by     uuid references users(id) on delete set null,
  is_demo         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists disasters_status_idx on disasters (status);
create index if not exists disasters_type_idx on disasters (disaster_type);
create index if not exists disasters_started_idx on disasters (started_at desc);

create table if not exists disaster_locations (
  id                  uuid primary key default gen_random_uuid(),
  disaster_id         uuid not null references disasters(id) on delete cascade,
  name                text not null,
  location_type       text not null check (location_type in ('village','town','city','zone')),
  zone_type           text check (zone_type in
                        ('flood_zone','fire_zone','cyclone_zone','earthquake_zone','landslide_zone','other')),
  lat                 double precision not null check (lat between -90 and 90),
  lng                 double precision not null check (lng between -180 and 180),
  radius_m            integer check (radius_m is null or radius_m > 0),
  boundary_geojson    jsonb,        -- optional GeoJSON Polygon for the zone
  affected_population integer not null default 0 check (affected_population >= 0),
  damage_severity     text not null default 'moderate'
                      check (damage_severity in ('none','low','moderate','high','critical')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists disaster_locations_disaster_idx on disaster_locations (disaster_id);

-- Hospitals, relief camps, shelters and distribution centres shown on the map.
create table if not exists facilities (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  facility_type text not null check (facility_type in ('hospital','relief_camp','shelter','distribution_centre')),
  lat          double precision not null check (lat between -90 and 90),
  lng          double precision not null check (lng between -180 and 180),
  capacity     integer check (capacity is null or capacity >= 0),
  occupancy    integer not null default 0 check (occupancy >= 0),
  contact_phone text,
  disaster_id  uuid references disasters(id) on delete set null,
  status       text not null default 'open' check (status in ('open','full','closed')),
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists facilities_type_idx on facilities (facility_type);

create table if not exists weather_forecasts (
  id            uuid primary key default gen_random_uuid(),
  location_key  text not null unique,       -- e.g. "13.083,80.270"
  label         text,
  disaster_id   uuid references disasters(id) on delete set null,
  lat           double precision not null,
  lng           double precision not null,
  source        text not null default 'open-meteo',
  fetched_at    timestamptz not null,       -- when the forecast was fetched from the provider
  payload       jsonb not null,             -- normalised current / hourly / daily data
  risk_level    text check (risk_level in ('low','moderate','high','critical')),
  risk_score    integer,
  risk_reasons  jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists weather_forecasts_disaster_idx on weather_forecasts (disaster_id);

-- ---------------------------------------------------------------------
-- AI damage assessments
-- ---------------------------------------------------------------------
create table if not exists damage_assessments (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique,
  disaster_id        uuid references disasters(id) on delete set null,
  image_type         text not null check (image_type in ('satellite','drone','ground')),
  image_path         text not null,          -- stored off-chain on the backend / storage bucket
  image_sha256       text not null,
  overlay_path       text,
  analysis_mode      text not null check (analysis_mode in ('model','heuristic')),
  model_name         text not null,
  predicted_severity text not null check (predicted_severity in ('none','minor','moderate','severe','destroyed','unknown')),
  confidence         double precision check (confidence is null or (confidence >= 0 and confidence <= 1)),
  damaged_area_pct   double precision check (damaged_area_pct is null or (damaged_area_pct between 0 and 100)),
  flood_area_pct     double precision check (flood_area_pct is null or (flood_area_pct between 0 and 100)),
  fire_area_pct      double precision check (fire_area_pct is null or (fire_area_pct between 0 and 100)),
  labels             jsonb not null default '[]'::jsonb,
  findings           jsonb not null default '[]'::jsonb,
  report             text not null,
  lat                double precision,
  lng                double precision,
  review_status      text not null default 'pending_review'
                     check (review_status in ('pending_review','confirmed','corrected')),
  corrected_severity text check (corrected_severity in ('none','minor','moderate','severe','destroyed')),
  review_notes       text,
  reviewed_by        uuid references users(id) on delete set null,
  reviewed_at        timestamptz,
  created_by         uuid references users(id) on delete set null,
  is_demo            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists damage_assessments_disaster_idx on damage_assessments (disaster_id);

-- ---------------------------------------------------------------------
-- Victims and prioritisation
-- ---------------------------------------------------------------------
create table if not exists victims (
  id                   uuid primary key default gen_random_uuid(),
  case_ref             text not null unique,                 -- e.g. VIC-2026-0001
  public_reference     text unique,                          -- unguessable ref for public tracking
  full_name            text,                                 -- null when anonymous
  is_anonymous         boolean not null default false,
  contact_phone        text,
  disaster_id          uuid references disasters(id) on delete set null,
  location_name        text not null,
  lat                  double precision check (lat is null or lat between -90 and 90),
  lng                  double precision check (lng is null or lng between -180 and 180),
  family_members       integer not null default 1 check (family_members between 1 and 100),
  medical_emergency    text not null default 'none' check (medical_emergency in ('none','minor','serious','critical')),
  medical_notes        text,
  food_need            text not null default 'none' check (food_need in ('none','low','high')),
  water_need           text not null default 'none' check (water_need in ('none','low','high')),
  shelter_need         text not null default 'none' check (shelter_need in ('none','temporary','urgent')),
  vulnerabilities      text[] not null default '{}',
  trapped_or_unsafe    boolean not null default false,
  assistance_status    text not null default 'registered'
                       check (assistance_status in ('registered','assistance_assigned','in_progress','assisted','closed')),
  medical_status       text not null default 'not_required'
                       check (medical_status in ('not_required','awaiting','in_treatment','treated','referred')),
  recommended_priority text not null check (recommended_priority in ('P1','P2','P3','P4')),
  priority             text not null check (priority in ('P1','P2','P3','P4')),
  priority_score       integer not null default 0,
  priority_reasons     jsonb not null default '[]'::jsonb,
  priority_overridden  boolean not null default false,
  source               text not null default 'field_registration'
                       check (source in ('field_registration','public_request','demo')),
  submitted_by         uuid references users(id) on delete set null,
  registered_by        uuid references users(id) on delete set null,
  is_demo              boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists victims_priority_idx on victims (priority);
create index if not exists victims_disaster_idx on victims (disaster_id);
create index if not exists victims_submitted_by_idx on victims (submitted_by);
create index if not exists victims_medical_idx on victims (medical_emergency) where medical_emergency <> 'none';

create table if not exists victim_priority_history (
  id           uuid primary key default gen_random_uuid(),
  victim_id    uuid not null references victims(id) on delete cascade,
  change_type  text not null check (change_type in ('initial','recalculated','override')),
  old_priority text check (old_priority in ('P1','P2','P3','P4')),
  new_priority text not null check (new_priority in ('P1','P2','P3','P4')),
  score        integer,
  reasons      jsonb not null default '[]'::jsonb,
  override_reason text,
  changed_by   uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint override_needs_reason check (change_type <> 'override' or length(coalesce(override_reason,'')) >= 5)
);
create index if not exists victim_priority_history_victim_idx on victim_priority_history (victim_id, created_at);

-- ---------------------------------------------------------------------
-- Resources, vehicles, allocations
-- ---------------------------------------------------------------------
create table if not exists vehicles (
  id               uuid primary key default gen_random_uuid(),
  registration     text not null unique,
  vehicle_type     text not null check (vehicle_type in ('truck','van','boat','ambulance','helicopter','other')),
  capacity_kg      integer check (capacity_kg is null or capacity_kg > 0),
  status           text not null default 'available' check (status in ('available','on_mission','maintenance')),
  relief_team_id   uuid references relief_teams(id) on delete set null,
  home_warehouse_id uuid references warehouses(id) on delete set null,
  last_lat         double precision,
  last_lng         double precision,
  last_seen_at     timestamptz,
  last_source      text check (last_source in ('device_gps','manual','demo')),
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists resources (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique,
  name                text not null,
  category            text not null check (category in
                        ('food','water','medicine','medical_equipment','clothing','rescue_equipment','shelter')),
  unit                text not null default 'units',
  quantity            integer not null check (quantity >= 0),   -- available (unallocated) stock
  low_stock_threshold integer not null default 0 check (low_stock_threshold >= 0),
  warehouse_id        uuid not null references warehouses(id) on delete restrict,
  expiry_date         date,
  created_by          uuid references users(id) on delete set null,
  is_demo             boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists resources_category_idx on resources (category);
create index if not exists resources_warehouse_idx on resources (warehouse_id);

create table if not exists resource_allocations (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique,
  resource_id          uuid not null references resources(id) on delete restrict,
  quantity             integer not null check (quantity > 0),
  disaster_id          uuid references disasters(id) on delete set null,
  destination_name     text not null,
  dest_lat             double precision not null check (dest_lat between -90 and 90),
  dest_lng             double precision not null check (dest_lng between -180 and 180),
  destination_facility_id uuid references facilities(id) on delete set null,
  vehicle_id           uuid references vehicles(id) on delete set null,
  relief_team_id       uuid references relief_teams(id) on delete set null,
  status               text not null default 'allocated' check (status in
                         ('allocated','dispatched','in_transit','arrived','distributed','confirmed','cancelled')),
  approval_status      text not null default 'pending' check (approval_status in ('pending','approved','rejected')),
  allocated_by         uuid references users(id) on delete set null,
  approved_by          uuid references users(id) on delete set null,
  approved_at          timestamptz,
  dispatched_at        timestamptz,
  expected_delivery_at timestamptz,
  arrived_at           timestamptz,
  distributed_at       timestamptz,
  distributed_quantity integer check (distributed_quantity is null or distributed_quantity >= 0),
  confirmed_at         timestamptz,
  planned_distance_km  double precision,
  planned_route        jsonb,            -- GeoJSON LineString
  route_source         text check (route_source in ('osrm','straight_line')),
  recipient_code_hash  text,             -- bcrypt hash of one-time code given to recipients
  recipient_code_attempts integer not null default 0,
  delay_notified       boolean not null default false,
  notes                text,
  is_demo              boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint dispatch_requires_vehicle check (status in ('allocated','cancelled') or vehicle_id is not null),
  constraint distributed_not_more_than_allocated check (distributed_quantity is null or distributed_quantity <= quantity)
);
create index if not exists resource_allocations_status_idx on resource_allocations (status);
create index if not exists resource_allocations_resource_idx on resource_allocations (resource_id);
create index if not exists resource_allocations_team_idx on resource_allocations (relief_team_id);
-- A vehicle can only be on one active journey at a time (prevents duplicate dispatches).
create unique index if not exists one_active_journey_per_vehicle
  on resource_allocations (vehicle_id) where status in ('dispatched','in_transit');

create table if not exists vehicle_locations (
  id            bigserial primary key,
  vehicle_id    uuid not null references vehicles(id) on delete cascade,
  allocation_id uuid references resource_allocations(id) on delete set null,
  lat           double precision not null check (lat between -90 and 90),
  lng           double precision not null check (lng between -180 and 180),
  accuracy_m    double precision check (accuracy_m is null or accuracy_m >= 0),
  speed_kmh     double precision check (speed_kmh is null or speed_kmh >= 0),
  heading       double precision,
  source        text not null check (source in ('device_gps','manual','demo')),
  recorded_at   timestamptz not null,           -- time on the device
  received_at   timestamptz not null default now(),
  recorded_by   uuid references users(id) on delete set null
);
create index if not exists vehicle_locations_vehicle_idx on vehicle_locations (vehicle_id, recorded_at);
create index if not exists vehicle_locations_allocation_idx on vehicle_locations (allocation_id, recorded_at);

create table if not exists delivery_events (
  id            uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references resource_allocations(id) on delete cascade,
  event_type    text not null check (event_type in
                  ('allocated','approved','rejected','dispatched','in_transit','arrived','distributed',
                   'confirmed','cancelled','delayed','note')),
  status_from   text,
  status_to     text,
  note          text,
  lat           double precision,
  lng           double precision,
  actor_id      uuid references users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists delivery_events_allocation_idx on delivery_events (allocation_id, created_at);

create table if not exists delivery_confirmations (
  id                 uuid primary key default gen_random_uuid(),
  confirmation_code  text not null unique,           -- e.g. DCF-7K2M-Q9XA
  allocation_id      uuid not null unique references resource_allocations(id) on delete cascade,
  method             text not null check (method in ('recipient_code','relief_worker')),
  confirmed_by       uuid references users(id) on delete set null,
  recipient_label    text,                           -- e.g. "Camp coordinator" – no personal data required
  quantity_received  integer not null check (quantity_received >= 0),
  has_discrepancy    boolean not null default false,
  photo_path         text,
  photo_sha256       text,
  notes              text,
  confirmed_at       timestamptz not null default now(),
  created_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------
create table if not exists notifications (
  id             uuid primary key default gen_random_uuid(),
  type           text not null check (type in
                   ('disaster_alert','critical_victim','allocation','dispatch','delay','delivered',
                    'low_stock','weather_risk','assessment','system')),
  severity       text not null default 'info' check (severity in ('info','success','warning','critical')),
  title          text not null,
  message        text not null,
  entity_type    text,
  entity_id      uuid,
  target_roles   text[],               -- null = every staff role
  target_user_id uuid references users(id) on delete cascade,
  created_at     timestamptz not null default now()
);
create index if not exists notifications_created_idx on notifications (created_at desc);

create table if not exists notification_reads (
  notification_id uuid not null references notifications(id) on delete cascade,
  user_id         uuid not null references users(id) on delete cascade,
  read_at         timestamptz not null default now(),
  primary key (notification_id, user_id)
);

-- ---------------------------------------------------------------------
-- Blockchain audit trail (mirror of on-chain events + local hash chain)
-- ---------------------------------------------------------------------
create table if not exists blockchain_transactions (
  id              uuid primary key default gen_random_uuid(),
  seq             bigserial unique,
  tx_label        text not null unique,          -- human-readable transaction ID, e.g. BTX-000042
  resource_id     uuid not null references resources(id) on delete restrict,
  allocation_id   uuid references resource_allocations(id) on delete restrict,
  event_type      text not null check (event_type in
                    ('resource_created','resource_allocated','resource_dispatched','vehicle_arrived',
                     'resource_distributed','delivery_confirmed')),
  payload         jsonb not null,                -- non-sensitive canonical record that was hashed
  data_hash       text not null,                 -- 0x-prefixed sha256(canonical payload)
  prev_tx_id      uuid references blockchain_transactions(id) on delete restrict,
  prev_data_hash  text,
  chain_status    text not null default 'pending' check (chain_status in ('pending','confirmed','failed')),
  chain_event_id  bigint,
  tx_hash         text,
  block_number    bigint,
  chain_id        integer,
  from_account    text,
  contract_address text,
  last_error      text,
  created_at      timestamptz not null default now(),
  anchored_at     timestamptz
);
create index if not exists blockchain_tx_resource_idx on blockchain_transactions (resource_id, seq);
create index if not exists blockchain_tx_allocation_idx on blockchain_transactions (allocation_id);
create index if not exists blockchain_tx_status_idx on blockchain_transactions (chain_status);
-- Each allocation lifecycle event can only be recorded once.
create unique index if not exists blockchain_tx_unique_event
  on blockchain_transactions (allocation_id, event_type) where allocation_id is not null;
create unique index if not exists blockchain_tx_unique_creation
  on blockchain_transactions (resource_id) where event_type = 'resource_created';

-- ---------------------------------------------------------------------
-- Configurable settings (priority rules, risk thresholds)
-- ---------------------------------------------------------------------
create table if not exists app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['relief_teams','warehouses','users','disasters','disaster_locations','facilities',
    'weather_forecasts','damage_assessments','victims','vehicles','resources','resource_allocations']
  loop
    execute format('drop trigger if exists trg_%1$s_updated on %1$I', t);
    execute format('create trigger trg_%1$s_updated before update on %1$I
                    for each row execute function public.set_updated_at()', t);
  end loop;
end $$;
