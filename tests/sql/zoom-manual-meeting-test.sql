begin;
do $$
declare aid uuid:='20000000-0000-0000-0000-000000000001'; mid uuid:=gen_random_uuid();
  d text:=((statement_timestamp() at time zone 'Asia/Jakarta')::date+1)::text;
  r jsonb; p jsonb:=jsonb_build_object('name','QA employee','department','QA','title','Manual meeting','date',d,'start','09:00','end','10:00','participants','QA group','translator','Yes','recording','No','whatsapp','6281200000000','notes','');
  u text:='https://us06web.zoom.us/j/12345678901?pwd=TEST_ONLY';
begin
 if has_table_privilege('anon','public.dcc_zoom_manual_meetings','SELECT')
  or has_table_privilege('authenticated','public.dcc_zoom_manual_meetings','SELECT')
  or has_function_privilege('anon','public.dcc_zoom_save_manual_meeting(uuid,integer,text,text,text)','EXECUTE')
  or has_function_privilege('service_role','public.dcc_zoom_save_manual_meeting(uuid,integer,text,text,text)','EXECUTE') then raise exception 'FAIL: invitation access'; end if;
 set local role service_role;
 perform public.dcc_zoom_submit(mid,repeat('e',64),p);
 reset role;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.dcc_zoom_save_manual_meeting(mid,1,u,'','test'); raise exception 'FAIL: nonadmin'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',aid::text,true);
 begin perform public.dcc_zoom_save_manual_meeting(mid,1,u,'','test'); raise exception 'FAIL: not approved'; exception when invalid_parameter_value then null; end;
 perform public.dcc_zoom_admin_action(mid,1,'approve');
 begin perform public.dcc_zoom_save_manual_meeting(mid,2,'https://evil.example/j/12345678901','','test'); raise exception 'FAIL: invalid domain'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_zoom_save_manual_meeting(mid,2,'https://zoom.us/s/12345678901?zak=secret','','test'); raise exception 'FAIL: host start URL'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_zoom_save_manual_meeting(mid,2,'https://zoom.us/j/12345678901?zak=secret','','test'); raise exception 'FAIL: host token'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_zoom_save_manual_meeting(mid,2,u,'99999999999','test'); raise exception 'FAIL: meeting ID mismatch'; exception when invalid_parameter_value then null; end;
 r:=public.dcc_zoom_save_manual_meeting(mid,2,u,'123 4567 8901','test-pass');
 if r->>'version'<>'3' or r->'manual_meeting'->>'join_url'<>u or r->'manual_meeting'->>'passcode'<>'test-pass'
  or r->'history'->2->>'event'<>'Zoom invitation saved' or (r->'history')::text like '%test-pass%' or (r->'history')::text like '%TEST_ONLY%' then raise exception 'FAIL: saved invitation and audit'; end if;
 begin perform public.dcc_zoom_save_manual_meeting(mid,2,u,'','other-pass'); raise exception 'FAIL: stale version'; exception when invalid_parameter_value then null; end;
 if exists(select 1 from public.dcc_zoom_admin_queue() q where q->>'id'=mid::text and (q?'manual_meeting' or q::text like '%TEST_ONLY%')) then raise exception 'FAIL: queue leakage'; end if;
 reset role;
 set local role service_role;
 r:=public.dcc_zoom_status(mid,repeat('e',64));
 if r?'manual_meeting' or r::text like '%test-pass%' then raise exception 'FAIL: public status leakage'; end if;
 reset role;
 set local role authenticated;
 r:=public.dcc_zoom_save_manual_meeting(mid,3,u,'','new-pass');
 if r->'manual_meeting'->>'passcode'<>'new-pass' or r->'history'->3->>'event'<>'Zoom invitation updated' then raise exception 'FAIL: update invitation'; end if;
 perform public.dcc_zoom_admin_action(mid,4,'cancel','Cancelled in DCC');
 begin perform public.dcc_zoom_save_manual_meeting(mid,5,u,'','test'); raise exception 'FAIL: modified cancelled invitation'; exception when invalid_parameter_value then null; end;
 reset role;
end $$;
rollback;
select 'PASS: manual Zoom invitation, attendee URL restrictions, admin authorization, privacy, versioning and cancellation';
