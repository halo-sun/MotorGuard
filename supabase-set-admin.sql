-- Grant the ADMIN role to a user.
-- Run in Supabase → SQL Editor → New Query.
-- Replace the email below with the account created in Authentication → Users.
--
-- The role must live in raw_app_meta_data ("app_metadata"), not
-- raw_user_meta_data ("user_metadata"): users can edit their own user_metadata
-- via supabase.auth.updateUser, so the RLS policies refuse to trust it.

-- 1. Grant ADMIN.
update auth.users
set raw_app_meta_data =
      coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'ADMIN')
where email = 'admin@motorguard.local';

-- 2. Remove any stale role from the user-editable metadata.
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'role'
where email = 'admin@motorguard.local';

-- 3. Verify: role should appear under app_role, and user_metadata should be empty.
select
  email,
  raw_app_meta_data ->> 'role' as app_role,
  raw_user_meta_data
from auth.users
order by created_at desc;

-- Notes:
--  * Sign out and sign in again afterwards; app_metadata is copied into the
--    access token at sign-in, so an existing session keeps the old role.
--  * To demote, run the same update with 'OPERATOR'.
