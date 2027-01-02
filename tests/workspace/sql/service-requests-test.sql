\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('73000000-0000-0000-0000-000000000001'),('73000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values ('73000000-0000-0000-0000-000000000001','Service QA Admin'),('73000000-0000-0000-0000-000000000002','Service QA Member');
insert into public.dcc_service_admins(user_id) values ('73000000-0000-0000-0000-000000000001');
-- On a workspace with Letter installed, a Letter-only admin still cannot
-- review or close Services, nor does Services enrollment grant Letter access.
do $$ begin
 if to_regclass('public.dcc_letter_admins') is not null then
  execute 'insert into public.dcc_letter_admins(user_id) values ($1)' using '73000000-0000-0000-0000-000000000002'::uuid;
  if exists(select 1 from public.dcc_letter_admins where user_id='73000000-0000-0000-0000-000000000001') then raise exception 'Service admin leaked into Letter allowlist'; end if;
 end if;
end $$;
do $$ begin
 if has_function_privilege('anon','public.dcc_service_submit(uuid,text,text,text,text,jsonb)','execute') or has_function_privilege('authenticated','public.dcc_service_employee(uuid,text,text,jsonb,integer)','execute') or has_table_privilege('anon','public.dcc_service_requests','select') then raise exception 'Public ACL bypass'; end if;
 if has_function_privilege('authenticated','public.dcc_fs_allocate(uuid,date)','execute') or has_table_privilege('authenticated','public.dcc_fs_number_allocations','insert') then raise exception 'FS allocation ACL bypass'; end if;
 if has_function_privilege('authenticated','public.dcc_ncr_allocate(uuid,date,jsonb)','execute') or has_table_privilege('authenticated','public.dcc_ncr_number_allocations','insert') then raise exception 'NCR allocation ACL bypass'; end if;
 if has_function_privilege('anon','public.dcc_service_public_rate_check(text,integer,integer)','execute')
  or has_function_privilege('authenticated','public.dcc_service_public_rate_check(text,integer,integer)','execute')
  or has_table_privilege('authenticated','public.dcc_service_admins','insert')
  or has_table_privilege('service_role','public.dcc_service_public_rate_limits','insert')
  or has_function_privilege('authenticated','public.dcc_service_require_admin()','execute')
  then raise exception 'Service admin/rate limit ACL bypass'; end if;
end $$;
set local role service_role;
do $$ begin
 if not public.dcc_service_public_rate_check(repeat('c',64),2,600) then raise exception 'First service rate check blocked'; end if;
 if not public.dcc_service_public_rate_check(repeat('c',64),2,600) then raise exception 'Second service rate check blocked'; end if;
 if public.dcc_service_public_rate_check(repeat('c',64),2,600) then raise exception 'Rate limit bypass'; end if;
end $$;
select public.dcc_service_submit('73000000-0000-0000-0000-000000000003',repeat('a',64),'mou','QA Employee','DCC','{"title":"QA MOU","registered":"2027-01-01"}') as req \gset
select set_config('dcc.qa.req',:'req',true);
do $$ declare r uuid:=current_setting('dcc.qa.req')::uuid; begin
 if public.dcc_service_submit('73000000-0000-0000-0000-000000000003',repeat('a',64),'mou','QA Employee','DCC','{"title":"QA MOU","registered":"2027-01-01"}')<>r then raise exception 'Duplicate submission'; end if;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('a',64),'letter-out','QA','DCC','{"title":"QA","registered":"2027-01-01"}'); raise exception 'Unsupported type allowed'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_employee(r,repeat('b',64),'status'); raise exception 'Wrong token allowed'; exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_submit('73000000-0000-0000-0000-000000000009',repeat('d',64),'ncr',null,null,'{"registered":"2027-01-02","title":"QA NCR","owner":"QA Preparer"}') as ncr_req \gset
select set_config('dcc.qa.ncr_req',:'ncr_req',true);
select public.dcc_service_submit('73000000-0000-0000-0000-000000000010',repeat('e',64),'ncr',null,null,'{"registered":"2027-05-02","title":"QA NCR May","owner":"QA Preparer"}') as ncr_may \gset
select public.dcc_service_submit('73000000-0000-0000-0000-000000000011',repeat('e',64),'ncr',null,null,'{"registered":"2027-06-02","title":"QA NCR Jun","owner":"QA Preparer"}') as ncr_jun \gset
select public.dcc_service_submit('73000000-0000-0000-0000-000000000012',repeat('e',64),'ncr',null,null,'{"registered":"2028-01-02","title":"QA NCR next year","owner":"QA Preparer"}') as ncr_next \gset
select set_config('dcc.qa.ncr_may',:'ncr_may',true);
select set_config('dcc.qa.ncr_jun',:'ncr_jun',true);
select set_config('dcc.qa.ncr_next',:'ncr_next',true);
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 if public.dcc_service_submit('73000000-0000-0000-0000-000000000009',repeat('d',64),'ncr',null,null,'{"registered":"2027-01-02","title":"QA NCR","owner":"QA Preparer"}')<>r then raise exception 'NCR duplicate submission'; end if;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('d',64),'ncr',null,null,'{"title":"QA NCR","registered":"2027-01-02"}'); raise exception 'Missing NCR Prepared By allowed'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('d',64),'ncr',null,null,'{"title":"QA NCR","owner":"QA Preparer"}'); raise exception 'Missing NCR Date allowed'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('d',64),'ncr',null,null,'{"registered":"2027-01-02","owner":"QA Preparer"}'); raise exception 'Missing NCR Subject allowed'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('d',64),'ncr',null,null,'{"registered":"2027-01-02","title":"QA NCR","owner":"QA Preparer","docNo":"forged"}'); raise exception 'NCR user supplied admin field'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('d',64),'mou','QA',null,'{"registered":"2027-01-02","title":"QA MOU"}'); raise exception 'Non-NCR department requirement removed'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin perform public.dcc_service_admin_queue(); raise exception 'Unauthorized queue'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
select public.dcc_service_admin_action(:'req',1,'revise','Add destination');
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 if not exists(select 1 from public.dcc_service_admin_queue() q where q->>'id'=r::text and q->>'requester_name'='QA Preparer' and q->>'department'='' and q->'fields'='{"registered":"2027-01-02","title":"QA NCR","owner":"QA Preparer"}'::jsonb) then raise exception 'Incorrect NCR employee request metadata'; end if;
end $$;
select public.dcc_service_admin_action(:'ncr_req',1,'revise','Check subject');
reset role;
set local role service_role;
select public.dcc_service_employee(:'req',repeat('a',64),'revise','{"title":"QA MOU","registered":"2027-01-01","to":"QA Partner"}',2);
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 begin perform public.dcc_service_employee(r,repeat('d',64),'revise','{"registered":"2027-01-02","title":"QA NCR revised","owner":"QA Preparer","rackNo":"forged"}',2); raise exception 'NCR user edited admin-only field during revision'; exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_employee(:'ncr_req',repeat('d',64),'revise','{"registered":"2027-01-02","title":"QA NCR revised","owner":"QA Preparer"}',2);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
select public.dcc_service_admin_action(:'req',3,'accept');
-- Seed the new series from existing historical/imported NCR numbers.
insert into public.dcc_records(id,kind,payload,created_by,updated_by) values('qa-ncr-existing','doc','{"docNo":"SLK-KTG1-ST-NCR-MNT-DFE-012027-0099","serviceType":"ncr","registered":"2027-01-01","title":"Existing NCR"}','73000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001');
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 begin perform public.dcc_service_admin_action(r,3,'accept'); raise exception 'NCR approval allowed missing codes'; exception when invalid_parameter_value then null; end;
 if (public.dcc_service_admin_action(r,3,'accept','','{"departmentCode":"mnt","vendorCode":"dfe"}')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-MNT-DFE-012027-0100' then raise exception 'NCR historical seed/number incorrect'; end if;
end $$;
do $$ declare r uuid:=current_setting('dcc.qa.ncr_may')::uuid; begin
 if (public.dcc_service_admin_action(r,1,'accept','','{"departmentCode":"ELC","vendorCode":"ABC"}')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-ELC-ABC-052027-0101' then raise exception 'NCR reset across month/code'; end if;
end $$;
select public.dcc_service_admin_action(:'ncr_may',2,'revise','Confirm date');
reset role;
set local role service_role;
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; m uuid:=current_setting('dcc.qa.ncr_may')::uuid; begin
 if (public.dcc_service_employee(r,repeat('d',64),'status')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-MNT-DFE-012027-0100' then raise exception 'Assigned number not shared with employee'; end if;
 begin perform public.dcc_service_employee(m,repeat('e',64),'revise','{"registered":"2027-06-02","title":"New month","owner":"QA Preparer"}',3); raise exception 'Reserved NCR date changed month'; exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_employee(:'ncr_may',repeat('e',64),'revise','{"registered":"2027-05-03","title":"QA NCR May revised","owner":"QA Preparer"}',3);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
do $$ declare m uuid:=current_setting('dcc.qa.ncr_may')::uuid; j uuid:=current_setting('dcc.qa.ncr_jun')::uuid; n uuid:=current_setting('dcc.qa.ncr_next')::uuid; begin
 if (public.dcc_service_admin_action(m,4,'accept')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-ELC-ABC-052027-0101' then raise exception 'NCR reapproval changed reserved number'; end if;
 perform public.dcc_service_admin_action(m,5,'cancel','Cancelled');
 if (public.dcc_service_admin_action(j,1,'accept','','{"departmentCode":"MNT","vendorCode":"DFE"}')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-MNT-DFE-062027-0102' then raise exception 'Cancelled NCR number reused'; end if;
 if (public.dcc_service_admin_action(n,1,'accept','','{"departmentCode":"MNT","vendorCode":"DFE"}')->>'document_number') is distinct from 'SLK-KTG1-ST-NCR-MNT-DFE-012028-0001' then raise exception 'Next year NCR did not reset'; end if;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by) values('qa-ncr-collision','doc','{"docNo":"SLK-KTG1-ST-NCR-OTHER-ABC-092027-0101"}','73000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001');
  raise exception 'Manual import reused allocated serial';
 exception when invalid_parameter_value then null; end;
end $$;
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 if exists(select 1 from public.dcc_records where id='service-request-'||r::text) then raise exception 'NCR entered MDL before completion'; end if;
 begin perform public.dcc_service_admin_action(r,4,'complete','','{"registered":"2027-01-02","title":"QA NCR revised","owner":"QA Preparer"}'); raise exception 'NCR completion allowed missing assigned document number'; exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_admin_action(:'ncr_req',4,'complete','','{"registered":"2027-01-02","title":"QA NCR revised","owner":"QA Preparer","docNo":"SLK-KTG1-ST-NCR-MNT-DFE-012027-0100","hardCopy":"Yes","rackNo":"R1","remarks":"Completed by DCC"}');
do $$ declare r uuid:=current_setting('dcc.qa.ncr_req')::uuid; begin
 if not exists(select 1 from public.dcc_records where id='service-request-'||r::text and payload->>'docNo'='SLK-KTG1-ST-NCR-MNT-DFE-012027-0100' and payload->>'rackNo'='R1' and payload->>'owner'='QA Preparer') then raise exception 'NCR admin fields not registered in MDL'; end if;
end $$;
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
-- FS has a separate 3-digit year series, no department/vendor code requirement.
reset role;
set local role service_role;
select public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2027-01-02","title":"QA FS","owner":"QA Preparer"}') as fs_req \gset
select public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2027-06-01","title":"QA FS second","owner":"QA Preparer"}') as fs_second \gset
select public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2028-01-01","title":"QA FS next year","owner":"QA Preparer"}') as fs_next \gset
select public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2027-07-01","title":"QA FS later","owner":"QA Preparer"}') as fs_later \gset
select set_config('dcc.qa.fs_later',:'fs_later',true);
select set_config('dcc.qa.fs_req',:'fs_req',true);
select set_config('dcc.qa.fs_second',:'fs_second',true);
select set_config('dcc.qa.fs_next',:'fs_next',true);
do $$ begin
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2027-01-02","title":"QA FS"}'); raise exception 'FS missing Prepared By accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_submit(gen_random_uuid(),repeat('f',64),'fs',null,null,'{"registered":"2027-01-02","title":"QA FS","owner":"QA","docNo":"SLK-KTG1-FS-2027-001"}'); raise exception 'FS employee provided official number'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
insert into public.dcc_records(id,kind,payload,created_by,updated_by) values('qa-fs-existing','doc','{"docNo":"SLK-KTG1-FS-2027-005","serviceType":"fs","registered":"2027-01-01","title":"Existing FS"}','73000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001');
do $$ declare r uuid:=current_setting('dcc.qa.fs_req')::uuid; begin
 if (public.dcc_service_admin_action(r,1,'accept')->>'document_number') is distinct from 'SLK-KTG1-FS-2027-006' then raise exception 'FS historical seed incorrect'; end if;
 if exists(select 1 from public.dcc_records where id='service-request-'||r::text) then raise exception 'FS entered MDL before completion'; end if;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by) values('qa-fs-collision','doc','{"docNo":"SLK-KTG1-FS-2027-006"}','73000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001');
  raise exception 'Manual import reused allocated FS';
 exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_admin_action(:'fs_req',2,'revise','Correct subject');
reset role;
set local role service_role;
do $$ declare r uuid:=current_setting('dcc.qa.fs_req')::uuid; begin
 if (public.dcc_service_employee(r,repeat('f',64),'status')->>'document_number') is distinct from 'SLK-KTG1-FS-2027-006' then raise exception 'FS number not visible to employee'; end if;
 begin perform public.dcc_service_employee(r,repeat('f',64),'revise','{"registered":"2028-01-02","title":"QA FS","owner":"QA"}',3); raise exception 'FS year changed after allocation'; exception when invalid_parameter_value then null; end;
 begin perform public.dcc_service_employee(r,repeat('f',64),'revise','{"registered":"2027-02-02","title":"QA FS","owner":"QA","rackNo":"forged"}',3); raise exception 'FS employee revised internal field'; exception when invalid_parameter_value then null; end;
end $$;
select public.dcc_service_employee(:'fs_req',repeat('f',64),'revise','{"registered":"2027-02-02","title":"QA FS revised","owner":"QA Preparer"}',3);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','73000000-0000-0000-0000-000000000001',true);
do $$ declare r uuid:=current_setting('dcc.qa.fs_req')::uuid; s uuid:=current_setting('dcc.qa.fs_second')::uuid; n uuid:=current_setting('dcc.qa.fs_next')::uuid; begin
 if (public.dcc_service_admin_action(r,4,'accept')->>'document_number') is distinct from 'SLK-KTG1-FS-2027-006' then raise exception 'FS reapproval changed number'; end if;
 begin perform public.dcc_service_admin_action(r,5,'complete','','{"registered":"2027-02-02","title":"QA FS","owner":"QA","docNo":"SLK-KTG1-FS-2027-007"}'); raise exception 'FS altered assigned number accepted'; exception when invalid_parameter_value then null; end;
 if (public.dcc_service_admin_action(s,1,'accept')->>'document_number') is distinct from 'SLK-KTG1-FS-2027-007' then raise exception 'FS reset across months'; end if;
 perform public.dcc_service_admin_action(s,2,'cancel','Cancelled');
 if (public.dcc_service_admin_action(current_setting('dcc.qa.fs_later')::uuid,1,'accept')->>'document_number') is distinct from 'SLK-KTG1-FS-2027-008' then raise exception 'Cancelled FS number reused'; end if;
 if (public.dcc_service_admin_action(n,1,'accept')->>'document_number') is distinct from 'SLK-KTG1-FS-2028-001' then raise exception 'FS did not reset next year'; end if;
end $$;
select public.dcc_service_admin_action(:'fs_req',5,'complete','','{"registered":"2027-02-02","title":"QA FS revised","owner":"QA Preparer","docNo":"SLK-KTG1-FS-2027-006","rackNo":"FS-R1","hardCopy":"Yes"}');
select public.dcc_service_admin_action(:'fs_req',5,'complete','','{}');
do $$ declare r uuid:=current_setting('dcc.qa.fs_req')::uuid; begin
 if (select count(*) from public.dcc_records where id='service-request-'||r::text and payload->>'serviceType'='fs' and payload->>'docNo'='SLK-KTG1-FS-2027-006' and payload->>'rackNo'='FS-R1')<>1 then raise exception 'FS MDL registration incorrect'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.dcc_service_request_history where request_id=current_setting('dcc.qa.req')::uuid and event='Completed')<>1 then raise exception 'Completion audit duplicated'; end if;
 if (select count(*) from public.dcc_service_requests where status='Completed')<>3 then raise exception 'Missing final status'; end if;
end $$;
rollback;
\echo PASS: service request authorization, revision, mandatory completion, exact-once MDL, tracking privacy and audit
