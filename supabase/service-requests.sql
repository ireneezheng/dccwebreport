-- Run after schema.sql; no dependency on Letter or Zoom request migrations.
-- No public table access. Service role is restricted to the guarded gateway RPCs.
begin;
set local lock_timeout = '5s';

-- Fail before making changes if the shared register is not ready.
do $$ begin
 if to_regclass('public.dcc_members') is null or to_regclass('public.dcc_records') is null
    or to_regprocedure('public.dcc_is_member()') is null
    or to_regclass('public.dcc_unique_document_number') is null
    or not exists(select 1 from pg_trigger where tgrelid=to_regclass('public.dcc_records') and tgname='dcc_stamp_record_write' and tgenabled in ('O','A'))
    or 2<>(select count(*) from pg_class where oid in (to_regclass('public.dcc_members'),to_regclass('public.dcc_records')) and relrowsecurity)
 then raise exception 'DCC workspace prerequisites are incomplete; run the read-only preflight and review schema.sql first'; end if;
end $$;

-- Services has its own explicit administrator allowlist. Workspace membership
-- alone never grants request management. No accounts are automatically added.
create table if not exists public.dcc_service_admins (
 user_id uuid primary key references public.dcc_members(user_id) on delete cascade,
 added_at timestamptz not null default now()
);
alter table public.dcc_service_admins enable row level security;
revoke all on public.dcc_service_admins from public,anon,authenticated,service_role;
create or replace function public.dcc_service_require_admin()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
 if actor is null or not exists(select 1 from public.dcc_service_admins a join public.dcc_members m on m.user_id=a.user_id where a.user_id=actor) then
  raise exception 'DCC service request administrator access required' using errcode='42501';
 end if;
 return actor;
end $$;
revoke all on function public.dcc_service_require_admin() from public,anon,authenticated,service_role;

-- Separate, server-only rate buckets: no changes to Letter/Zoom throttling.
create table if not exists public.dcc_service_public_rate_limits (
 bucket_hash text primary key check(bucket_hash ~ '^[a-f0-9]{64}$'),
 window_start timestamptz not null,
 attempts integer not null check(attempts>0)
);
alter table public.dcc_service_public_rate_limits enable row level security;
revoke all on public.dcc_service_public_rate_limits from public,anon,authenticated,service_role;
create or replace function public.dcc_service_public_rate_check(p_bucket text,p_limit integer,p_window_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare current_attempts integer;
begin
 if p_bucket is null or p_bucket !~ '^[a-f0-9]{64}$' or p_limit is null or p_limit not between 1 and 1000
    or p_window_seconds is null or p_window_seconds not between 60 and 3600 then
  raise exception 'Invalid rate limit configuration' using errcode='22023';
 end if;
 insert into public.dcc_service_public_rate_limits as t(bucket_hash,window_start,attempts)
 values(p_bucket,clock_timestamp(),1)
 on conflict(bucket_hash) do update
 set attempts=case when t.window_start <= clock_timestamp()-make_interval(secs=>p_window_seconds)
    then 1 else least(t.attempts::bigint+1,2147483647)::integer end,
     window_start=case when t.window_start <= clock_timestamp()-make_interval(secs=>p_window_seconds)
    then clock_timestamp() else t.window_start end
 returning attempts into current_attempts;
 return current_attempts<=p_limit;
end $$;
revoke all on function public.dcc_service_public_rate_check(text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.dcc_service_public_rate_check(text,integer,integer) to service_role;

create table if not exists public.dcc_service_requests(
 id uuid primary key default gen_random_uuid(),
 request_key uuid not null unique, token_hash text not null, initial_hash text not null,
 service_type text not null check(service_type in ('trans-out','trans-in','contract','ncr','memo','mom','moc','mou','fs')),
 requester_name text not null, department text not null, fields jsonb not null,
 status text not null default 'Pending Approval' check(status in ('Pending Approval','In Progress','Revision Requested','Cancelled','Completed')),
 version integer not null default 1, note text not null default '',
 mdl_record_id text unique, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 completed_at timestamptz, completed_by uuid references auth.users(id),
 check((status='Completed')=(mdl_record_id is not null))
);
-- Expand the known existing constraint without rewriting requests.
alter table public.dcc_service_requests drop constraint if exists dcc_service_requests_service_type_check;
alter table public.dcc_service_requests add constraint dcc_service_requests_service_type_check
 check(service_type in ('trans-out','trans-in','contract','ncr','memo','mom','moc','mou','fs'));
create table if not exists public.dcc_service_request_history(
 id bigint generated always as identity primary key, request_id uuid not null references public.dcc_service_requests(id),
 event text not null, actor uuid references auth.users(id), note text not null default '', occurred_at timestamptz not null default now()
);
create index if not exists dcc_service_requests_queue_idx on public.dcc_service_requests(created_at desc,id desc);
create index if not exists dcc_service_history_idx on public.dcc_service_request_history(request_id,id);
alter table public.dcc_service_requests enable row level security;
alter table public.dcc_service_request_history enable row level security;
revoke all on public.dcc_service_requests,public.dcc_service_request_history from public,anon,authenticated,service_role;

-- NCR official numbers: one permanent allocation per request and one serial
-- per document year across all departments/vendors/months. Cancelled numbers
-- remain in this ledger. The year lock also protects concurrent MDL imports.
create table if not exists public.dcc_ncr_number_allocations (
 request_id uuid primary key references public.dcc_service_requests(id),
 issue_year integer not null check(issue_year between 2000 and 2199),
 serial integer not null check(serial between 1 and 9999),
 document_number text not null unique,
 created_at timestamptz not null default now(),
 unique(issue_year,serial)
);
alter table public.dcc_ncr_number_allocations enable row level security;
revoke all on public.dcc_ncr_number_allocations from public,anon,authenticated,service_role;

create or replace function public.dcc_ncr_allocate(p_request uuid,p_date date,p_codes jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare yr integer:=extract(year from p_date)::integer; seq integer; existing text; dep text; vendor text; number text;
begin
 select document_number into existing from public.dcc_ncr_number_allocations where request_id=p_request;
 if found then return existing; end if;
 if yr is null or yr not between 2000 and 2199 or jsonb_typeof(p_codes) is distinct from 'object' then raise exception 'NCR approval requires Department code and Vendor code' using errcode='22023'; end if;
 dep:=upper(btrim(p_codes->>'departmentCode')); vendor:=upper(btrim(p_codes->>'vendorCode'));
 if coalesce(dep,'') !~ '^[A-Z0-9]{1,20}$' or coalesce(vendor,'') !~ '^[A-Z0-9]{1,20}$' then raise exception 'Enter valid Department and Vendor codes (1–20 letters/numbers)' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(824065,yr);
 -- Past MDL/manual numbers and previously recorded request numbers seed the
 -- annual high-water mark; a gap is never filled by the allocator.
 select greatest(
  coalesce((select max(serial) from public.dcc_ncr_number_allocations where issue_year=yr),0),
  coalesce((select max(right(n,4)::integer) from (
   select upper(btrim(payload->>'docNo')) n from public.dcc_records where kind='doc'
   union all select upper(btrim(fields->>'docNo')) from public.dcc_service_requests where service_type='ncr'
  ) old_numbers where n ~ ('^SLK-KTG1-ST-NCR-[A-Z0-9]+-[A-Z0-9]+-(0[1-9]|1[0-2])'||yr::text||'-[0-9]{4}$')),0)
 )+1 into seq;
 if seq>9999 then raise exception 'NCR annual number range exhausted; contact DCC administrator' using errcode='22023'; end if;
 number:='SLK-KTG1-ST-NCR-'||dep||'-'||vendor||'-'||to_char(p_date,'MMYYYY')||'-'||lpad(seq::text,4,'0');
 insert into public.dcc_ncr_number_allocations(request_id,issue_year,serial,document_number) values(p_request,yr,seq,number);
 return number;
end $$;
revoke all on function public.dcc_ncr_allocate(uuid,date,jsonb) from public,anon,authenticated,service_role;

-- FS has its own annual sequence and format from the FS Excel register.
create table if not exists public.dcc_fs_number_allocations (
 request_id uuid primary key references public.dcc_service_requests(id),
 issue_year integer not null check(issue_year between 2000 and 2199),
 serial integer not null check(serial between 1 and 999),
 document_number text not null unique,
 created_at timestamptz not null default now(),
 unique(issue_year,serial)
);
alter table public.dcc_fs_number_allocations enable row level security;
revoke all on public.dcc_fs_number_allocations from public,anon,authenticated,service_role;
create or replace function public.dcc_fs_allocate(p_request uuid,p_date date)
returns text language plpgsql security definer set search_path='' as $$
declare yr integer:=extract(year from p_date)::integer; seq integer; existing text; number text;
begin
 select document_number into existing from public.dcc_fs_number_allocations where request_id=p_request;
 if found then return existing; end if;
 if yr is null or yr not between 2000 and 2199 then raise exception 'Invalid FS document year' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(824066,yr);
 select greatest(
  coalesce((select max(serial) from public.dcc_fs_number_allocations where issue_year=yr),0),
  coalesce((select max(right(n,3)::integer) from (
   select upper(btrim(payload->>'docNo')) n from public.dcc_records where kind='doc'
   union all select upper(btrim(fields->>'docNo')) from public.dcc_service_requests where service_type='fs'
  ) old_numbers where n ~ ('^SLK-KTG1-FS-'||yr::text||'-[0-9]{3}$')),0)
 )+1 into seq;
 if seq>999 then raise exception 'FS annual number range exhausted; contact DCC administrator' using errcode='22023'; end if;
 number:='SLK-KTG1-FS-'||yr::text||'-'||lpad(seq::text,3,'0');
 insert into public.dcc_fs_number_allocations(request_id,issue_year,serial,document_number) values(p_request,yr,seq,number);
 return number;
end $$;
revoke all on function public.dcc_fs_allocate(uuid,date) from public,anon,authenticated,service_role;

-- Generated from the eight Word-derived definitions plus the FS workbook register.
create or replace function public.dcc_service_manifest()
returns jsonb language sql immutable set search_path='' as $$
 select $manifest${"trans-out":{"required":["docNo","to","registered","attachmentQuantity","relatedDocumentNo","title"],"keys":["docNo","to","registered","attachmentQuantity","relatedDocumentNo","title","attachment","purpose","attentionTo","bookNo","volumeNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-DT-ST-[A-Z0-9]+-\\d{4}-\\d{4}$"},"trans-in":{"required":["docNo","from","registered","attachmentQuantity","relatedDocumentNo","title"],"keys":["docNo","from","registered","attachmentQuantity","relatedDocumentNo","title","attachment","purpose","attentionTo","returnDate","receivedBy","mdlStatus","bookNo","volumeNo","remarks"],"dates":["registered","returnDate"],"pattern":null},"contract":{"required":["company","registered","title","docNo","endDate"],"keys":["company","registered","title","docNo","endDate","addendum1","addendum2","addendum3","addendum4","remarks"],"dates":["registered","endDate"],"pattern":null},"ncr":{"required":["docNo","registered","title","owner"],"keys":["docNo","registered","title","owner","hardCopy","rackNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-ST-NCR-[A-Z0-9]+-[A-Z0-9]+-(0[1-9]|1[0-2])\\d{4}-\\d{4}$"},"memo":{"required":["docNo","registered","title","participant","owner"],"keys":["docNo","registered","title","participant","owner","hardCopy","rackNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-ST-MEMO-[A-Z0-9]+-INT-\\d{4}-\\d{4}$"},"mom":{"required":["docNo","registered","title","participant","owner"],"keys":["docNo","registered","title","participant","owner","hardCopy","rackNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-MOM-(INT|EXT)-[A-Z0-9]+-\\d{4}-\\d{3}$"},"moc":{"required":["docNo","registered","title","owner"],"keys":["docNo","registered","title","owner","hardCopy","rackNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-GEN-ST-MOC-[A-Z0-9]+-\\d{4}-(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)-\\d{3}$"},"mou":{"required":["docNo","to","registered","title","owner"],"keys":["docNo","to","registered","title","owner"],"dates":["registered"],"pattern":null},"fs":{"required":["docNo","registered","title","owner"],"keys":["docNo","registered","title","owner","hardCopy","rackNo","remarks"],"dates":["registered"],"pattern":"^SLK-KTG1-FS-\\d{4}-\\d{3}$"}}$manifest$::jsonb
$$;
create or replace function public.dcc_service_validate(p_type text,p_fields jsonb,p_complete boolean)
returns jsonb language plpgsql immutable set search_path='' as $$
declare spec jsonb:=public.dcc_service_manifest()->p_type; k text; v text; result jsonb:='{}'; issue date; n text; pattern text;
begin
 if spec is null or jsonb_typeof(p_fields) is distinct from 'object' or octet_length(p_fields::text)>12000 then raise exception 'Invalid service or fields' using errcode='22023'; end if;
 for k,v in select key,value from jsonb_each_text(p_fields) loop
  if not (spec->'keys' ? k) or jsonb_typeof(p_fields->k) is distinct from 'string' or char_length(v)>1000 then raise exception 'Invalid field: %',k using errcode='22023'; end if;
  v:=btrim(v);
  if v<>'' and spec->'dates' ? k then
   if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v::date::text<>v or substring(v,1,4)::int not between 2000 and 2199 then raise exception 'Invalid date: %',k using errcode='22023'; end if;
  end if;
  result:=result||jsonb_build_object(k,v);
 end loop;
 for k in select jsonb_array_elements_text(case when p_complete then spec->'required' when p_type in ('ncr','fs') then '["registered","title","owner"]'::jsonb else '["title","registered"]'::jsonb end) loop
  if coalesce(result->>k,'')='' then raise exception 'Required field missing: %',k using errcode='22023'; end if;
 end loop;
 if coalesce(result->>'endDate','')<>'' and (result->>'endDate')::date < (result->>'registered')::date then raise exception 'Contract end date precedes start date' using errcode='22023'; end if;
 if p_complete then
  issue:=(result->>'registered')::date; n:=result->>'docNo'; pattern:=spec->>'pattern';
  if pattern is not null and n !~ pattern then raise exception 'Invalid document number format' using errcode='22023'; end if;
  if p_type in ('trans-out','memo','mom','fs') and split_part(n,'-',-2)<>to_char(issue,'YYYY') then raise exception 'Number year does not match date' using errcode='22023'; end if;
  if p_type='ncr' and split_part(n,'-',-2)<>to_char(issue,'MMYYYY') then raise exception 'Number month/year does not match date' using errcode='22023'; end if;
  if p_type='moc' and (split_part(n,'-',-3)<>to_char(issue,'YYYY') or split_part(n,'-',-2)<>trim(to_char(issue,'RM'))) then raise exception 'Number year/Roman month does not match date' using errcode='22023'; end if;
 end if;
 return result;
end $$;
create or replace function public.dcc_service_submit(p_key uuid,p_token text,p_type text,p_name text,p_department text,p_fields jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare cleaned jsonb; h text; t text; r public.dcc_service_requests%rowtype;
begin
 if p_key is null or p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request information' using errcode='22023'; end if;
 cleaned:=public.dcc_service_validate(p_type,p_fields,false);
 if p_type in ('ncr','fs') then
  if exists(select 1 from jsonb_object_keys(cleaned) k where k not in ('registered','title','owner')) or char_length(cleaned->>'owner')>100 then raise exception 'Employee fields are limited to Date, Document Subject and Prepared By' using errcode='22023'; end if;
  p_name:=cleaned->>'owner'; p_department:='';
 elsif coalesce(char_length(btrim(p_name)),0) not between 1 and 100 or coalesce(char_length(btrim(p_department)),0) not between 1 and 80 then
  raise exception 'Invalid request information' using errcode='22023';
 end if;
 h:=encode(sha256(convert_to(jsonb_build_array(p_type,btrim(p_name),btrim(p_department),cleaned)::text,'UTF8')),'hex'); t:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 insert into public.dcc_service_requests(request_key,token_hash,initial_hash,service_type,requester_name,department,fields)
 values(p_key,t,h,p_type,btrim(p_name),btrim(p_department),cleaned) on conflict(request_key) do nothing returning * into r;
 if found then insert into public.dcc_service_request_history(request_id,event) values(r.id,'Submitted'); return r.id; end if;
 select * into strict r from public.dcc_service_requests where request_key=p_key;
 if r.initial_hash<>h or r.token_hash<>t then raise exception 'Request key already used' using errcode='22023'; end if;
 return r.id;
end $$;
create or replace function public.dcc_service_employee(p_id uuid,p_token text,p_action text,p_fields jsonb default null,p_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.dcc_service_requests%rowtype; cleaned jsonb; assigned text;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request reference or code' using errcode='22023'; end if;
 select * into r from public.dcc_service_requests where id=p_id and token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
 if not found then raise exception 'Invalid request reference or code' using errcode='22023'; end if;
 select coalesce((select document_number from public.dcc_ncr_number_allocations where request_id=r.id),(select document_number from public.dcc_fs_number_allocations where request_id=r.id)) into assigned;
 if p_action='revise' then
  if r.status<>'Revision Requested' or r.version is distinct from p_version then raise exception 'Request changed; check status again' using errcode='22023'; end if;
  cleaned:=public.dcc_service_validate(r.service_type,p_fields,false);
  if r.service_type in ('ncr','fs') then
   if exists(select 1 from jsonb_object_keys(cleaned) k where k not in ('registered','title','owner')) or char_length(cleaned->>'owner')>100 then raise exception 'Employee fields are limited to Date, Document Subject and Prepared By' using errcode='22023'; end if;
   if r.service_type='ncr' and assigned is not null and to_char((cleaned->>'registered')::date,'MMYYYY')<>split_part(assigned,'-',7) then raise exception 'The assigned NCR number fixes its month/year; contact DCC for a new request' using errcode='22023'; end if;
   if r.service_type='fs' and assigned is not null and to_char((cleaned->>'registered')::date,'YYYY')<>split_part(assigned,'-',4) then raise exception 'The assigned FS number fixes its year; contact DCC for a new request' using errcode='22023'; end if;
   -- Preserve legacy/internal numbered fields instead of erasing them on revision.
   cleaned:=r.fields||cleaned;
  end if;
  update public.dcc_service_requests set fields=cleaned,status='Pending Approval',version=version+1,updated_at=now(),note='' where id=r.id returning * into r;
  insert into public.dcc_service_request_history(request_id,event) values(r.id,'Resubmitted');
 elsif p_action<>'status' then raise exception 'Unknown action' using errcode='22023'; end if;
 return jsonb_build_object('id',r.id,'service_type',r.service_type,'status',r.status,'fields',r.fields,'document_number',coalesce(assigned,case when r.service_type in ('ncr','fs') and r.status='Completed' then r.fields->>'docNo' end),'version',r.version,'note',r.note,'created_at',r.created_at,'updated_at',r.updated_at);
end $$;
create or replace function public.dcc_service_admin_queue(p_offset integer default 0,p_limit integer default 200)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.dcc_service_require_admin();
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid page' using errcode='22023'; end if;
 return query select (to_jsonb(r)-'token_hash'-'initial_hash'-'request_key')||jsonb_build_object('document_number',coalesce((select a.document_number from public.dcc_ncr_number_allocations a where a.request_id=r.id),(select a.document_number from public.dcc_fs_number_allocations a where a.request_id=r.id),case when r.service_type in ('ncr','fs') and r.status='Completed' then r.fields->>'docNo' end),'history',coalesce((select jsonb_agg(jsonb_build_object('event',h.event,'note',h.note,'actor',m.display_name,'at',h.occurred_at) order by h.id) from public.dcc_service_request_history h left join public.dcc_members m on m.user_id=h.actor where h.request_id=r.id),'[]'::jsonb)) from public.dcc_service_requests r order by r.created_at desc,r.id desc offset p_offset limit p_limit;
end $$;
create or replace function public.dcc_service_admin_action(p_id uuid,p_version integer,p_action text,p_note text default '',p_fields jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.dcc_service_require_admin(); r public.dcc_service_requests%rowtype; next_status text; cleaned jsonb; record_id text; payload jsonb; assigned text; allocated_now boolean:=false;
begin
 select * into r from public.dcc_service_requests where id=p_id for update;
 if not found then raise exception 'Request not found' using errcode='22023'; end if;
 select coalesce((select document_number from public.dcc_ncr_number_allocations where request_id=r.id),(select document_number from public.dcc_fs_number_allocations where request_id=r.id)) into assigned;
 -- Retry after a committed completion is safe. Never insert a second MDL row.
 if r.status='Completed' and p_action='complete' then return jsonb_build_object('id',r.id,'status',r.status,'mdl_record_id',r.mdl_record_id); end if;
 if r.version is distinct from p_version then raise exception 'Request changed; refresh and try again' using errcode='40001'; end if;
 if char_length(coalesce(p_note,''))>1000 then raise exception 'Note is too long' using errcode='22023'; end if;
 case p_action
 when 'accept' then
  if r.status<>'Pending Approval' then raise exception 'Cannot accept this status'; end if; next_status:='In Progress';
  if r.service_type='ncr' and assigned is null then assigned:=public.dcc_ncr_allocate(r.id,(r.fields->>'registered')::date,p_fields); allocated_now:=true; end if;
  if r.service_type='fs' and assigned is null then assigned:=public.dcc_fs_allocate(r.id,(r.fields->>'registered')::date); allocated_now:=true; end if;
 when 'allocate_ncr' then
  if r.service_type<>'ncr' or r.status<>'In Progress' or assigned is not null then raise exception 'An unnumbered in-progress NCR is required' using errcode='22023'; end if;
  assigned:=public.dcc_ncr_allocate(r.id,(r.fields->>'registered')::date,p_fields); allocated_now:=true; next_status:='In Progress';
 when 'allocate_fs' then
  if r.service_type<>'fs' or r.status<>'In Progress' or assigned is not null then raise exception 'An unnumbered in-progress FS is required' using errcode='22023'; end if;
  assigned:=public.dcc_fs_allocate(r.id,(r.fields->>'registered')::date); allocated_now:=true; next_status:='In Progress';
 when 'revise' then if r.status not in ('Pending Approval','In Progress') or coalesce(btrim(p_note),'')='' then raise exception 'Revision requires a note and open request'; end if; next_status:='Revision Requested';
 when 'cancel' then if r.status not in ('Pending Approval','In Progress','Revision Requested') or coalesce(btrim(p_note),'')='' then raise exception 'Cancellation requires a note and open request'; end if; next_status:='Cancelled';
 when 'complete' then
  if r.status<>'In Progress' then raise exception 'Accept this request before completion'; end if;
  if r.service_type in ('ncr','fs') and (assigned is null or p_fields->>'docNo' is distinct from assigned) then raise exception 'Use the automatically allocated document number' using errcode='22023'; end if;
  cleaned:=public.dcc_service_validate(r.service_type,p_fields,true); next_status:='Completed'; record_id:='service-request-'||r.id::text;
 else raise exception 'Unknown action' using errcode='22023'; end case;
 if p_action='complete' then
  update public.dcc_service_requests set fields=cleaned,status=next_status,version=version+1,note=coalesce(btrim(p_note),''),updated_at=now(),completed_at=now(),completed_by=actor,mdl_record_id=record_id where id=r.id;
  payload:=cleaned||jsonb_build_object('id',record_id,'serviceType',r.service_type,'serviceRequestId',r.id,'category',case when r.service_type='contract' then 'Contract / Agreement' else 'Other' end,'direction',case when r.service_type='trans-in' then 'Incoming' when r.service_type='trans-out' then 'Outgoing' else 'Internal' end,'department',r.department,'status','Approved','completed',(now() at time zone 'Asia/Jakarta')::date,'history','[]'::jsonb);
  insert into public.dcc_records(id,kind,payload,created_by,updated_by) values(record_id,'doc',payload,actor,actor);
 else
  update public.dcc_service_requests set status=next_status,version=version+1,note=coalesce(btrim(p_note),''),updated_at=now(),
   fields=case when assigned is not null then r.fields||jsonb_build_object('docNo',assigned) else r.fields end,
   department=case when allocated_now and r.service_type='ncr' and r.department='' then split_part(assigned,'-',5) else r.department end where id=r.id;
 end if;
 if allocated_now then insert into public.dcc_service_request_history(request_id,event,actor,note) values(r.id,'Document number allocated',actor,assigned); end if;
 insert into public.dcc_service_request_history(request_id,event,actor,note) values(r.id,next_status,actor,coalesce(btrim(p_note),''));
 return jsonb_build_object('id',r.id,'status',next_status,'mdl_record_id',record_id,'document_number',assigned);
end $$;
-- Keep the completed MDL link immutable and prevent manual deletion/forgery.
create or replace function public.dcc_service_guard_mdl()
returns trigger language plpgsql security definer set search_path='' as $$
declare r public.dcc_service_requests%rowtype; parsed text[]; reservation public.dcc_ncr_number_allocations%rowtype; fs_reservation public.dcc_fs_number_allocations%rowtype;
begin
 if tg_op='DELETE' then
  if old.payload ? 'serviceRequestId' then raise exception 'Completed service records cannot be deleted; archive instead'; end if; return old;
 end if;
 if tg_op='UPDATE' and (old.payload ? 'serviceRequestId' or new.payload ? 'serviceRequestId') then
  if new.payload->>'serviceRequestId' is distinct from old.payload->>'serviceRequestId' or new.payload->>'serviceType' is distinct from old.payload->>'serviceType' or new.payload->>'docNo' is distinct from old.payload->>'docNo' then raise exception 'Completed service request link, category and number are immutable'; end if;
 end if;
 -- Manual register writes/imports may not take a reserved NCR serial, even
 -- with a different department or vendor prefix. Serialize with allocation.
 if new.kind='doc' and (tg_op='INSERT' or new.payload->>'docNo' is distinct from old.payload->>'docNo') then
  parsed:=regexp_match(upper(btrim(new.payload->>'docNo')),'^SLK-KTG1-ST-NCR-[A-Z0-9]+-[A-Z0-9]+-(0[1-9]|1[0-2])([0-9]{4})-([0-9]{4})$');
  if parsed is not null then
   perform pg_advisory_xact_lock(824065,parsed[2]::integer);
   select * into reservation from public.dcc_ncr_number_allocations where issue_year=parsed[2]::integer and serial=parsed[3]::integer;
   if found and (new.payload->>'serviceRequestId' is distinct from reservation.request_id::text or new.payload->>'docNo' is distinct from reservation.document_number) then raise exception 'NCR number already reserved for a request' using errcode='22023'; end if;
  end if;
  parsed:=regexp_match(upper(btrim(new.payload->>'docNo')),'^SLK-KTG1-FS-([0-9]{4})-([0-9]{3})$');
  if parsed is not null then
   perform pg_advisory_xact_lock(824066,parsed[1]::integer);
   select * into fs_reservation from public.dcc_fs_number_allocations where issue_year=parsed[1]::integer and serial=parsed[2]::integer;
   if found and (new.payload->>'serviceRequestId' is distinct from fs_reservation.request_id::text or new.payload->>'docNo' is distinct from fs_reservation.document_number) then raise exception 'FS number already reserved for a request' using errcode='22023'; end if;
  end if;
 end if;
 if new.payload ? 'serviceRequestId' then
  select * into r from public.dcc_service_requests where id::text=new.payload->>'serviceRequestId' and mdl_record_id=new.id and status='Completed';
  if not found or new.kind<>'doc' or new.payload->>'serviceType'<>r.service_type then raise exception 'Invalid service request MDL link'; end if;
  if tg_op='INSERT' and (new.payload->>'docNo' is distinct from r.fields->>'docNo' or new.payload->>'registered' is distinct from r.fields->>'registered') then raise exception 'Invalid completed MDL data'; end if;
 end if;
 return new;
end $$;
drop trigger if exists dcc_service_guard_mdl_write on public.dcc_records;
create trigger dcc_service_guard_mdl_write before insert or update or delete on public.dcc_records for each row execute function public.dcc_service_guard_mdl();
revoke all on function public.dcc_service_manifest(),public.dcc_service_validate(text,jsonb,boolean),public.dcc_service_submit(uuid,text,text,text,text,jsonb),public.dcc_service_employee(uuid,text,text,jsonb,integer),public.dcc_service_admin_queue(integer,integer),public.dcc_service_admin_action(uuid,integer,text,text,jsonb),public.dcc_service_guard_mdl() from public,anon,authenticated,service_role;
grant execute on function public.dcc_service_submit(uuid,text,text,text,text,jsonb),public.dcc_service_employee(uuid,text,text,jsonb,integer) to service_role;
grant execute on function public.dcc_service_admin_queue(integer,integer),public.dcc_service_admin_action(uuid,integer,text,text,jsonb) to authenticated;
commit;
