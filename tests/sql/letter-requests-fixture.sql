-- Run ONLY on a disposable, empty PostgreSQL 15+ database as a superuser.
-- A minimal stand-in for the existing Supabase auth and DCC schema;
-- this file is not a production migration.
\set ON_ERROR_STOP on

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table public.dcc_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null
);
create table public.dcc_records (id text primary key,kind text not null,payload jsonb not null);
