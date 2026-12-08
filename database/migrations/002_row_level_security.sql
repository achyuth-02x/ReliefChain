-- =====================================================================
-- 002_row_level_security.sql
-- Row Level Security for every table.
--
-- How access works:
--  * The Express backend connects as the table owner (Supabase "postgres"
--    user / service connection). Owners bypass RLS, and the backend enforces
--    role permissions itself in its RBAC middleware.
--  * These policies protect direct database access with a user JWT
--    (Supabase REST / Realtime with the anon key). Anonymous requests get
--    nothing; signed-in users only see what their role allows.
-- =====================================================================

-- Role helpers (security definer so they can read users despite RLS).
create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from users where id = auth.uid() and is_active
$$;

create or replace function public.app_team() returns uuid
language sql stable security definer set search_path = public as $$
  select relief_team_id from users where id = auth.uid() and is_active
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('admin','authority','relief_team','medical_team'), false)
$$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.app_role(), public.app_team(), public.is_staff() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['relief_teams','warehouses','users','disasters','disaster_locations','facilities',
    'weather_forecasts','damage_assessments','victims','victim_priority_history','vehicles','resources',
    'resource_allocations','vehicle_locations','delivery_events','delivery_confirmations','notifications',
    'notification_reads','blockchain_transactions','app_settings']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- ---------------- reference data: readable by any signed-in user ----------------
drop policy if exists ref_read on relief_teams;
create policy ref_read on relief_teams for select to authenticated using (auth.uid() is not null);
drop policy if exists ref_admin on relief_teams;
create policy ref_admin on relief_teams for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

drop policy if exists ref_read on warehouses;
create policy ref_read on warehouses for select to authenticated using (is_staff());
drop policy if exists ref_admin on warehouses;
create policy ref_admin on warehouses for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

drop policy if exists ref_read on facilities;
create policy ref_read on facilities for select to authenticated using (auth.uid() is not null);
drop policy if exists ref_admin on facilities;
create policy ref_admin on facilities for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

drop policy if exists ref_read on weather_forecasts;
create policy ref_read on weather_forecasts for select to authenticated using (auth.uid() is not null);

-- ---------------- users ----------------
drop policy if exists users_self_read on users;
create policy users_self_read on users for select to authenticated using (id = auth.uid() or app_role() = 'admin');
drop policy if exists users_admin_write on users;
create policy users_admin_write on users for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

-- ---------------- disasters ----------------
drop policy if exists disasters_read on disasters;
create policy disasters_read on disasters for select to authenticated
  using (is_staff() or (status in ('verified','active','contained')) or reported_by = auth.uid());
drop policy if exists disasters_public_report on disasters;
create policy disasters_public_report on disasters for insert to authenticated
  with check (reported_by = auth.uid() and status = 'reported' and source = 'public_report');
drop policy if exists disasters_manage on disasters;
create policy disasters_manage on disasters for all to authenticated
  using (app_role() in ('admin','authority')) with check (app_role() in ('admin','authority'));

drop policy if exists locations_read on disaster_locations;
create policy locations_read on disaster_locations for select to authenticated using (auth.uid() is not null);
drop policy if exists locations_manage on disaster_locations;
create policy locations_manage on disaster_locations for all to authenticated
  using (app_role() in ('admin','authority')) with check (app_role() in ('admin','authority'));

-- ---------------- AI damage assessments ----------------
drop policy if exists assessments_read on damage_assessments;
create policy assessments_read on damage_assessments for select to authenticated using (is_staff());
drop policy if exists assessments_insert on damage_assessments;
create policy assessments_insert on damage_assessments for insert to authenticated
  with check (app_role() in ('admin','authority','relief_team') and created_by = auth.uid());
drop policy if exists assessments_review on damage_assessments;
create policy assessments_review on damage_assessments for update to authenticated
  using (app_role() in ('admin','authority')) with check (app_role() in ('admin','authority'));

-- ---------------- victims ----------------
drop policy if exists victims_read on victims;
create policy victims_read on victims for select to authenticated using (
  app_role() in ('admin','authority','relief_team')
  or (app_role() = 'medical_team' and medical_emergency <> 'none')
  or submitted_by = auth.uid()
);
drop policy if exists victims_insert on victims;
create policy victims_insert on victims for insert to authenticated with check (
  app_role() in ('admin','authority','relief_team','medical_team')
  or (submitted_by = auth.uid() and source = 'public_request')
);
drop policy if exists victims_update on victims;
create policy victims_update on victims for update to authenticated
  using (app_role() in ('admin','authority') or (app_role() = 'medical_team' and medical_emergency <> 'none'))
  with check (app_role() in ('admin','authority') or (app_role() = 'medical_team' and medical_emergency <> 'none'));

drop policy if exists priority_history_read on victim_priority_history;
create policy priority_history_read on victim_priority_history for select to authenticated
  using (app_role() in ('admin','authority','medical_team'));
drop policy if exists priority_history_insert on victim_priority_history;
create policy priority_history_insert on victim_priority_history for insert to authenticated
  with check (app_role() in ('admin','authority') and changed_by = auth.uid());

-- ---------------- logistics ----------------
drop policy if exists vehicles_read on vehicles;
create policy vehicles_read on vehicles for select to authenticated using (is_staff());
drop policy if exists vehicles_manage on vehicles;
create policy vehicles_manage on vehicles for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

drop policy if exists resources_read on resources;
create policy resources_read on resources for select to authenticated using (is_staff());
drop policy if exists resources_manage on resources;
create policy resources_manage on resources for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');

drop policy if exists allocations_read on resource_allocations;
create policy allocations_read on resource_allocations for select to authenticated using (
  app_role() in ('admin','authority') or (app_role() = 'relief_team' and relief_team_id = app_team())
);
drop policy if exists allocations_manage on resource_allocations;
create policy allocations_manage on resource_allocations for all to authenticated
  using (app_role() in ('admin','authority')) with check (app_role() in ('admin','authority'));
drop policy if exists allocations_team_update on resource_allocations;
create policy allocations_team_update on resource_allocations for update to authenticated
  using (app_role() = 'relief_team' and relief_team_id = app_team())
  with check (app_role() = 'relief_team' and relief_team_id = app_team());

drop policy if exists locations_gps_read on vehicle_locations;
create policy locations_gps_read on vehicle_locations for select to authenticated using (is_staff());
drop policy if exists locations_gps_insert on vehicle_locations;
create policy locations_gps_insert on vehicle_locations for insert to authenticated with check (
  app_role() = 'admin'
  or (app_role() = 'relief_team' and exists (
        select 1 from vehicles v where v.id = vehicle_id and v.relief_team_id = app_team()))
);

drop policy if exists delivery_events_read on delivery_events;
create policy delivery_events_read on delivery_events for select to authenticated using (is_staff());
drop policy if exists delivery_events_insert on delivery_events;
create policy delivery_events_insert on delivery_events for insert to authenticated
  with check (app_role() in ('admin','authority','relief_team') and actor_id = auth.uid());

drop policy if exists confirmations_read on delivery_confirmations;
create policy confirmations_read on delivery_confirmations for select to authenticated using (is_staff());
drop policy if exists confirmations_insert on delivery_confirmations;
create policy confirmations_insert on delivery_confirmations for insert to authenticated
  with check (app_role() in ('admin','authority','relief_team'));

-- ---------------- notifications ----------------
drop policy if exists notifications_read on notifications;
create policy notifications_read on notifications for select to authenticated using (
  target_user_id = auth.uid()
  or (target_user_id is null and (
        (target_roles is null and is_staff()) or app_role() = any(target_roles)))
);
drop policy if exists notification_reads_own on notification_reads;
create policy notification_reads_own on notification_reads for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------- blockchain mirror: read-only transparency ----------------
drop policy if exists chain_read on blockchain_transactions;
create policy chain_read on blockchain_transactions for select to authenticated using (auth.uid() is not null);

-- ---------------- settings ----------------
drop policy if exists settings_read on app_settings;
create policy settings_read on app_settings for select to authenticated using (is_staff());
drop policy if exists settings_admin on app_settings;
create policy settings_admin on app_settings for all to authenticated using (app_role() = 'admin') with check (app_role() = 'admin');
