-- Fixes for the Supabase linter:
--   * RLS references user metadata      (public.devices, public.system_settings)
--   * Multiple Permissive Policies      (same tables)
--   * Auth RLS Initialization Plan      (policies re-evaluating auth.* per row)
--
-- Why: raw_user_meta_data is writable by the signed-in user through
-- supabase.auth.updateUser({ data: ... }). An RLS policy that trusts it lets any
-- user grant themselves the ADMIN role. Authorisation must use app_metadata,
-- which only the service_role key can write.
--
-- Run in Supabase → SQL Editor → New Query. Safe to run more than once.
-- Afterwards: sign out and sign in again (app_metadata is copied into the access
-- token at sign-in), then reload the app.

-- ============================================================================
-- 1. Move existing roles from user_metadata to app_metadata
-- ============================================================================
update auth.users
set raw_app_meta_data =
      coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('role', coalesce(raw_app_meta_data->>'role', raw_user_meta_data->>'role'))
where raw_user_meta_data ? 'role'
  and coalesce(raw_app_meta_data->>'role', '') = '';

-- ============================================================================
-- 2. Strip the role from user_metadata so it can no longer be edited or trusted
-- ============================================================================
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'role'
where raw_user_meta_data ? 'role';

-- ============================================================================
-- 3. Replace the policies on public.devices
-- ============================================================================
drop policy if exists "Admins can manage devices" on devices;
drop policy if exists "Admins can insert devices" on devices;
drop policy if exists "Admins can update devices" on devices;
drop policy if exists "Admins can delete devices" on devices;

create policy "Admins can insert devices" on devices
    for insert to authenticated
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can update devices" on devices
    for update to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN')
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can delete devices" on devices
    for delete to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

-- ============================================================================
-- 4. Replace the policies on public.system_settings
-- ============================================================================
drop policy if exists "Admins can manage settings" on system_settings;
drop policy if exists "Admins can insert settings" on system_settings;
drop policy if exists "Admins can update settings" on system_settings;
drop policy if exists "Admins can delete settings" on system_settings;

create policy "Admins can insert settings" on system_settings
    for insert to authenticated
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can update settings" on system_settings
    for update to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN')
    with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

create policy "Admins can delete settings" on system_settings
    for delete to authenticated
    using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'ADMIN');

-- ============================================================================
-- 5. Read policies: cache auth.jwt() once per statement instead of per row
-- ============================================================================
drop policy if exists "Users can view devices" on devices;
create policy "Users can view devices" on devices
    for select to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated');

drop policy if exists "Users can view readings" on vibration_readings;
create policy "Users can view readings" on vibration_readings
    for select to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated');

drop policy if exists "Users can view events" on motor_events;
create policy "Users can view events" on motor_events
    for select to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated');

drop policy if exists "Users can view telegram logs" on telegram_logs;
create policy "Users can view telegram logs" on telegram_logs
    for select to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated');

drop policy if exists "Users can view settings" on system_settings;
create policy "Users can view settings" on system_settings
    for select to authenticated
    using ((select auth.jwt() ->> 'role') = 'authenticated');

-- ============================================================================
-- 6. Verify
-- ============================================================================
select email, raw_app_meta_data ->> 'role' as role, raw_user_meta_data
from auth.users
order by created_at desc;

select schemaname, tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('devices', 'vibration_readings', 'motor_events',
                    'telegram_logs', 'system_settings')
order by tablename, policyname;
