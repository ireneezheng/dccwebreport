-- Apply after letter-requests-mdl.sql and mdl-import.sql. Run as schema owner.
-- Preserve all official allocations and past reuse/audit links. Never reuse a returned number.
begin;
select pg_catalog.pg_advisory_xact_lock(185493,12431);
do $$
declare c record;
begin
 for c in select conname from pg_catalog.pg_constraint
  where conrelid='public.dcc_letter_requests'::regclass and contype='c'
    and (pg_catalog.pg_get_constraintdef(oid) like '%Available%' or conname in
      ('dcc_letter_status_allowed','dcc_letter_status_allocation','dcc_letter_status_return'))
 loop execute format('alter table public.dcc_letter_requests drop constraint %I',c.conname); end loop;
end $$;
update public.dcc_letter_requests set status='Obsolete',updated_at=clock_timestamp() where status='Available';
alter table public.dcc_letter_requests
 add constraint dcc_letter_status_allowed check(status in ('Pending Approval','Reserved','Issued','Return Requested','Obsolete','Rejected')),
 add constraint dcc_letter_status_allocation check((status in ('Pending Approval','Rejected') and number_id is null and return_token is null)
  or (status in ('Reserved','Issued','Return Requested','Obsolete') and number_id is not null and return_token is not null)),
 add constraint dcc_letter_status_return check(status not in ('Return Requested','Obsolete')
  or (return_unused_confirmed and coalesce(char_length(btrim(return_reason)),0)>0));
alter table public.dcc_letter_request_history drop constraint if exists dcc_letter_request_history_event_type_check;
alter table public.dcc_letter_request_history add constraint dcc_letter_request_history_event_type_check
 check(event_type in ('Submitted','Reserved','Issued','Return Requested','Released','Reused','Rejected','Return Declined','MDL Registered','Obsolete'));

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
  -- Always allocate a new annual sequence; the ledger retains obsolete rows.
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
  new_token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update public.dcc_letter_requests r set status='Reserved',number_id=chosen.id,
    allocated_letter_number=chosen.letter_number,letter_code=code,allocated_at=allocation_at,
    return_token=new_token,reused_from_request_id=null,updated_at=clock_timestamp()
    where r.id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Reserved',actor,'admin',
    jsonb_build_object('letter_number',chosen.letter_number,'letter_code',code,'sequence_no',chosen.sequence_no,
      'allocation_date',allocation_date,'reused_from_request_id',null));
  return query select p_request_id,chosen.letter_number,new_token,false;
end $$;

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
  -- Same series lock as reserve: retiring and allocating are serialized.
  perform 1 from public.dcc_letter_number_series where series_year=number_row.series_year for update;
  if public.dcc_letter_register_has_sequence(number_row.series_year,number_row.sequence_no) then
    raise exception 'Number already exists in the Document Register and cannot be released';
  end if;
  update public.dcc_letter_requests set status='Obsolete',updated_at=clock_timestamp()
    where id=p_request_id;
  perform public.dcc_letter_record_event(p_request_id,'Obsolete',actor,'admin',
    jsonb_build_object('letter_number',req.allocated_letter_number,'confirmed_unused',true));
end $$;

create or replace function public.dcc_letter_admin_queue(p_offset integer default 0,p_limit integer default 500)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.dcc_letter_require_admin();
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 500 then
    raise exception 'Invalid queue page' using errcode='22023';
  end if;
  return query
    select (to_jsonb(r)-'return_token')||jsonb_build_object(
      'letter_number',r.allocated_letter_number,
      'reused_by',(select r2.id from public.dcc_letter_requests r2
        where r2.reused_from_request_id=r.id order by r2.created_at desc,r2.id desc limit 1),
      'is_available',false
    )
    from public.dcc_letter_requests r left join public.dcc_letter_numbers n on n.id=r.number_id
    order by r.created_at desc,r.id desc offset p_offset limit p_limit;
end $$;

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
    'is_available',false,
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.occurred_at,h.id)
      from public.dcc_letter_request_history h where h.request_id=r.id),'[]'::jsonb)
  ) into result from public.dcc_letter_requests r left join public.dcc_letter_numbers n on n.id=r.number_id
  where r.id=p_request_id;
  if result is null then raise exception 'Request not found' using errcode='22023'; end if;
  return result;
end $$;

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
        and (r.status in ('Reserved','Issued','Return Requested')
          or (r.status='Obsolete' and new.letter_request_id is null
            and (case when tg_op='INSERT' then true else old.payload->>'docNo' is distinct from new.payload->>'docNo' end)))
        and r.id is distinct from new.letter_request_id
   ) then
     raise exception 'This annual letter sequence is managed by Requests; issue it there instead' using errcode='23505';
   end if;
 end if;
 return new;
end $$;

commit;
