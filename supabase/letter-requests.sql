-- DCC Workspace: letter number request backend (additive migration).
-- Run AFTER supabase/schema.sql on a TEST project first.
-- No numbering series or admin account is enabled automatically.
-- Public submission/return RPCs are service_role ONLY: an anti-abuse
-- Edge Function must sit in front of these RPCs before public deployment.
begin;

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

commit;
