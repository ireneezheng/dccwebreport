-- Apply after letter-requests.sql, to an isolated test project first.
-- Public RPCs remain service_role-only. The Edge Function validates a challenge
-- and explicit allowlisted origin before calling them.
begin;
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

commit;
