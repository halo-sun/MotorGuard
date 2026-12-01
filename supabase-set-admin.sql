-- Grant the ADMIN role to a user without the Dashboard metadata editor.
-- Run in Supabase → SQL Editor → New Query.
-- Replace the email below with the email you created in Authentication → Users.

-- 1. Set the role in raw_user_meta_data (this is what the frontend reads as
--    user.user_metadata.role, and what the RLS policies in supabase-schema.sql check).
update auth.users
set raw_user_meta_data =
      coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'ADMIN')
where email = 'admin@motorguard.local';

-- 2. Verify the result.
select id, email, raw_user_meta_data
from auth.users
order by created_at desc;

-- Notes:
--  * After this runs, sign out and sign in again. The role is baked into the
--    access token at sign-in time, so an existing session keeps the old role.
--  * To demote a user, replace 'ADMIN' with 'OPERATOR' in the update above.
--  * If you prefer a single user by id:
--      update auth.users
--      set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"role":"ADMIN"}'::jsonb
--      where id = '<user-uuid>';
