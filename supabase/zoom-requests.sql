-- Additive migration. Apply to DCC STAGING only, after the letter request
-- migrations. Uses the existing request administrator allowlist and rate limiter.
-- Account labels are scheduling resources, not Zoom credentials.
begin;
create table if not exists public.dcc_zoom_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists dcc_zoom_account_label_unique on public.dcc_zoom_accounts(lower(btrim(label)));
insert into public.dcc_zoom_accounts(id,label,active) values
 ('10000000-0000-4000-8000-000000000001','Zoom Account 1',true),
 ('10000000-0000-4000-8000-000000000002','Zoom Account 2',false)
 on conflict do nothing;
create table if not exists public.dcc_zoom_requests (
  id uuid primary key,
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  submission_hash text not null,
  payload jsonb not null,
  meeting_date date not null,
  start_time time not null,
  end_time time not null check (end_time>start_time),
  status text not null default 'Pending Review' check (status in ('Pending Review','Revision Requested','Approved','Cancelled')),
  account_id uuid references public.dcc_zoom_accounts(id),
  assigned_label text,
  reason text not null default '' check (char_length(reason)<=400),
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (status <> 'Approved' or (account_id is not null and assigned_label is not null))
);
create index if not exists dcc_zoom_bookings on public.dcc_zoom_requests(account_id,meeting_date,start_time,end_time) where status='Approved';
create table if not exists public.dcc_zoom_history (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.dcc_zoom_requests(id),
  event text not null,
  actor_id uuid,
  actor_name text not null,
  detail text not null default '',
  previous_payload jsonb,
  occurred_at timestamptz not null default clock_timestamp()
);
create index if not exists dcc_zoom_history_request on public.dcc_zoom_history(request_id,id);
create table if not exists public.dcc_zoom_account_history (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.dcc_zoom_accounts(id),
  actor_id uuid not null,
  previous_settings jsonb,
  new_settings jsonb not null,
  occurred_at timestamptz not null default clock_timestamp()
);
alter table public.dcc_zoom_accounts enable row level security;
alter table public.dcc_zoom_requests enable row level security;
alter table public.dcc_zoom_history enable row level security;
alter table public.dcc_zoom_account_history enable row level security;
revoke all on public.dcc_zoom_accounts,public.dcc_zoom_requests,public.dcc_zoom_history,public.dcc_zoom_account_history from public,anon,authenticated,service_role;

-- Validate the same fields at the database boundary, not just in JavaScript.
create or replace function public.dcc_zoom_validate(p jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare k text; v text; result jsonb:='{}'::jsonb; d date; s time; e time;
begin
 if jsonb_typeof(p) is distinct from 'object' then raise exception 'Invalid meeting data' using errcode='22023'; end if;
 for k in select unnest(array['name','department','title','date','start','end','participants','translator','recording','whatsapp','notes']) loop
   if jsonb_typeof(p->k) is distinct from 'string' then raise exception 'Invalid meeting field: %',k using errcode='22023'; end if;
   v:=btrim(p->>k);
   if char_length(v)>(case k when 'name' then 100 when 'department' then 80 when 'title' then 200 when 'participants' then 400 when 'notes' then 400 else 30 end)
     or (k<>'notes' and v='') then raise exception 'Invalid meeting field: %',k using errcode='22023'; end if;
   result:=result||jsonb_build_object(k,v);
 end loop;
 if (result->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or (result->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or (result->>'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or (result->>'whatsapp') !~ '^[1-9][0-9]{7,14}$'
   or (result->>'translator') not in ('Yes','No') or (result->>'recording') not in ('Yes','No') then
   raise exception 'Invalid meeting information' using errcode='22023';
 end if;
 d:=(result->>'date')::date;s:=(result->>'start')::time;e:=(result->>'end')::time;
 if d not between (statement_timestamp() at time zone 'Asia/Jakarta')::date and date '2199-12-31' or e<=s then
   raise exception 'Invalid meeting schedule' using errcode='22023';
 end if;
 return result;
end $$;
-- Public clients generate a random UUID and a separate 256-bit secret.
-- Only the secret hash is stored. An ID alone grants no access.
create or replace function public.dcc_zoom_token_hash(p_token text)
returns text language sql immutable strict set search_path='' as $$
 select encode(sha256(convert_to(p_token,'UTF8')),'hex')
$$;
create or replace function public.dcc_zoom_read(p_id uuid,p_admin boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select (to_jsonb(r)-'token_hash'-'submission_hash')||jsonb_build_object('history',coalesce((
   select jsonb_agg(case when p_admin then to_jsonb(h) else to_jsonb(h)-'actor_id'-'previous_payload' end order by h.id)
   from public.dcc_zoom_history h where h.request_id=r.id),'[]'::jsonb))
 from public.dcc_zoom_requests r where r.id=p_id
$$;
create or replace function public.dcc_zoom_submit(p_id uuid,p_token text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v jsonb; digest text; r public.dcc_zoom_requests%rowtype; inserted integer;
begin
 if p_id is null or p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request reference' using errcode='22023'; end if;
 -- Check identical retries before date validation so a lost response can be
 -- recovered later, even after the requested date has passed.
 digest:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 select * into r from public.dcc_zoom_requests where id=p_id;
 if found then
   if r.token_hash<>public.dcc_zoom_token_hash(p_token) or r.submission_hash is distinct from digest then raise exception 'Invalid request reference' using errcode='22023'; end if;
   return public.dcc_zoom_read(p_id,false);
 end if;
 v:=public.dcc_zoom_validate(p_payload);
 insert into public.dcc_zoom_requests(id,token_hash,submission_hash,payload,meeting_date,start_time,end_time)
 values(p_id,public.dcc_zoom_token_hash(p_token),digest,v,(v->>'date')::date,(v->>'start')::time,(v->>'end')::time)
 on conflict(id) do nothing;
 get diagnostics inserted=row_count;
 if inserted=1 then
   insert into public.dcc_zoom_history(request_id,event,actor_name) values(p_id,'Submitted',v->>'name');
 else
   select * into strict r from public.dcc_zoom_requests where id=p_id;
   if r.token_hash<>public.dcc_zoom_token_hash(p_token) or r.submission_hash is distinct from digest then raise exception 'Invalid request reference' using errcode='22023'; end if;
 end if;
 return public.dcc_zoom_read(p_id,false);
end $$;
create or replace function public.dcc_zoom_status(p_id uuid,p_token text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' or not exists(select 1 from public.dcc_zoom_requests where id=p_id and token_hash=public.dcc_zoom_token_hash(p_token)) then
   raise exception 'Invalid request reference' using errcode='22023';
 end if;
 return public.dcc_zoom_read(p_id,false);
end $$;
create or replace function public.dcc_zoom_resubmit(p_id uuid,p_token text,p_version integer,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.dcc_zoom_requests%rowtype; v jsonb;
begin
 select * into r from public.dcc_zoom_requests where id=p_id and token_hash=public.dcc_zoom_token_hash(p_token) for update;
 if not found or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request reference' using errcode='22023'; end if;
 if r.version is distinct from p_version or r.status<>'Revision Requested' then raise exception 'Request has changed; refresh before resubmitting' using errcode='22023'; end if;
 v:=public.dcc_zoom_validate(p_payload);
 update public.dcc_zoom_requests set payload=v,meeting_date=(v->>'date')::date,start_time=(v->>'start')::time,end_time=(v->>'end')::time,status='Pending Review',reason='',version=version+1,updated_at=clock_timestamp() where id=p_id;
 insert into public.dcc_zoom_history(request_id,event,actor_name,previous_payload) values(p_id,'Resubmitted',v->>'name',r.payload);
 return public.dcc_zoom_read(p_id,false);
end $$;
create or replace function public.dcc_zoom_admin_queue(p_offset integer default 0,p_limit integer default 100)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.dcc_letter_require_admin();
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 500 then raise exception 'Invalid queue page' using errcode='22023'; end if;
 return query select to_jsonb(r)-'token_hash'-'submission_hash' from public.dcc_zoom_requests r order by created_at desc,id desc offset p_offset limit p_limit;
end $$;
create or replace function public.dcc_zoom_admin_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.dcc_letter_require_admin();
 return public.dcc_zoom_read(p_id,true);
end $$;
create or replace function public.dcc_zoom_accounts_list()
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.dcc_letter_require_admin();
 return query select to_jsonb(a) from public.dcc_zoom_accounts a order by a.created_at,a.id;
end $$;
-- Shared transaction lock serializes host administration and approval/cancel.
-- All API roles have no direct table writes. Adjacent meetings are allowed.
create or replace function public.dcc_zoom_account_save(p_id uuid,p_label text,p_active boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; old public.dcc_zoom_accounts%rowtype; a public.dcc_zoom_accounts%rowtype;
begin
 actor:=public.dcc_letter_require_admin();
 if coalesce(char_length(btrim(p_label)),0) not between 1 and 80 or p_active is null then raise exception 'Invalid account settings' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(612603,1);
 if p_id is null then
   insert into public.dcc_zoom_accounts(label,active) values(btrim(p_label),p_active) returning * into a;
 else
   select * into old from public.dcc_zoom_accounts where id=p_id;
   if not found then raise exception 'Account not found' using errcode='22023'; end if;
   update public.dcc_zoom_accounts set label=btrim(p_label),active=p_active where id=p_id returning * into a;
 end if;
 insert into public.dcc_zoom_account_history(account_id,actor_id,previous_settings,new_settings) values(a.id,actor,case when p_id is null then null else to_jsonb(old) end,to_jsonb(a));
 return to_jsonb(a);
end $$;
create or replace function public.dcc_zoom_admin_action(p_id uuid,p_version integer,p_action text,p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; actor_label text; r public.dcc_zoom_requests%rowtype; a public.dcc_zoom_accounts%rowtype; next_status text; note text:=btrim(coalesce(p_reason,''));
begin
 actor:=public.dcc_letter_require_admin();
 select display_name into actor_label from public.dcc_members where user_id=actor;
 perform pg_advisory_xact_lock(612603,1);
 select * into r from public.dcc_zoom_requests where id=p_id for update;
 if not found or r.version is distinct from p_version then raise exception 'Request has changed; refresh the queue' using errcode='22023'; end if;
 if p_action='approve' then
   if r.status<>'Pending Review' or (r.meeting_date+r.start_time)<=(clock_timestamp() at time zone 'Asia/Jakarta') then raise exception 'Only pending future meetings can be approved' using errcode='22023'; end if;
   select * into a from public.dcc_zoom_accounts acc where acc.active and not exists(
     select 1 from public.dcc_zoom_requests m where m.status='Approved' and m.account_id=acc.id
     and m.meeting_date=r.meeting_date and m.start_time<r.end_time and r.start_time<m.end_time)
   order by acc.created_at,acc.id limit 1;
   if not found then raise exception 'No active Zoom account is free for this schedule' using errcode='22023'; end if;
   next_status:='Approved';note:='';
 elsif p_action='revise' then
   if r.status<>'Pending Review' then raise exception 'Only pending requests can be revised' using errcode='22023'; end if;
   next_status:='Revision Requested';
 elsif p_action='cancel' then
   if r.status='Cancelled' then raise exception 'Request already cancelled' using errcode='22023'; end if;
   next_status:='Cancelled';
 else raise exception 'Unknown meeting action' using errcode='22023'; end if;
 if p_action<>'approve' and char_length(note) not between 1 and 400 then raise exception 'Reason required' using errcode='22023'; end if;
 update public.dcc_zoom_requests set status=next_status,reason=note,account_id=coalesce(a.id,r.account_id),assigned_label=coalesce(a.label,r.assigned_label),version=version+1,updated_at=clock_timestamp() where id=p_id;
 insert into public.dcc_zoom_history(request_id,event,actor_id,actor_name,detail)
 values(p_id,next_status,actor,actor_label,case when p_action='approve' then a.label else note end);
 return public.dcc_zoom_read(p_id,true);
end $$;
-- Explicitly restrict every function (including internal helper functions).
revoke all on function public.dcc_zoom_validate(jsonb),public.dcc_zoom_token_hash(text),public.dcc_zoom_read(uuid,boolean),public.dcc_zoom_submit(uuid,text,jsonb),public.dcc_zoom_status(uuid,text),public.dcc_zoom_resubmit(uuid,text,integer,jsonb),public.dcc_zoom_admin_queue(integer,integer),public.dcc_zoom_admin_detail(uuid),public.dcc_zoom_accounts_list(),public.dcc_zoom_account_save(uuid,text,boolean),public.dcc_zoom_admin_action(uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dcc_zoom_submit(uuid,text,jsonb),public.dcc_zoom_status(uuid,text),public.dcc_zoom_resubmit(uuid,text,integer,jsonb) to service_role;
grant execute on function public.dcc_zoom_admin_queue(integer,integer),public.dcc_zoom_admin_detail(uuid),public.dcc_zoom_accounts_list(),public.dcc_zoom_account_save(uuid,text,boolean),public.dcc_zoom_admin_action(uuid,integer,text,text) to authenticated;
commit;
select 'DCC STAGING Zoom schema installed (1 active account on first install)' as result;
