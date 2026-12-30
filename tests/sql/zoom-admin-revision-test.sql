begin;
do $$
declare aid uuid:='20000000-0000-0000-0000-000000000001'; mid uuid:=gen_random_uuid();
  d text:=((statement_timestamp() at time zone 'Asia/Jakarta')::date+1)::text;
  r jsonb; p jsonb:=jsonb_build_object('name','QA employee','department','QA','title','Reschedule test','date',d,'start','09:00','end','10:00','participants','QA group','translator','Yes','recording','No','whatsapp','6281200000000','notes','');
begin
 if has_function_privilege('anon','public.dcc_zoom_admin_revise_schedule(uuid,integer,text,text,text,text)','EXECUTE')
  or has_function_privilege('service_role','public.dcc_zoom_admin_revise_schedule(uuid,integer,text,text,text,text)','EXECUTE') then raise exception 'FAIL: revision permissions'; end if;
 set local role service_role;
 perform public.dcc_zoom_submit(mid,repeat('d',64),p);
 reset role;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.dcc_zoom_admin_revise_schedule(mid,1,d,'11:00','12:00','Unauthorized'); raise exception 'FAIL: nonadmin'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',aid::text,true);
 begin perform public.dcc_zoom_admin_revise_schedule(mid,1,d,'11:00','12:00',''); raise exception 'FAIL: missing reason'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_zoom_admin_revise_schedule(mid,1,d,'12:00','11:00','Invalid time'); raise exception 'FAIL: invalid interval'; exception when invalid_parameter_value then null; end;
 perform public.dcc_zoom_admin_action(mid,1,'revise','Coordinate with employee');
 begin perform public.dcc_zoom_admin_revise_schedule(mid,1,d,'11:00','12:00','Stale'); raise exception 'FAIL: stale revision'; exception when invalid_parameter_value then null; end;
 r:=public.dcc_zoom_admin_revise_schedule(mid,2,d,'11:00','12:00','Confirmed via WhatsApp');
 if r->>'status'<>'Pending Review' or r->>'version'<>'3' or r->'payload'->>'start'<>'11:00' or r->'payload'->>'name'<>'QA employee'
  or r->'history'->2->>'event'<>'Schedule revised' or r->'history'->2->'previous_payload'->>'start'<>'09:00'
  or r->'history'->2->>'actor_id'<>aid::text or r->'history'->2->>'detail' not like '%Confirmed via WhatsApp%' then raise exception 'FAIL: schedule/audit'; end if;
 r:=public.dcc_zoom_admin_action(mid,3,'approve');
 if r->>'status'<>'Approved' then raise exception 'FAIL: revision approval'; end if;
 begin perform public.dcc_zoom_admin_revise_schedule(mid,4,d,'12:00','13:00','Already approved'); raise exception 'FAIL: edited approved booking'; exception when invalid_parameter_value then null; end;
 reset role;
end $$;
rollback;
select 'PASS: admin rescheduling after WhatsApp coordination, authorization, validation, stale version, audit and approval';
