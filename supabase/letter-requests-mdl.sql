-- STAGING ONLY: run after letter-requests-format.sql in dcc-workspace-staging.
-- Non-destructive additive migration. Never run against official DCC records.
-- Issuing and creating the MDL record commit or roll back together.
begin;
do $guard$
begin
 if exists(select 1 from public.dcc_letter_number_series
   where prefix <> 'TEST-SLK-KTG1-GEN-ST-LTR-') then
   raise exception 'STOP: non-test series found. Use the STAGING database only.';
 end if;
 if exists(select 1 from public.dcc_letter_numbers
   where letter_number not like 'TEST-SLK-KTG1-GEN-ST-LTR-%') then
   raise exception 'STOP: official or legacy allocations found.';
 end if;
end
$guard$;

alter table public.dcc_records add column if not exists letter_request_id uuid
 references public.dcc_letter_requests(id);
create unique index if not exists dcc_mdl_one_record_per_request
 on public.dcc_records(letter_request_id) where letter_request_id is not null;

-- The protected relationship is a column, not an untrusted JSON field.
-- Preserve prior grants on existing columns; clients cannot assign the new column.
revoke insert, update on public.dcc_records from authenticated;
grant insert (id,kind,payload,version,created_by,updated_by,created_at,updated_at),
 update (id,kind,payload,version,created_by,updated_by,created_at,updated_at)
 on public.dcc_records to authenticated;

-- Compare annual sequence identity independently of letter category and Roman month.
create or replace function public.dcc_letter_mdl_sequence_key(p_number text)
returns text language sql immutable strict set search_path='' as $$
 select (parts.m)[2]||':'||((parts.m)[3]::numeric)::text
 from pg_catalog.regexp_match(upper(btrim(p_number)),
   '^(TEST-)?SLK-KTG1-GEN-ST-LTR-[A-Z0-9]{1,12}-([0-9]{4})-[IVX]{1,4}-([0-9]{1,19})$') as parts(m)
$$;
revoke all on function public.dcc_letter_mdl_sequence_key(text) from public,anon,authenticated,service_role;
grant execute on function public.dcc_letter_mdl_sequence_key(text) to authenticated,service_role;

-- Existing collisions must be reconciled explicitly, never overwritten.
do $check$
begin
 if exists(
  select 1 from public.dcc_records d
  join public.dcc_letter_numbers n on public.dcc_letter_mdl_sequence_key(d.payload->>'docNo')=n.series_year::text||':'||n.sequence_no::text
  join public.dcc_letter_requests r on r.number_id=n.id and r.status in ('Reserved','Issued','Return Requested')
  where d.kind='doc' and d.letter_request_id is distinct from r.id
 ) then raise exception 'STOP: an existing Document Register entry overlaps an active request. Reconcile first.'; end if;
end
$check$;
create unique index if not exists dcc_mdl_unique_annual_sequence
 on public.dcc_records (public.dcc_letter_mdl_sequence_key(payload->>'docNo'))
 where kind='doc';

-- Lock both allocation and Document Register writes in a consistent order.
-- The lock is transaction-scoped; ordinary short workspace saves are serialized
-- only while a numbering/MDL transaction is running.
create or replace function public.dcc_mdl_lock_writes()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(185493,12431);
 return null;
end $$;
revoke all on function public.dcc_mdl_lock_writes() from public,anon,authenticated,service_role;
drop trigger if exists dcc_mdl_lock_record_writes on public.dcc_records;
create trigger dcc_mdl_lock_record_writes before insert or update or delete on public.dcc_records
 for each statement execute function public.dcc_mdl_lock_writes();

create or replace function public.dcc_mdl_guard_record()
returns trigger language plpgsql security definer set search_path='' as $$
declare req public.dcc_letter_requests%rowtype; seq_key text;
begin
 if tg_op='DELETE' then
   if old.letter_request_id is not null then
     raise exception 'Issued letter records cannot be deleted; archive them instead' using errcode='22023';
   end if;
   return old;
 end if;
 if tg_op='UPDATE' then
   if new.letter_request_id is distinct from old.letter_request_id then
     raise exception 'Letter request link cannot change' using errcode='22023';
   end if;
   if old.letter_request_id is not null and new.payload->>'docNo' is distinct from old.payload->>'docNo' then
     raise exception 'Issued letter number cannot change' using errcode='22023';
   end if;
 end if;
 if new.letter_request_id is not null then
   select * into req from public.dcc_letter_requests where id=new.letter_request_id;
   if not found or req.status<>'Issued' or new.kind<>'doc'
      or new.payload->>'docNo' is distinct from req.allocated_letter_number then
     raise exception 'Invalid issued-letter MDL link' using errcode='22023';
   end if;
   new.payload:=new.payload||jsonb_build_object('sourceRequestId',req.id,'letterDate',req.letter_date);
 elsif new.payload ? 'sourceRequestId' then
   raise exception 'Letter request link is database-managed' using errcode='22023';
 end if;
 if new.kind='doc' then
   seq_key:=public.dcc_letter_mdl_sequence_key(new.payload->>'docNo');
   if seq_key is not null and exists(
      select 1 from public.dcc_letter_numbers n join public.dcc_letter_requests r on r.number_id=n.id
      where n.series_year::text||':'||n.sequence_no::text=seq_key
        and r.status in ('Reserved','Issued','Return Requested')
        and r.id is distinct from new.letter_request_id
   ) then
     raise exception 'This annual letter sequence is managed by Requests; issue it there instead' using errcode='23505';
   end if;
 end if;
 return new;
end $$;
revoke all on function public.dcc_mdl_guard_record() from public,anon,authenticated,service_role;
drop trigger if exists dcc_mdl_guard_record_write on public.dcc_records;
create trigger dcc_mdl_guard_record_write before insert or update or delete on public.dcc_records
 for each row execute function public.dcc_mdl_guard_record();

create or replace function public.dcc_letter_reserve(p_request_id uuid,p_letter_code text)
returns table(request_id uuid, letter_number text, return_token text, reused boolean)
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := public.dcc_letter_require_admin();
  req public.dcc_letter_requests%rowtype;
  series public.dcc_letter_number_series%rowtype;
  chosen public.dcc_letter_numbers%rowtype;
  code text := upper(btrim(p_letter_code));
  allocation_at timestamptz := statement_timestamp();
  allocation_date date := (allocation_at at time zone 'Asia/Jakarta')::date;
  allocation_year integer := extract(year from allocation_date)::integer;
  candidate text;
  seq_value bigint;
  prior_id uuid;
  prior_number text;
  new_token text;
  attempts integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(185493,12431);
  if code is null or code !~ '^[A-Z0-9]{1,12}$' then
    raise exception 'Letter code must contain 1–12 letters or digits' using errcode='22023';
  end if;
  select * into req from public.dcc_letter_requests r where r.id=p_request_id for update;
  if not found or req.status<>'Pending Approval' then
    raise exception 'Only pending requests can be reserved' using errcode='22023';
  end if;
  select * into series from public.dcc_letter_number_series s where s.series_year=allocation_year for update;
  if not found or not series.enabled then
    raise exception 'No enabled number series for the approval year' using errcode='22023';
  end if;
  if series.prefix not in ('SLK-KTG1-GEN-ST-LTR-','TEST-SLK-KTG1-GEN-ST-LTR-')
      or series.suffix<>'' or series.pad_width<>1 then
    raise exception 'Configure the approved DCC letter number format (prefix, empty suffix, pad_width=1)' using errcode='22023';
  end if;
  -- A returned sequence can be reused only in the same year; recalculate
  -- the category and Roman month. Never reuse an active or registered sequence.
  select n.* into chosen from public.dcc_letter_numbers n
  where n.series_year=allocation_year
    and exists(select 1 from public.dcc_letter_requests r where r.number_id=n.id and r.status='Available')
    and not exists(select 1 from public.dcc_letter_requests r where r.number_id=n.id
      and r.status in ('Reserved','Issued','Return Requested'))
    and not public.dcc_letter_register_has_sequence(n.series_year,n.sequence_no)
  order by n.sequence_no limit 1;
  if found then
    select r.id,r.allocated_letter_number into strict prior_id,prior_number
      from public.dcc_letter_requests r where r.number_id=chosen.id and r.status='Available'
        and not exists(select 1 from public.dcc_letter_requests r2 where r2.reused_from_request_id=r.id)
      order by r.updated_at desc,r.id desc limit 1;
    candidate:=public.dcc_letter_format_number(series.prefix,code,allocation_date,chosen.sequence_no);
    -- The historic request keeps its snapshot. Only the sequence ledger's
    -- latest rendering is updated; its year and sequence are never changed.
    update public.dcc_letter_numbers n set letter_number=candidate
      where n.id=chosen.id returning n.* into chosen;
  else
    seq_value:=series.next_sequence;
    loop
      attempts:=attempts+1;
      if attempts>10000 then raise exception 'Check the annual series starting sequence: too many collisions'; end if;
      candidate:=public.dcc_letter_format_number(series.prefix,code,allocation_date,seq_value);
      if not public.dcc_letter_register_has_sequence(allocation_year,seq_value) then
        insert into public.dcc_letter_numbers(series_year,sequence_no,letter_number)
        values(allocation_year,seq_value,candidate) on conflict do nothing returning * into chosen;
        if found then exit; end if;
      end if;
      seq_value:=seq_value+1;
    end loop;
    update public.dcc_letter_number_series set next_sequence=seq_value+1 where series_year=allocation_year;
  end if;
  new_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update public.dcc_letter_requests r set status='Reserved',number_id=chosen.id,
    allocated_letter_number=chosen.letter_number,letter_code=code,allocated_at=allocation_at,
    return_token=new_token,reused_from_request_id=prior_id,updated_at=clock_timestamp()
    where r.id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Reserved',actor,'admin',
    jsonb_build_object('letter_number',chosen.letter_number,'letter_code',code,'sequence_no',chosen.sequence_no,
      'allocation_date',allocation_date,'reused_from_request_id',prior_id));
  if prior_id is not null then
    perform public.dcc_letter_record_event(prior_id,'Reused',actor,'admin',
      jsonb_build_object('letter_number',prior_number,'reassigned_letter_number',chosen.letter_number,
        'new_request_id',p_request_id,'sequence_no',chosen.sequence_no));
  end if;
  return query select p_request_id,chosen.letter_number,new_token,prior_id is not null;
end $$;
revoke all on function public.dcc_letter_reserve(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.dcc_letter_reserve(uuid,text) to authenticated;


create or replace function public.dcc_letter_release(p_request_id uuid,p_confirm_unused boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.dcc_letter_require_admin();
  req public.dcc_letter_requests%rowtype;
  number_row public.dcc_letter_numbers%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(185493,12431);
  if p_confirm_unused is distinct from true then raise exception 'Admin non-use confirmation required'; end if;
  select * into req from public.dcc_letter_requests where id=p_request_id for update;
  if not found or req.status<>'Return Requested' or not req.return_unused_confirmed then
    raise exception 'An eligible return request is required';
  end if;
  select * into strict number_row from public.dcc_letter_numbers where id=req.number_id;
  -- Same series lock as reserve: releasing and reassigning are serialized.
  perform 1 from public.dcc_letter_number_series where series_year=number_row.series_year for update;
  if public.dcc_letter_register_has_sequence(number_row.series_year,number_row.sequence_no) then
    raise exception 'Number already exists in the Document Register and cannot be released';
  end if;
  update public.dcc_letter_requests set status='Available',updated_at=clock_timestamp()
    where id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Released',actor,'admin',
    jsonb_build_object('letter_number',req.allocated_letter_number,'confirmed_unused',true));
end $$;
revoke all on function public.dcc_letter_release(uuid,boolean) from public, anon, authenticated;
grant execute on function public.dcc_letter_release(uuid,boolean) to authenticated;


-- Reuse the existing DCC audit and attribution triggers. Do not copy phone
-- numbers, bearer return tokens, or private request history into the MDL.
create or replace function public.dcc_letter_mdl_insert(p_request_id uuid,p_actor uuid,p_issued_at timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare req public.dcc_letter_requests%rowtype; record_id text;
begin
 select d.id into record_id from public.dcc_records d where d.letter_request_id=p_request_id;
 if found then return record_id; end if;
 select * into strict req from public.dcc_letter_requests where id=p_request_id;
 if req.status<>'Issued' then raise exception 'Only issued letters can be registered'; end if;
 record_id:='letter-request-'||req.id::text;
 insert into public.dcc_records(id,kind,payload,created_by,updated_by,letter_request_id)
 values(record_id,'doc',jsonb_build_object(
   'id',record_id,'docNo',req.allocated_letter_number,'title',req.subject,
   'category','Letter / Correspondence',
   'direction',case req.letter_type when 'Internal letter' then 'Internal' when 'Outgoing letter' then 'Outgoing' else 'Unspecified' end,
   'revision','','status','Approved','owner',req.requester_name,'department',req.department,
   'approver','','registered',(statement_timestamp() at time zone 'Asia/Jakarta')::date,
   'due','','completed',(p_issued_at at time zone 'Asia/Jakarta')::date,
   'remarks','','history','[]'::jsonb,'sourceRequestId',req.id,'letterDate',req.letter_date
 ),p_actor,p_actor,req.id);
 return record_id;
end $$;
revoke all on function public.dcc_letter_mdl_insert(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;

alter table public.dcc_letter_request_history drop constraint if exists dcc_letter_request_history_event_type_check;
alter table public.dcc_letter_request_history add constraint dcc_letter_request_history_event_type_check
 check(event_type in ('Submitted','Reserved','Issued','Return Requested','Released','Reused','Rejected','Return Declined','MDL Registered'));

create or replace function public.dcc_letter_issue(p_request_id uuid,p_confirm_used boolean)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.dcc_letter_require_admin(); issue_at timestamptz; record_id text;
begin
 if p_confirm_used is distinct from true then raise exception 'Official-use confirmation required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(185493,12431);
 issue_at:=clock_timestamp();
 update public.dcc_letter_requests set status='Issued',updated_at=issue_at
 where id=p_request_id and status='Reserved';
 if not found then raise exception 'Only reserved numbers can be issued'; end if;
 record_id:=public.dcc_letter_mdl_insert(p_request_id,actor,issue_at);
 perform public.dcc_letter_record_event(p_request_id,'Issued',actor,'admin',jsonb_build_object('mdl_record_id',record_id));
end $$;
revoke all on function public.dcc_letter_issue(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.dcc_letter_issue(uuid,boolean) to authenticated;

-- Historical issued test requests are not silently imported. An authorized
-- admin can explicitly register each one; repeats are idempotent.
create or replace function public.dcc_letter_sync_issued(p_request_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.dcc_letter_require_admin(); req public.dcc_letter_requests%rowtype; issue_at timestamptz; record_id text;
begin
 perform pg_catalog.pg_advisory_xact_lock(185493,12431);
 select * into req from public.dcc_letter_requests where id=p_request_id for update;
 if not found or req.status<>'Issued' then raise exception 'Only issued letters can be registered'; end if;
 select d.id into record_id from public.dcc_records d where d.letter_request_id=p_request_id;
 if found then return record_id; end if;
 select h.occurred_at into issue_at from public.dcc_letter_request_history h
 where h.request_id=p_request_id and h.event_type='Issued' order by h.occurred_at,h.id limit 1;
 if issue_at is null then raise exception 'No issue event found; reconcile the request manually'; end if;
 record_id:=public.dcc_letter_mdl_insert(p_request_id,actor,issue_at);
 perform public.dcc_letter_record_event(p_request_id,'MDL Registered',actor,'admin',jsonb_build_object('mdl_record_id',record_id));
 return record_id;
end $$;
revoke all on function public.dcc_letter_sync_issued(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dcc_letter_sync_issued(uuid) to authenticated;

create or replace function public.dcc_letter_admin_detail(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform public.dcc_letter_require_admin();
  select (to_jsonb(r)-'return_token')||jsonb_build_object(
    'letter_number',r.allocated_letter_number,
    'mdl_record_id',(select d.id from public.dcc_records d where d.letter_request_id=r.id),
    'return_token',case when r.status='Reserved' then r.return_token else null end,
    'reused_by',(select r2.id from public.dcc_letter_requests r2
      where r2.reused_from_request_id=r.id order by r2.created_at desc,r2.id desc limit 1),
    'is_available',r.status='Available' and n.id is not null
        and n.series_year=extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer
      and not exists(select 1 from public.dcc_letter_requests r2 where r2.reused_from_request_id=r.id)
      and not exists(select 1 from public.dcc_letter_requests r2 where r2.number_id=n.id
        and r2.status in ('Reserved','Issued','Return Requested'))
      and not public.dcc_letter_register_has_sequence(n.series_year,n.sequence_no),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.occurred_at,h.id)
      from public.dcc_letter_request_history h where h.request_id=r.id),'[]'::jsonb)
  ) into result from public.dcc_letter_requests r left join public.dcc_letter_numbers n on n.id=r.number_id
  where r.id=p_request_id;
  if result is null then raise exception 'Request not found' using errcode='22023'; end if;
  return result;
end $$;
revoke all on function public.dcc_letter_admin_detail(uuid) from public,anon,authenticated;
grant execute on function public.dcc_letter_admin_detail(uuid) to authenticated;


commit;
select 'DCC STAGING: Letter Request to Document Register integration installed' as result;
