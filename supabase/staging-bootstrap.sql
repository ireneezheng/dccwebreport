-- DCC WORKSPACE: ONE-TIME STAGING DATABASE BOOTSTRAP
-- Run this entire file in a NEW, EMPTY Supabase TEST project only.
-- It installs the four tested DCC migrations in order as one transaction.
-- It refuses any existing public dcc_* table. No real users, official series,
-- credentials or employee records are added. Do not run in DCC production.
begin;

do $guard$
begin
  if exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
      and left(c.relname,4)='dcc_'
  ) then
    raise exception 'STOP: existing DCC tables found. Use a fresh STAGING project only.';
  end if;
end
$guard$;

-- ===== supabase/schema.sql =====
-- DCC Workspace collaboration schema. Run once in Supabase SQL Editor.
-- Do NOT put service_role keys, SQL passwords, or private credentials in GitHub.
create table if not exists public.dcc_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  added_at timestamptz not null default now()
);

create or replace function public.dcc_is_member()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists(
    select 1 from public.dcc_members m
    where m.user_id = (select auth.uid())
  )
$$;
revoke all on function public.dcc_is_member() from public, anon;
grant execute on function public.dcc_is_member() to authenticated;

-- DCC membership is invitation-only and may grow beyond two users.
-- This drops the old hard-coded two-member trigger if the early schema was run.
-- Only an administrator with privileged SQL access can insert members;
-- public visitors and ordinary authenticated users have no INSERT grant.
drop trigger if exists dcc_limit_members_insert on public.dcc_members;
drop function if exists public.dcc_limit_members();

create table if not exists public.dcc_records (
  id text primary key,
  kind text not null check (kind in ('doc', 'act')),
  payload jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Enforce document identity at the database layer too, to avoid duplicates
-- when two users create the same number concurrently.
alter table public.dcc_records
  drop constraint if exists dcc_payload_must_be_object;
alter table public.dcc_records
  add constraint dcc_payload_must_be_object
  check (jsonb_typeof(payload) = 'object');
alter table public.dcc_records
  drop constraint if exists dcc_doc_number_required;
alter table public.dcc_records
  add constraint dcc_doc_number_required
  check (kind <> 'doc' or coalesce(length(btrim(payload->>'docNo')), 0) > 0);
create unique index if not exists dcc_unique_document_number
  on public.dcc_records (lower(btrim(payload->>'docNo'))) where kind = 'doc';

create index if not exists dcc_records_kind_idx on public.dcc_records(kind);
create index if not exists dcc_records_updated_idx on public.dcc_records(updated_at desc);

create table if not exists public.dcc_audit (
  id bigint generated always as identity primary key,
  record_id text not null,
  kind text not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  actor_id uuid references auth.users(id),
  before_value jsonb,
  after_value jsonb,
  occurred_at timestamptz not null default now()
);
create index if not exists dcc_audit_record_idx on public.dcc_audit(record_id, occurred_at desc);

-- Attribution cannot be forged by modifying request fields in the browser.
create or replace function public.dcc_stamp_record()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare current_actor uuid := (select auth.uid());
begin
  if current_actor is null or not public.dcc_is_member() then
    raise exception 'Not an authorized DCC member';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := current_actor;
    new.updated_by := current_actor;
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
  else
    if new.id <> old.id or new.kind <> old.kind then
      raise exception 'Record identity and type cannot change';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := current_actor;
    new.updated_at := now();
    new.version := old.version + 1;
  end if;
  return new;
end $$;

drop trigger if exists dcc_stamp_record_write on public.dcc_records;
create trigger dcc_stamp_record_write
before insert or update on public.dcc_records
for each row execute function public.dcc_stamp_record();

create or replace function public.dcc_audit_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.dcc_audit(record_id,kind,action,actor_id,before_value,after_value)
  values (
    case when tg_op = 'DELETE' then old.id else new.id end,
    case when tg_op = 'DELETE' then old.kind else new.kind end,
    tg_op, (select auth.uid()),
    case when tg_op = 'INSERT' then null else old.payload end,
    case when tg_op = 'DELETE' then null else new.payload end
  );
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists dcc_records_audit on public.dcc_records;
create trigger dcc_records_audit after insert or update or delete on public.dcc_records
for each row execute function public.dcc_audit_write();

alter table public.dcc_members enable row level security;
alter table public.dcc_records enable row level security;
alter table public.dcc_audit enable row level security;

drop policy if exists dcc_members_read on public.dcc_members;
create policy dcc_members_read on public.dcc_members for select to authenticated
using (public.dcc_is_member());

drop policy if exists dcc_records_read on public.dcc_records;
drop policy if exists dcc_records_insert on public.dcc_records;
drop policy if exists dcc_records_update on public.dcc_records;
drop policy if exists dcc_records_delete on public.dcc_records;
create policy dcc_records_read on public.dcc_records for select to authenticated
using (public.dcc_is_member());
create policy dcc_records_insert on public.dcc_records for insert to authenticated
with check (public.dcc_is_member() and created_by = auth.uid() and updated_by = auth.uid());
create policy dcc_records_update on public.dcc_records for update to authenticated
using (public.dcc_is_member()) with check (public.dcc_is_member());
create policy dcc_records_delete on public.dcc_records for delete to authenticated
using (public.dcc_is_member());

drop policy if exists dcc_audit_read on public.dcc_audit;
create policy dcc_audit_read on public.dcc_audit for select to authenticated
using (public.dcc_is_member());

revoke all on public.dcc_members, public.dcc_records, public.dcc_audit from anon;
revoke all on public.dcc_members, public.dcc_records, public.dcc_audit from authenticated;
grant select on public.dcc_members to authenticated;
grant select, insert, update, delete on public.dcc_records to authenticated;
grant select on public.dcc_audit to authenticated;

do $$
begin
  if not exists(select 1 from pg_publication_tables
                where pubname='supabase_realtime' and schemaname='public' and tablename='dcc_records') then
    alter publication supabase_realtime add table public.dcc_records;
  end if;
  if not exists(select 1 from pg_publication_tables
                where pubname='supabase_realtime' and schemaname='public' and tablename='dcc_audit') then
    alter publication supabase_realtime add table public.dcc_audit;
  end if;
end $$;

-- Start with two invited users; invite more later through the administrator.
-- After that, insert their UUIDs into the allowlist:
-- insert into public.dcc_members (user_id,display_name) values
-- ('FIRST_AUTH_USER_UUID','Account One'),
-- ('SECOND_AUTH_USER_UUID','Account Two');

-- Private Realtime Presence channel security.
-- See Supabase Realtime Authorization docs. Only explicitly allowlisted
-- authenticated members may publish or see presence on this topic.
drop policy if exists "DCC team presence read" on realtime.messages;
create policy "DCC team presence read"
on realtime.messages for select to authenticated
using (
  (select realtime.topic()) = 'dcc-team-presence'
  and realtime.messages.extension = 'presence'
  and (select public.dcc_is_member())
);

drop policy if exists "DCC team presence write" on realtime.messages;
create policy "DCC team presence write"
on realtime.messages for insert to authenticated
with check (
  (select realtime.topic()) = 'dcc-team-presence'
  and realtime.messages.extension = 'presence'
  and (select public.dcc_is_member())
);

-- ===== supabase/username-auth.sql =====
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

-- ===== supabase/letter-requests.sql =====
-- DCC Workspace: letter number request backend (additive migration).
-- Run AFTER supabase/schema.sql on a TEST project first.
-- No numbering series or admin account is enabled automatically.
-- Public submission/return RPCs are service_role ONLY: an anti-abuse
-- Edge Function must sit in front of these RPCs before public deployment.

create table if not exists public.dcc_letter_admins (
  user_id uuid primary key references public.dcc_members(user_id) on delete cascade,
  added_at timestamptz not null default now()
);

create table if not exists public.dcc_letter_number_series (
  series_year integer primary key check (series_year between 2000 and 2199),
  prefix text not null check (char_length(prefix) <= 100),
  suffix text not null check (char_length(suffix) <= 100),
  pad_width integer not null default 4 check (pad_width between 1 and 12),
  next_sequence bigint not null default 1 check (next_sequence > 0),
  enabled boolean not null default false
);

-- One durable ledger row per unique official number. Released rows are not deleted.
-- A number is available when no current request holds it.
create table if not exists public.dcc_letter_numbers (
  id uuid primary key default gen_random_uuid(),
  series_year integer not null references public.dcc_letter_number_series(series_year),
  sequence_no bigint not null check (sequence_no > 0),
  letter_number text not null check (char_length(btrim(letter_number)) between 1 and 240),
  created_at timestamptz not null default now(),
  unique (series_year, sequence_no)
);
create unique index if not exists dcc_letter_numbers_value_unique
  on public.dcc_letter_numbers ((lower(btrim(letter_number))));

create table if not exists public.dcc_letter_requests (
  id uuid primary key default gen_random_uuid(),
  requester_name text not null check (char_length(btrim(requester_name)) between 1 and 100),
  department text not null check (char_length(btrim(department)) between 1 and 80),
  letter_type text not null check (char_length(btrim(letter_type)) between 1 and 80),
  subject text not null check (char_length(btrim(subject)) between 1 and 250),
  letter_date date not null,
  whatsapp text not null check (whatsapp ~ '^[1-9][0-9]{7,14}$'),
  status text not null default 'Pending Approval'
    check (status in ('Pending Approval','Reserved','Issued','Return Requested','Available','Rejected')),
  number_id uuid references public.dcc_letter_numbers(id),
  reused_from_request_id uuid references public.dcc_letter_requests(id),
  -- Opaque bearer token for the employee return link; readable by admins only.
  -- Never include it in the public submission response or audit history.
  return_token text unique,
  return_reason text check (char_length(return_reason) <= 400),
  return_unused_confirmed boolean not null default false,
  rejection_reason text check (char_length(rejection_reason) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('Pending Approval','Rejected') and number_id is null and return_token is null)
      or (status in ('Reserved','Issued','Return Requested','Available') and number_id is not null and return_token is not null)),
  check (status not in ('Return Requested','Available')
      or (return_unused_confirmed and coalesce(char_length(btrim(return_reason)),0) > 0))
);

-- Even if multiple admins approve at once, a number may have only one current
-- holder. Historical released allocations remain in the requests table.
create unique index if not exists dcc_letter_one_active_holder
  on public.dcc_letter_requests(number_id)
  where status in ('Reserved','Issued','Return Requested');
create index if not exists dcc_letter_requests_queue_idx
  on public.dcc_letter_requests(status, created_at desc);
create index if not exists dcc_letter_requests_number_idx
  on public.dcc_letter_requests(number_id);

create table if not exists public.dcc_letter_request_history (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.dcc_letter_requests(id),
  event_type text not null check (event_type in
    ('Submitted','Reserved','Issued','Return Requested','Released','Reused','Rejected','Return Declined')),
  actor_id uuid references auth.users(id) on delete set null,
  actor_type text not null check (actor_type in ('employee','admin')),
  actor_name text not null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  occurred_at timestamptz not null default clock_timestamp()
);
create index if not exists dcc_letter_history_request_idx
  on public.dcc_letter_request_history(request_id, occurred_at desc, id desc);

-- Separate admin role; invited workspace membership alone is insufficient.
create or replace function public.dcc_letter_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dcc_letter_admins a
      join public.dcc_members m on m.user_id=a.user_id
      where a.user_id=(select auth.uid())
  )
$$;
revoke all on function public.dcc_letter_is_admin() from public, anon, authenticated;
grant execute on function public.dcc_letter_is_admin() to authenticated;

-- Internal functions are not callable by the API roles.
create or replace function public.dcc_letter_require_admin()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := (select auth.uid());
begin
  if actor is null or not public.dcc_letter_is_admin() then
    raise exception 'Letter request administrator access required' using errcode='42501';
  end if;
  return actor;
end $$;
revoke all on function public.dcc_letter_require_admin() from public, anon, authenticated, service_role;

create or replace function public.dcc_letter_record_event(
  p_request_id uuid, p_event text, p_actor uuid, p_actor_type text,
  p_details jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare actor_label text;
begin
  if p_actor_type='admin' then
    select display_name into actor_label from public.dcc_members where user_id=p_actor;
    if actor_label is null then raise exception 'Unknown administrator'; end if;
  else
    select requester_name into actor_label from public.dcc_letter_requests where id=p_request_id;
  end if;
  insert into public.dcc_letter_request_history
    (request_id,event_type,actor_id,actor_type,actor_name,details)
  values (p_request_id,p_event,p_actor,p_actor_type,coalesce(actor_label,'Employee'),p_details);
end $$;
revoke all on function public.dcc_letter_record_event(uuid,text,uuid,text,jsonb)
  from public, anon, authenticated, service_role;

-- Protect all tables from API-side direct writes. Admin RPCs perform the state
-- transitions and record audit history in the same transaction.
alter table public.dcc_letter_admins enable row level security;
alter table public.dcc_letter_number_series enable row level security;
alter table public.dcc_letter_numbers enable row level security;
alter table public.dcc_letter_requests enable row level security;
alter table public.dcc_letter_request_history enable row level security;
revoke all on public.dcc_letter_admins, public.dcc_letter_number_series,
  public.dcc_letter_numbers, public.dcc_letter_requests, public.dcc_letter_request_history
  from public, anon, authenticated;
grant select on public.dcc_letter_number_series, public.dcc_letter_numbers,
  public.dcc_letter_requests, public.dcc_letter_request_history to authenticated;
drop policy if exists dcc_letter_series_admin_read on public.dcc_letter_number_series;
create policy dcc_letter_series_admin_read on public.dcc_letter_number_series
  for select to authenticated using ((select public.dcc_letter_is_admin()));
drop policy if exists dcc_letter_numbers_admin_read on public.dcc_letter_numbers;
create policy dcc_letter_numbers_admin_read on public.dcc_letter_numbers
  for select to authenticated using ((select public.dcc_letter_is_admin()));
drop policy if exists dcc_letter_requests_admin_read on public.dcc_letter_requests;
create policy dcc_letter_requests_admin_read on public.dcc_letter_requests
  for select to authenticated using ((select public.dcc_letter_is_admin()));
drop policy if exists dcc_letter_history_admin_read on public.dcc_letter_request_history;
create policy dcc_letter_history_admin_read on public.dcc_letter_request_history
  for select to authenticated using ((select public.dcc_letter_is_admin()));

-- Employee submission via trusted server (no login).
create or replace function public.dcc_letter_submit(
  p_requester_name text, p_department text, p_letter_type text,
  p_subject text, p_letter_date date, p_whatsapp text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  request_id uuid;
  normalized_phone text := regexp_replace(coalesce(p_whatsapp,''),'[^0-9]','','g');
begin
  if left(normalized_phone,1)='0' then normalized_phone := '62'||substr(normalized_phone,2); end if;
  if p_letter_date is null or extract(year from p_letter_date) not between 2000 and 2199
     or normalized_phone !~ '^[1-9][0-9]{7,14}$' then
    raise exception 'Valid letter date and WhatsApp number are required' using errcode='22023';
  end if;
  -- Length and null constraints are enforced by the database as well.
  insert into public.dcc_letter_requests(requester_name,department,letter_type,subject,letter_date,whatsapp)
  values (btrim(p_requester_name),btrim(p_department),btrim(p_letter_type),btrim(p_subject),p_letter_date,normalized_phone)
  returning id into request_id;
  perform public.dcc_letter_record_event(request_id,'Submitted',null,'employee');
  return request_id;
end $$;
revoke all on function public.dcc_letter_submit(text,text,text,text,date,text) from public, anon, authenticated;
grant execute on function public.dcc_letter_submit(text,text,text,text,date,text) to service_role;

-- Reserve the lowest available (returned) number in the matching year.
-- Lock order: request row, then its year/series row. Every allocating/releasing
-- admin serializes on this same row, so simultaneous approval cannot allocate
-- the same number. The unique indexes provide a second database-level guard.
create or replace function public.dcc_letter_reserve(p_request_id uuid)
returns table(request_id uuid, letter_number text, return_token text, reused boolean)
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.dcc_letter_require_admin();
  req public.dcc_letter_requests%rowtype;
  series public.dcc_letter_number_series%rowtype;
  chosen public.dcc_letter_numbers%rowtype;
  allocation_year integer;
  candidate text;
  seq_value bigint;
  prior_id uuid;
  new_token text;
  attempts integer := 0;
begin
  select * into req from public.dcc_letter_requests r where r.id=p_request_id for update;
  if not found or req.status<>'Pending Approval' then
    raise exception 'Only pending requests can be reserved' using errcode='22023';
  end if;
  allocation_year := extract(year from req.letter_date)::integer;
  select * into series from public.dcc_letter_number_series s where s.series_year=allocation_year for update;
  if not found or not series.enabled then
    raise exception 'No enabled official number series for the letter year' using errcode='22023';
  end if;
  -- Never allocate a number already used in the existing Document Register.
  select n.* into chosen from public.dcc_letter_numbers n
  where n.series_year=allocation_year
    and exists (select 1 from public.dcc_letter_requests r where r.number_id=n.id and r.status='Available')
    and not exists (select 1 from public.dcc_letter_requests r where r.number_id=n.id
      and r.status in ('Reserved','Issued','Return Requested'))
    and not exists (select 1 from public.dcc_records d where d.kind='doc'
      and lower(btrim(d.payload->>'docNo'))=lower(btrim(n.letter_number)))
  order by n.sequence_no limit 1;
  if found then
    select r.id into prior_id from public.dcc_letter_requests r where r.number_id=chosen.id and r.status='Available'
      order by r.updated_at desc, r.id desc limit 1;
  else
    seq_value := series.next_sequence;
    loop
      attempts := attempts+1;
      if attempts > 10000 then raise exception 'Check the official series configuration: too many number collisions'; end if;
      candidate := series.prefix || lpad(seq_value::text, greatest(series.pad_width,length(seq_value::text)), '0') || series.suffix;
      -- A unique expression index also handles collisions between year series,
      -- even if two admins reserve different years concurrently.
      if not exists (select 1 from public.dcc_records d where d.kind='doc'
           and lower(btrim(d.payload->>'docNo'))=lower(btrim(candidate))) then
        insert into public.dcc_letter_numbers(series_year,sequence_no,letter_number)
        values (allocation_year,seq_value,candidate)
        on conflict do nothing returning * into chosen;
        if found then exit; end if;
      end if;
      seq_value := seq_value+1;
    end loop;
    update public.dcc_letter_number_series set next_sequence=seq_value+1 where series_year=allocation_year;
  end if;
  new_token := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update public.dcc_letter_requests r
    set status='Reserved',number_id=chosen.id,return_token=new_token,
        reused_from_request_id=prior_id,updated_at=clock_timestamp()
    where r.id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Reserved',actor,'admin',
    jsonb_build_object('letter_number',chosen.letter_number,'reused_from_request_id',prior_id));
  if prior_id is not null then
    perform public.dcc_letter_record_event(prior_id,'Reused',actor,'admin',
      jsonb_build_object('letter_number',chosen.letter_number,'new_request_id',p_request_id));
  end if;
  return query select p_request_id,chosen.letter_number,new_token,prior_id is not null;
end $$;
revoke all on function public.dcc_letter_reserve(uuid) from public, anon, authenticated;
grant execute on function public.dcc_letter_reserve(uuid) to authenticated;

create or replace function public.dcc_letter_issue(p_request_id uuid,p_confirm_used boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.dcc_letter_require_admin();
begin
  if p_confirm_used is distinct from true then raise exception 'Official-use confirmation required'; end if;
  update public.dcc_letter_requests set status='Issued',updated_at=clock_timestamp()
    where id=p_request_id and status='Reserved';
  if not found then raise exception 'Only reserved numbers can be issued'; end if;
  perform public.dcc_letter_record_event(p_request_id,'Issued',actor,'admin');
end $$;
revoke all on function public.dcc_letter_issue(uuid,boolean) from public, anon, authenticated;
grant execute on function public.dcc_letter_issue(uuid,boolean) to authenticated;

-- Employee return link: an unguessable reservation token + request ID is
-- required, and the trusted server validates/throttles the public request.
create or replace function public.dcc_letter_request_return(
  p_request_id uuid,p_return_token text,p_reason text,p_confirm_unused boolean
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_confirm_unused is distinct from true or coalesce(char_length(btrim(p_reason)),0) not between 1 and 400 then
    raise exception 'Return reason and non-use confirmation required' using errcode='22023';
  end if;
  update public.dcc_letter_requests
    set status='Return Requested',return_reason=btrim(p_reason),
        return_unused_confirmed=true,updated_at=clock_timestamp()
    where id=p_request_id and status='Reserved' and return_token=p_return_token;
  -- Generic message avoids exposing whether a request or token exists.
  if not found then raise exception 'Return link is invalid or not eligible' using errcode='22023'; end if;
  perform public.dcc_letter_record_event(p_request_id,'Return Requested',null,'employee',
    jsonb_build_object('reason',btrim(p_reason),'confirmed_unused',true));
end $$;
revoke all on function public.dcc_letter_request_return(uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.dcc_letter_request_return(uuid,text,text,boolean) to service_role;

create or replace function public.dcc_letter_release(p_request_id uuid,p_confirm_unused boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.dcc_letter_require_admin();
  req public.dcc_letter_requests%rowtype;
  number_row public.dcc_letter_numbers%rowtype;
begin
  if p_confirm_unused is distinct from true then raise exception 'Admin non-use confirmation required'; end if;
  select * into req from public.dcc_letter_requests where id=p_request_id for update;
  if not found or req.status<>'Return Requested' or not req.return_unused_confirmed then
    raise exception 'An eligible return request is required';
  end if;
  select * into strict number_row from public.dcc_letter_numbers where id=req.number_id;
  -- Same series lock as reserve: releasing and reassigning are serialized.
  perform 1 from public.dcc_letter_number_series where series_year=number_row.series_year for update;
  if exists (select 1 from public.dcc_records d where d.kind='doc'
       and lower(btrim(d.payload->>'docNo'))=lower(btrim(number_row.letter_number))) then
    raise exception 'Number already exists in the Document Register and cannot be released';
  end if;
  update public.dcc_letter_requests set status='Available',updated_at=clock_timestamp()
    where id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Released',actor,'admin',
    jsonb_build_object('letter_number',number_row.letter_number,'confirmed_unused',true));
end $$;
revoke all on function public.dcc_letter_release(uuid,boolean) from public, anon, authenticated;
grant execute on function public.dcc_letter_release(uuid,boolean) to authenticated;

create or replace function public.dcc_letter_reject(p_request_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.dcc_letter_require_admin();
begin
  if coalesce(char_length(btrim(p_reason)),0) not between 1 and 400 then raise exception 'Rejection reason required'; end if;
  update public.dcc_letter_requests set status='Rejected',rejection_reason=btrim(p_reason),updated_at=clock_timestamp()
    where id=p_request_id and status='Pending Approval';
  if not found then raise exception 'Only pending requests can be rejected'; end if;
  perform public.dcc_letter_record_event(p_request_id,'Rejected',actor,'admin',jsonb_build_object('reason',btrim(p_reason)));
end $$;
revoke all on function public.dcc_letter_reject(uuid,text) from public, anon, authenticated;
grant execute on function public.dcc_letter_reject(uuid,text) to authenticated;

create or replace function public.dcc_letter_decline_return(p_request_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.dcc_letter_require_admin();
begin
  if coalesce(char_length(btrim(p_reason)),0) not between 1 and 400 then raise exception 'Decline reason required'; end if;
  update public.dcc_letter_requests set status='Reserved',return_unused_confirmed=false,updated_at=clock_timestamp()
    where id=p_request_id and status='Return Requested';
  if not found then raise exception 'Only pending returns may be declined'; end if;
  perform public.dcc_letter_record_event(p_request_id,'Return Declined',actor,'admin',jsonb_build_object('reason',btrim(p_reason)));
end $$;
revoke all on function public.dcc_letter_decline_return(uuid,text) from public, anon, authenticated;
grant execute on function public.dcc_letter_decline_return(uuid,text) to authenticated;

-- ===== supabase/letter-requests-public.sql =====
-- Apply after letter-requests.sql, to an isolated test project first.
-- Public RPCs remain service_role-only. The Edge Function validates a challenge
-- and explicit allowlisted origin before calling them.

create table if not exists public.dcc_letter_public_rate_limits (
  bucket_hash text primary key check (bucket_hash ~ '^[a-f0-9]{64}$'),
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
create table if not exists public.dcc_letter_submission_keys (
  request_key uuid primary key,
  payload_hash text not null,
  request_id uuid unique references public.dcc_letter_requests(id),
  created_at timestamptz not null default now()
);
alter table public.dcc_letter_public_rate_limits enable row level security;
alter table public.dcc_letter_submission_keys enable row level security;
revoke all on public.dcc_letter_public_rate_limits,public.dcc_letter_submission_keys from public,anon,authenticated;

create or replace function public.dcc_letter_public_rate_check(p_bucket text,p_limit integer,p_window_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare current_attempts integer;
begin
  if p_bucket is null or p_bucket !~ '^[a-f0-9]{64}$' or p_limit is null or p_limit not between 1 and 1000
      or p_window_seconds is null or p_window_seconds not between 60 and 3600 then
    raise exception 'Invalid rate limit configuration' using errcode='22023';
  end if;
  insert into public.dcc_letter_public_rate_limits as t(bucket_hash,window_start,attempts)
  values(p_bucket,clock_timestamp(),1)
  on conflict(bucket_hash) do update
    set attempts=case when t.window_start <= clock_timestamp()-make_interval(secs=>p_window_seconds)
      then 1 else least(t.attempts::bigint+1,2147483647)::integer end,
        window_start=case when t.window_start <= clock_timestamp()-make_interval(secs=>p_window_seconds)
      then clock_timestamp() else t.window_start end
  returning attempts into current_attempts;
  return current_attempts<=p_limit;
end $$;
revoke all on function public.dcc_letter_public_rate_check(text,integer,integer) from public,anon,authenticated;
grant execute on function public.dcc_letter_public_rate_check(text,integer,integer) to service_role;

-- Idempotent employee submission: retries of the same form use a random
-- request key; conflicting payloads using the same key are rejected.
create or replace function public.dcc_letter_submit_public(
  p_request_key uuid,p_requester_name text,p_department text,p_letter_type text,
  p_subject text,p_letter_date date,p_whatsapp text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  payload_digest text;
  rec public.dcc_letter_submission_keys%rowtype;
  result_id uuid;
begin
  if p_request_key is null then raise exception 'Missing request key' using errcode='22023'; end if;
  payload_digest:=encode(sha256(convert_to(jsonb_build_array(
    p_requester_name,p_department,p_letter_type,p_subject,p_letter_date,p_whatsapp)::text,'UTF8')),'hex');
  insert into public.dcc_letter_submission_keys(request_key,payload_hash)
    values(p_request_key,payload_digest) on conflict(request_key) do nothing;
  select * into strict rec from public.dcc_letter_submission_keys where request_key=p_request_key for update;
  if rec.payload_hash<>payload_digest then
    raise exception 'Request key already used with different data' using errcode='22023';
  end if;
  if rec.request_id is not null then return rec.request_id; end if;
  result_id:=public.dcc_letter_submit(p_requester_name,p_department,p_letter_type,p_subject,p_letter_date,p_whatsapp);
  update public.dcc_letter_submission_keys set request_id=result_id where request_key=p_request_key;
  return result_id;
end $$;
revoke all on function public.dcc_letter_submit_public(uuid,text,text,text,text,date,text) from public,anon,authenticated;
grant execute on function public.dcc_letter_submit_public(uuid,text,text,text,text,date,text) to service_role;

-- An identical retry of a successful return does not create a second audit event.
create or replace function public.dcc_letter_return_public(
  p_request_id uuid,p_return_token text,p_reason text,p_confirm_unused boolean
) returns void language plpgsql security definer set search_path='' as $$
declare req public.dcc_letter_requests%rowtype;
begin
  if p_confirm_unused is distinct from true or coalesce(char_length(btrim(p_reason)),0) not between 1 and 400 then
    raise exception 'Return reason and non-use confirmation required' using errcode='22023';
  end if;
  select * into req from public.dcc_letter_requests
    where id=p_request_id and return_token=p_return_token for update;
  if not found then raise exception 'Return link is invalid or not eligible' using errcode='22023'; end if;
  if req.status='Return Requested' and req.return_unused_confirmed and req.return_reason=btrim(p_reason) then return; end if;
  perform public.dcc_letter_request_return(p_request_id,p_return_token,p_reason,p_confirm_unused);
end $$;
revoke all on function public.dcc_letter_return_public(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.dcc_letter_return_public(uuid,text,text,boolean) to service_role;

-- Authoritative admin queue metadata. Never include the return token in a
-- queue/list response; only the selected Reserved detail may reveal it.
create or replace function public.dcc_letter_admin_queue(p_offset integer default 0,p_limit integer default 500)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.dcc_letter_require_admin();
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 500 then
    raise exception 'Invalid queue page' using errcode='22023';
  end if;
  return query
    select (to_jsonb(r)-'return_token')||jsonb_build_object(
      'letter_number',n.letter_number,
      'reused_by',(select r2.id from public.dcc_letter_requests r2
        where r2.reused_from_request_id=r.id order by r2.created_at desc,r2.id desc limit 1),
      'is_available',r.status='Available' and n.id is not null
        and not exists(select 1 from public.dcc_letter_requests r2 where r2.reused_from_request_id=r.id)
        and not exists(select 1 from public.dcc_letter_requests r2 where r2.number_id=n.id
          and r2.status in ('Reserved','Issued','Return Requested'))
        and not exists(select 1 from public.dcc_records d where d.kind='doc'
          and lower(btrim(d.payload->>'docNo'))=lower(btrim(n.letter_number)))
    )
    from public.dcc_letter_requests r left join public.dcc_letter_numbers n on n.id=r.number_id
    order by r.created_at desc,r.id desc offset p_offset limit p_limit;
end $$;
revoke all on function public.dcc_letter_admin_queue(integer,integer) from public,anon,authenticated;
grant execute on function public.dcc_letter_admin_queue(integer,integer) to authenticated;

create or replace function public.dcc_letter_admin_detail(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform public.dcc_letter_require_admin();
  select (to_jsonb(r)-'return_token')||jsonb_build_object(
    'letter_number',n.letter_number,
    'return_token',case when r.status='Reserved' then r.return_token else null end,
    'reused_by',(select r2.id from public.dcc_letter_requests r2
      where r2.reused_from_request_id=r.id order by r2.created_at desc,r2.id desc limit 1),
    'is_available',r.status='Available' and n.id is not null
      and not exists(select 1 from public.dcc_letter_requests r2 where r2.reused_from_request_id=r.id)
      and not exists(select 1 from public.dcc_letter_requests r2 where r2.number_id=n.id
        and r2.status in ('Reserved','Issued','Return Requested'))
      and not exists(select 1 from public.dcc_records d where d.kind='doc'
        and lower(btrim(d.payload->>'docNo'))=lower(btrim(n.letter_number))),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.occurred_at,h.id)
      from public.dcc_letter_request_history h where h.request_id=r.id),'[]'::jsonb)
  ) into result from public.dcc_letter_requests r left join public.dcc_letter_numbers n on n.id=r.number_id
  where r.id=p_request_id;
  if result is null then raise exception 'Request not found' using errcode='22023'; end if;
  return result;
end $$;
revoke all on function public.dcc_letter_admin_detail(uuid) from public,anon,authenticated;
grant execute on function public.dcc_letter_admin_detail(uuid) to authenticated;
-- With the queue/detail RPCs available, admin clients no longer need direct
-- request/history table access (including the reservation token column).
revoke select on public.dcc_letter_requests,public.dcc_letter_request_history,
  public.dcc_letter_numbers,public.dcc_letter_number_series from authenticated;

-- ===== Explicit staging privileges (automatic grants are disabled) =====
-- Username login server reads only the username-to-user-id mapping.
-- The server's rate limit is inaccessible to browser users.
alter table public.dcc_login_rate_limits enable row level security;
grant select (user_id, username) on public.dcc_members to service_role;

-- Verify that all eleven DCC tables exist and have RLS enabled.
do $verify$
begin
  if (select count(*) from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')
        and left(c.relname,4)='dcc_' and c.relrowsecurity) <> 11 then
    raise exception 'DCC staging bootstrap verification failed: all 11 DCC tables must have RLS.';
  end if;
end
$verify$;
commit;
select 'DCC STAGING schema installed successfully (11 tables with RLS)' as result;
