-- Disposable PostgreSQL only. Minimal Supabase stand-ins; no real auth data.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to anon,authenticated,service_role;
grant execute on function auth.uid() to anon,authenticated,service_role;
create schema realtime;
create table realtime.messages(id bigint generated always as identity,extension text not null);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$
 select nullif(current_setting('request.realtime.topic',true),'')
$$;
grant usage on schema realtime to authenticated;
grant execute on function realtime.topic() to authenticated;
grant select,insert on realtime.messages to authenticated;
grant usage on sequence realtime.messages_id_seq to authenticated;
create publication supabase_realtime;
