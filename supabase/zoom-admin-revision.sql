-- Apply after zoom-requests.sql, in DCC STAGING.
-- Admin records a confirmed schedule change after coordinating with the requester.
-- This is additive: existing records and account settings are unchanged.
begin;
create or replace function public.dcc_zoom_admin_revise_schedule(
 p_id uuid,p_version integer,p_date text,p_start text,p_end text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; actor_label text; r public.dcc_zoom_requests%rowtype; revised jsonb;
 note text:=btrim(coalesce(p_reason,''));
begin
 actor:=public.dcc_letter_require_admin();
 select display_name into actor_label from public.dcc_members where user_id=actor;
 if char_length(note) not between 1 and 400 then raise exception 'Reason required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(612603,1);
 select * into r from public.dcc_zoom_requests where id=p_id for update;
 if not found or r.version is distinct from p_version then raise exception 'Request has changed; refresh the queue' using errcode='22023'; end if;
 if r.status not in ('Pending Review','Revision Requested') then
   raise exception 'Only pending or revision-requested meetings may be rescheduled' using errcode='22023';
 end if;
 revised:=public.dcc_zoom_validate(r.payload||jsonb_build_object('date',p_date,'start',p_start,'end',p_end));
 if ((revised->>'date')::date+(revised->>'start')::time)<=(clock_timestamp() at time zone 'Asia/Jakarta') then
   raise exception 'Choose a future start time' using errcode='22023';
 end if;
 update public.dcc_zoom_requests set payload=revised,
  meeting_date=(revised->>'date')::date,start_time=(revised->>'start')::time,end_time=(revised->>'end')::time,
  status='Pending Review',reason='',version=version+1,updated_at=clock_timestamp()
 where id=p_id;
 insert into public.dcc_zoom_history(request_id,event,actor_id,actor_name,detail,previous_payload)
 values(p_id,'Schedule revised',actor,actor_label,
   concat(r.payload->>'date',' ',r.payload->>'start','–',r.payload->>'end',' WIB → ',
      revised->>'date',' ',revised->>'start','–',revised->>'end',' WIB · ',note),r.payload);
 return public.dcc_zoom_read(p_id,true);
end $$;
revoke all on function public.dcc_zoom_admin_revise_schedule(uuid,integer,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dcc_zoom_admin_revise_schedule(uuid,integer,text,text,text,text) to authenticated;
commit;
select 'DCC STAGING admin schedule revision installed' as result;
