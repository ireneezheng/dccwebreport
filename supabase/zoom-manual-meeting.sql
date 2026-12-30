-- Apply after zoom-requests.sql and zoom-admin-revision.sql in STAGING.
-- Stores an existing, manually created Zoom invitation. Does not call Zoom or Outlook.
begin;
create table if not exists public.dcc_zoom_manual_meetings (
 request_id uuid primary key references public.dcc_zoom_requests(id),
 join_url text not null check(char_length(join_url) between 1 and 2048),
 meeting_id text not null check(meeting_id ~ '^[0-9]{9,11}$'),
 passcode text not null default '' check(char_length(passcode)<=100),
 updated_by uuid not null,
 updated_at timestamptz not null default clock_timestamp()
);
alter table public.dcc_zoom_manual_meetings enable row level security;
revoke all on public.dcc_zoom_manual_meetings from public,anon,authenticated,service_role;
-- Invitation credentials are available only from authenticated admin detail,
-- never the queue, public status or event history.
create or replace function public.dcc_zoom_admin_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; invitation jsonb;
begin
 perform public.dcc_letter_require_admin();
 result:=public.dcc_zoom_read(p_id,true);
 if result is null then return null; end if;
 select jsonb_build_object('join_url',m.join_url,'meeting_id',m.meeting_id,'passcode',m.passcode,'updated_at',m.updated_at)
 into invitation from public.dcc_zoom_manual_meetings m where m.request_id=p_id;
 return result||jsonb_build_object('manual_meeting',invitation);
end $$;
create or replace function public.dcc_zoom_save_manual_meeting(
 p_id uuid,p_version integer,p_join_url text,p_meeting_id text,p_passcode text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; actor_label text; r public.dcc_zoom_requests%rowtype;
 url text:=btrim(coalesce(p_join_url,'')); mid text:=regexp_replace(coalesce(p_meeting_id,''),'[[:space:]-]','','g');
 code text:=btrim(coalesce(p_passcode,'')); parsed text; was_saved boolean;
begin
 actor:=public.dcc_letter_require_admin();
 select display_name into actor_label from public.dcc_members where user_id=actor;
 -- Scheduled Zoom join links only; no host start URL, credentials or arbitrary domains.
 if char_length(url)>2048 or url !~ '^https://([a-zA-Z0-9-]+[.])*zoom[.]us/j/[0-9]{9,11}([?][a-zA-Z0-9._~%=&+-]+)?$'
   or url ~* '[?&](zak|start_url|token|access_token)=' then
   raise exception 'Paste a valid Zoom attendee join link (https://...zoom.us/j/...)' using errcode='22023';
 end if;
 parsed:=substring(url from '/j/([0-9]{9,11})');
 if mid='' then mid:=parsed; end if;
 if mid is distinct from parsed or char_length(code)>100 or code ~ '[[:cntrl:]]' then
   raise exception 'Meeting ID must match the join link; check the passcode' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(612603,1);
 select * into r from public.dcc_zoom_requests where id=p_id for update;
 if not found or r.version is distinct from p_version then raise exception 'Request has changed; refresh the queue' using errcode='22023'; end if;
 if r.status<>'Approved' then raise exception 'Approve the request before saving the Zoom invitation' using errcode='22023'; end if;
 select exists(select 1 from public.dcc_zoom_manual_meetings where request_id=p_id) into was_saved;
 insert into public.dcc_zoom_manual_meetings(request_id,join_url,meeting_id,passcode,updated_by)
 values(p_id,url,mid,code,actor)
 on conflict(request_id) do update set join_url=excluded.join_url,meeting_id=excluded.meeting_id,passcode=excluded.passcode,updated_by=excluded.updated_by,updated_at=clock_timestamp();
 update public.dcc_zoom_requests set version=version+1,updated_at=clock_timestamp() where id=p_id;
 insert into public.dcc_zoom_history(request_id,event,actor_id,actor_name,detail)
 values(p_id,case when was_saved then 'Zoom invitation updated' else 'Zoom invitation saved' end,actor,actor_label,'Manual attendee invitation recorded; meeting created outside DCC');
 return public.dcc_zoom_admin_detail(p_id);
end $$;
revoke all on function public.dcc_zoom_admin_detail(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dcc_zoom_admin_detail(uuid) to authenticated;
revoke all on function public.dcc_zoom_save_manual_meeting(uuid,integer,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dcc_zoom_save_manual_meeting(uuid,integer,text,text,text) to authenticated;
commit;
select 'DCC STAGING manual Zoom invitation installed' as result;
