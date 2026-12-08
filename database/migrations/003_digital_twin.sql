-- =====================================================================
-- 003_digital_twin.sql
-- Digital twin of the relief network:
--   twin_snapshots  – recorded states of the live twin (for replay / history)
--   twin_scenarios  – saved what-if simulations and their results
-- Snapshots hold only operational, aggregated data (no victim names or phones).
-- =====================================================================

create table if not exists twin_snapshots (
  id          uuid primary key default gen_random_uuid(),
  captured_at timestamptz not null default now(),
  trigger     text not null default 'scheduled' check (trigger in ('scheduled','data_change','manual','startup')),
  state_hash  text not null,                 -- sha256 of the state, used to skip identical snapshots
  kpis        jsonb not null,                -- headline indicators, used for the timeline chart
  state       jsonb not null,                -- full twin state (operational data only)
  created_by  uuid references users(id) on delete set null
);
create index if not exists twin_snapshots_captured_idx on twin_snapshots (captured_at desc);

create table if not exists twin_scenarios (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(name) between 3 and 120),
  description text,
  params      jsonb not null,                -- scenario inputs (closures, blocked zones, demand, rainfall…)
  summary     jsonb not null,                -- baseline vs scenario KPIs
  result      jsonb not null,                -- full simulation output
  based_on_snapshot_at timestamptz not null, -- time of the live state the simulation started from
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists twin_scenarios_created_idx on twin_scenarios (created_at desc);

alter table twin_snapshots enable row level security;
alter table twin_scenarios enable row level security;
grant select, insert, update, delete on twin_snapshots, twin_scenarios to authenticated;

drop policy if exists twin_snap_read on twin_snapshots;
create policy twin_snap_read on twin_snapshots for select to authenticated
  using (app_role() in ('admin','authority','relief_team'));
drop policy if exists twin_snap_write on twin_snapshots;
create policy twin_snap_write on twin_snapshots for insert to authenticated
  with check (app_role() in ('admin','authority'));

drop policy if exists twin_scn_read on twin_scenarios;
create policy twin_scn_read on twin_scenarios for select to authenticated
  using (app_role() in ('admin','authority','relief_team'));
drop policy if exists twin_scn_write on twin_scenarios;
create policy twin_scn_write on twin_scenarios for all to authenticated
  using (app_role() in ('admin','authority')) with check (app_role() in ('admin','authority'));
