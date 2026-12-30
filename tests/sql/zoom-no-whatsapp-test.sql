-- Runs only against disposable database provisioned by letter request QA.
begin;
do $$
declare
  aid uuid:='20000000-0000-0000-0000-000000000001';
  id1 uuid:=gen_random_uuid(); id2 uuid:=gen_random_uuid(); id3 uuid:=gen_random_uuid(); id4 uuid:=gen_random_uuid();
  t text:=repeat('a',64);
  p jsonb:=jsonb_build_object('name','QA employee','department','QA','title','Concurrent sample','date',((statement_timestamp() at time zone 'Asia/Jakarta')::date+1)::text,'start','09:00','end','10:00','participants','QA group','translator','Yes','recording','No','notes','');
  r jsonb;
begin
  if (select count(*) from public.dcc_zoom_accounts where active)<>1 then raise exception 'FAIL: one active initial resource'; end if;
  if has_table_privilege('anon','public.dcc_zoom_requests','SELECT') or has_table_privilege('authenticated','public.dcc_zoom_requests','UPDATE')
    or has_function_privilege('anon','public.dcc_zoom_status(uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.dcc_zoom_submit(uuid,text,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.dcc_zoom_read(uuid,boolean)','EXECUTE') then raise exception 'FAIL: direct access'; end if;
  set local role service_role;
  r:=public.dcc_zoom_submit(id1,t,p);
  if r->>'status'<>'Pending Review' or (r->'payload')?'whatsapp' or r?'token_hash' or r?'submission_hash' or jsonb_array_length(r->'history')<>1 then raise exception 'FAIL: submission'; end if;
  r:=public.dcc_zoom_submit(id1,t,p);
  if jsonb_array_length(r->'history')<>1 then raise exception 'FAIL: duplicate submission'; end if;
  begin perform public.dcc_zoom_status(id1,repeat('b',64)); raise exception 'FAIL: wrong access code'; exception when invalid_parameter_value then null; end;
  begin perform public.dcc_zoom_submit(id1,t,p||'{"title":"altered"}'); raise exception 'FAIL: conflicting retry'; exception when invalid_parameter_value then null; end;
  begin perform public.dcc_zoom_submit(id2,t,p||'{"end":"08:00"}'); raise exception 'FAIL: invalid interval'; exception when invalid_parameter_value then null; end;
  perform public.dcc_zoom_submit(id2,t,p);
  perform public.dcc_zoom_submit(id3,t,p);
  perform public.dcc_zoom_submit(id4,t,p||'{"start":"10:00","end":"11:00"}');
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin perform public.dcc_zoom_admin_queue(); raise exception 'FAIL: nonadmin read'; exception when insufficient_privilege then null; end;
  begin perform public.dcc_zoom_account_save(null,'Unauthorized',true); raise exception 'FAIL: nonadmin host change'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',aid::text,true);
  r:=public.dcc_zoom_admin_action(id1,1,'approve');
  if r->>'assigned_label'<>'Zoom Account 1' or r->>'version'<>'2' then raise exception 'FAIL: allocation'; end if;
  begin perform public.dcc_zoom_admin_action(id2,1,'approve'); raise exception 'FAIL: overlapping booking'; exception when invalid_parameter_value then null; end;
  r:=public.dcc_zoom_admin_action(id4,1,'approve');
  if r->>'assigned_label'<>'Zoom Account 1' then raise exception 'FAIL: adjacent booking'; end if;
  perform public.dcc_zoom_account_save('10000000-0000-4000-8000-000000000002','Zoom Account 2',true);
  r:=public.dcc_zoom_admin_action(id2,1,'approve');
  if r->>'assigned_label'<>'Zoom Account 2' then raise exception 'FAIL: second account'; end if;
  begin perform public.dcc_zoom_admin_action(id3,1,'approve'); raise exception 'FAIL: both hosts booked'; exception when invalid_parameter_value then null; end;
  perform public.dcc_zoom_admin_action(id3,1,'revise','Please change time');
  begin perform public.dcc_zoom_admin_action(id3,1,'cancel','Stale action'); raise exception 'FAIL: stale version'; exception when invalid_parameter_value then null; end;
  reset role;
  set local role service_role;
  r:=public.dcc_zoom_status(id3,t);
  if r->>'status'<>'Revision Requested' then raise exception 'FAIL: status'; end if;
  r:=public.dcc_zoom_resubmit(id3,t,2,p);
  if r->>'status'<>'Pending Review' or r->>'version'<>'3' or (r->'payload')?'whatsapp' or (r->'history'->2)?'previous_payload' then raise exception 'FAIL: resubmission or public history leakage'; end if;
  reset role;
  set local role authenticated;
  perform public.dcc_zoom_account_save('10000000-0000-4000-8000-000000000002','Zoom Account 2',false);
  perform public.dcc_zoom_admin_action(id2,2,'cancel','Not required');
  begin perform public.dcc_zoom_admin_action(id3,3,'approve'); raise exception 'FAIL: inactive resource allocated'; exception when invalid_parameter_value then null; end;
  perform public.dcc_zoom_admin_action(id1,2,'cancel','Not required');
  r:=public.dcc_zoom_admin_action(id3,3,'approve');
  if r->>'assigned_label'<>'Zoom Account 1' or jsonb_array_length(r->'history')<>4 or r->'history'->2->'previous_payload' is null then raise exception 'FAIL: released slot or audit'; end if;
  reset role;
end $$;
rollback;
select 'PASS: Zoom without WhatsApp number, permissions, idempotency, status token, account activation, conflict, adjacent booking, revision, cancellation and history';
