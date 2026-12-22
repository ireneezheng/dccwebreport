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

-- Invitation is admin-only. Prevent accidentally registering a third DCC member.
create or replace function public.dcc_limit_members()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(91282721);
  if (select count(*) from public.dcc_members) >= 2 then
    raise exception 'DCC currently supports two members. Remove an old member before inviting another.';
  end if;
  return new;
end $$;
drop trigger if exists dcc_limit_members_insert on public.dcc_members;
create trigger dcc_limit_members_insert
before insert on public.dcc_members
for each row execute function public.dcc_limit_members();

create table if not exists public.dcc_records (
  id text primary key,
  kind text not null check (kind in ('doc', 'act', 'imp')),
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

-- In Supabase Dashboard > Authentication > Users, create/invite exactly two users.
-- After that, insert their UUIDs into the allowlist:
-- insert into public.dcc_members (user_id,display_name) values
-- ('FIRST_AUTH_USER_UUID','Account One'),
-- ('SECOND_AUTH_USER_UUID','Account Two');

-- Private Realtime Presence channel security.
-- See Supabase Realtime Authorization docs. Only the two allowlisted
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


-- When upgrading an existing database, re-run this constraint migration.
-- Improvement Reports use kind='imp', preserving the same member permissions,
-- version checks, attribution and server audit as documents/activities.
