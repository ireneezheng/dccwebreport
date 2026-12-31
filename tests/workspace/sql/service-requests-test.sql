\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('73000000-0000-0000-0000-000000000001'),('73000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values ('73000000-0000-0000-0000-000000000001','Service QA Admin'),('73000000-0000-0000-0000-000000000002','Service QA Member');
insert into public.dcc_letter_admins(user_id) values ('73000000-0000-0000-0000-000000000001');
do $$ begin
 if has_function_privilege('anon','public.dcc_service_submit(uuid,text,text,text,text,jsonb)','execute') or has_function_privilege('authenticated','public.dcc_service_employee(uuid,text,text,jsonb,integer)','execute') or has_table_privilege('anon','public.dcc_service_requests','select') then raise exception 'Public ACL bypass'; end if;
end $$;
set local role service_role;
select public.dcc_service_submit('73000000-0000-0000-0000-000000000003',repeat('a',64),'mou','QA Employee','DCC','{"title":"QA MOU","registered":"2027-01-01"}') as req \gset
select set_config('dcc.qa.req',:'req',true);
do $$ declare r uuid:=current_setting('dcc.qa.req')::uuid; begin
 if public.dcc_service_submit('73000000-0000-0000-0000-000000000003',repeat('a',64),'mou','QA Employee','DCC','{"title":"QA MOU","registered":"2027-01-01"}')<>r then raise exception 'Duplicate submission'; end if;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('a',64),'letter-out','QA','DCC','{"title":"QA","registered":"2027-01-01"}'); raise exception 'Unsupported type allowed'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_employee(r,repeat('b',64),'status'); raise exception 'Wrong token allowed'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin perform public.dcc_service_admin_queue(); raise exception 'Unauthorized queue'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
select public.dcc_service_admin_action(:'req',1,'revise','Add destination');
reset role;
set local role service_role;
select public.dcc_service_employee(:'req',repeat('a',64),'revise','{"title":"QA MOU","registered":"2027-01-01","to":"QA Partner"}',2);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
select public.dcc_service_admin_action(:'req',3,'accept');
do $$ declare r uuid:=current_setting('dcc.qa.req')::uuid; begin
 if exists(select 1 from public.dcc_records where id='service-request-'||r::text) then raise exception 'Accept wrote MDL'; end if;
 begin perform public.dcc_service_admin_action(r,4,'complete','','{"title":"QA MOU","registered":"2027-01-01","to":"QA Partner"}'); raise exception 'Missing mandatory fields allowed'; exception when invalid_parameter_value then null; end;
 if exists(select 1 from public.dcc_records where id='service-request-'||r::text) then raise exception 'Invalid completion wrote MDL'; end if;
end $$;
select public.dcc_service_admin_action(:'req',4,'complete','','{"title":"QA MOU","registered":"2027-01-01","to":"QA Partner","docNo":"QA-MOU-LINK-001","owner":"QA DCC"}');
select public.dcc_service_admin_action(:'req',4,'complete','','{}');
do $$ declare r uuid:=current_setting('dcc.qa.req')::uuid; begin
 if (select count(*) from public.dcc_records where id='service-request-'||r::text and payload->>'serviceType'='mou' and payload->>'docNo'='QA-MOU-LINK-001')<>1 then raise exception 'MDL linkage not exactly once'; end if;
 if exists(select 1 from public.dcc_service_admin_queue() q where q ? 'token_hash' or q ? 'request_key') then raise exception 'Tracking credentials leaked'; end if;
 begin delete from public.dcc_records where id='service-request-'||r::text; raise exception 'Unexpected delete success'; exception when raise_exception then if sqlerrm='Unexpected delete success' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.dcc_service_request_history where request_id=current_setting('dcc.qa.req')::uuid and event='Completed')<>1 then raise exception 'Completion audit duplicated'; end if;
 if (select count(*) from public.dcc_service_requests where status='Completed')<>1 then raise exception 'Missing final status'; end if;
end $$;
rollback;
\echo PASS: service request authorization, revision, mandatory completion, exact-once MDL, tracking privacy and audit
