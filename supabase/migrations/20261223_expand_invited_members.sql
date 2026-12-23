-- DCC Workspace: remove the old two-member cap
-- 23 December 2026
--
-- Applies to a Supabase project where the ORIGINAL schema.sql was already run.
-- Run once in Supabase SQL Editor. Does not delete accounts, members or records.
-- The DCC team remains private: only an admin can add approved member UUIDs.

begin;
drop trigger if exists dcc_limit_members_insert on public.dcc_members;
drop function if exists public.dcc_limit_members();
commit;

-- Optional verification; should return zero rows:
select tgname from pg_trigger
where tgrelid = 'public.dcc_members'::regclass
  and tgname = 'dcc_limit_members_insert';

-- To add another member in the FUTURE, invite their email under
-- Authentication > Users first, then copy their Auth user UUID and run:
-- insert into public.dcc_members(user_id, display_name)
-- values ('NEW_AUTH_USER_UUID', 'New team member');
-- Do not enable public signup; all access stays invite-only via RLS.
