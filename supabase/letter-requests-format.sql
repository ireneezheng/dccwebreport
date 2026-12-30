-- DCC Letter Number format migration, after letter-requests-public.sql.
-- Run only in the staging project with no prior letter number allocations.
-- No official numbers or real starting sequence are inserted by this migration.
begin;
do $guard$
begin
  if exists(select 1 from public.dcc_letter_numbers) then
    raise exception 'STOP: existing letter number ledger is not empty. Reconcile before migrating.';
  end if;
end
$guard$;

-- The ledger keeps one sequence identity (year + sequence) and its latest
-- rendering. Each request stores an immutable snapshot of its own allocation.
alter table public.dcc_letter_requests
  add column allocated_letter_number text,
  add column letter_code text,
  add column allocated_at timestamptz,
  add constraint dcc_letter_allocation_snapshot check (
    (number_id is null and allocated_letter_number is null and letter_code is null and allocated_at is null)
    or (number_id is not null and allocated_letter_number is not null
        and letter_code is not null and letter_code ~ '^[A-Z0-9]{1,12}$' and allocated_at is not null)
  );

-- Convert only the known, unused synthetic staging configuration from Step 5.
-- Preserve sequence and enabled state. No production series is created.
update public.dcc_letter_number_series
set prefix='TEST-SLK-KTG1-GEN-ST-LTR-', suffix='', pad_width=1
where prefix='TEST-' and suffix='/DCC/'||series_year::text;

-- The prefix determines staging vs official output. The month/year come from
-- the server's approval date in WIB (Asia/Jakarta), not the employee letter date.
create function public.dcc_letter_format_number(
  p_prefix text, p_code text, p_date date, p_sequence bigint
) returns text language sql immutable strict set search_path='' as $$
  select p_prefix||p_code||'-'||extract(year from p_date)::integer::text||'-'||
    (array['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'])[extract(month from p_date)::integer]||
    '-'||p_sequence::text
$$;
revoke all on function public.dcc_letter_format_number(text,text,date,bigint)
  from public, anon, authenticated, service_role;

-- Protect an annual sequence already used in Document Register, even when
-- the code or month in that registered number differs from the new request.
create function public.dcc_letter_register_has_sequence(p_year integer,p_sequence bigint)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.dcc_records d
    cross join lateral regexp_match(upper(btrim(d.payload->>'docNo')),
      '^(TEST-)?SLK-KTG1-GEN-ST-LTR-[A-Z0-9]{1,12}-([0-9]{4})-[IVX]{1,4}-([0-9]{1,19})$') as parts(m)
    where d.kind='doc' and (parts.m)[2]::integer=p_year
      and (parts.m)[3]::numeric=p_sequence
  )
$$;
revoke all on function public.dcc_letter_register_has_sequence(integer,bigint)
  from public, anon, authenticated, service_role;

-- Remove the previous single-argument RPC; a valid category is now required.
drop function public.dcc_letter_reserve(uuid);
create function public.dcc_letter_reserve(p_request_id uuid,p_letter_code text)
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
      'is_available',r.status='Available' and n.id is not null
        and n.series_year=extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer
        and not exists(select 1 from public.dcc_letter_requests r2 where r2.reused_from_request_id=r.id)
        and not exists(select 1 from public.dcc_letter_requests r2 where r2.number_id=n.id
          and r2.status in ('Reserved','Issued','Return Requested'))
        and not public.dcc_letter_register_has_sequence(n.series_year,n.sequence_no)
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
    'letter_number',r.allocated_letter_number,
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
select 'DCC annual letter numbering format installed' as result;
