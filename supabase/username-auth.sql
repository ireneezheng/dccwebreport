-- Run after supabase/schema.sql. This migration also works on an existing DCC schema.
-- Members are invited by an administrator, never created by public sign-up.
alter table public.dcc_members add column if not exists username text;
create unique index if not exists dcc_members_username_unique
on public.dcc_members (lower(username)) where username is not null;

create or replace function public.dcc_choose_username(chosen_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text := lower(btrim(chosen_username));
begin
  if (select auth.uid()) is null or not public.dcc_is_member() then
    raise exception 'This account is not an invited DCC member';
  end if;
  if normalized is null or normalized !~ '^[a-z][a-z0-9_.-]{2,23}$' then
    raise exception 'Username must be 3-24 characters, starting with a letter, using letters, numbers, underscores, dots or hyphens';
  end if;
  update public.dcc_members
  set username = normalized, display_name = normalized
  where user_id = (select auth.uid());
  if not found then
    raise exception 'Account is not on the DCC member list';
  end if;
  return normalized;
end $$;
revoke all on function public.dcc_choose_username(text) from public, anon;
grant execute on function public.dcc_choose_username(text) to authenticated;

-- The username-login Edge Function uses only this limited service role RPC
-- to throttle password guessing. Public clients cannot invoke it directly.
create table if not exists public.dcc_login_rate_limits (
  bucket_hash text primary key,
  window_start timestamptz not null default now(),
  attempts integer not null default 0
);
revoke all on public.dcc_login_rate_limits from public, anon, authenticated;

create or replace function public.dcc_login_rate_check(
  supplied_hash text,
  max_attempts integer default 8,
  window_seconds integer default 900
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_attempts integer;
begin
  if supplied_hash is null or length(supplied_hash) != 64
     or max_attempts not between 1 and 60
     or window_seconds not between 60 and 7200 then
    return false;
  end if;
  insert into public.dcc_login_rate_limits(bucket_hash,window_start,attempts)
  values(supplied_hash,now(),1)
  on conflict(bucket_hash) do update
    set attempts = case
      when public.dcc_login_rate_limits.window_start < now() -
           make_interval(secs => window_seconds) then 1
      else public.dcc_login_rate_limits.attempts + 1 end,
        window_start = case
      when public.dcc_login_rate_limits.window_start < now() -
           make_interval(secs => window_seconds) then now()
      else public.dcc_login_rate_limits.window_start end
  returning attempts into current_attempts;
  return current_attempts <= max_attempts;
end $$;
revoke all on function public.dcc_login_rate_check(text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.dcc_login_rate_check(text,integer,integer)
  to service_role;

-- Admin onboarding procedure (run manually, never from frontend):
-- 1. Supabase Dashboard > Authentication > Users > Invite two email addresses.
-- 2. Copy their two auth.users UUIDs.
-- 3. Add each invited UUID to public.dcc_members using an INSERT (start with two; add others later).
-- 4. Invited users follow the emailed link, pick username and password in the DCC web app.
-- 5. Disable self-service "Allow new users to sign up" in Supabase Auth settings.
