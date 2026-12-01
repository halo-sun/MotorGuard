-- FIX: "permission denied for table users"
--
-- Cause: the original policies checked the admin role with
--     exists (select 1 from auth.users where ...)
-- A policy expression is evaluated as the signed-in role (authenticated), which
-- has no SELECT permission on auth.users, so every read of devices / settings
-- fails with "permission denied for table users".
--
-- Fix: read the role from the JWT claims instead (no table access). The role
-- lives in raw_user_meta_data, which Supabase exposes as user_metadata in the
-- token issued at sign-in.
--
-- Run in Supabase → SQL Editor → New Query.
-- After running: sign out and sign in again, then reload the dashboard.

drop policy if exists "Admins can manage devices" on devices;
create policy "Admins can manage devices" on devices
    for all to authenticated
    using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'ADMIN')
    with check ((auth.jwt() -> 'user_metadata' ->> 'role') = 'ADMIN');

drop policy if exists "Admins can manage settings" on system_settings;
create policy "Admins can manage settings" on system_settings
    for all to authenticated
    using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'ADMIN')
    with check ((auth.jwt() -> 'user_metadata' ->> 'role') = 'ADMIN');

-- Verify: list the policies on these two tables.
select schemaname, tablename, policyname, cmd, qual
from pg_policies
where schemaname = 'public'
  and tablename in ('devices', 'vibration_readings', 'motor_events',
                    'telegram_logs', 'system_settings')
order by tablename, policyname;
