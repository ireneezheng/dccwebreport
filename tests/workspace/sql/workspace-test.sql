-- Applies existing production schema to a disposable PostgreSQL fixture.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002'),('10000000-0000-0000-0000-000000000003');
insert into public.dcc_members(user_id,display_name) values
 ('10000000-0000-0000-0000-000000000001','Irene QA'),
 ('10000000-0000-0000-0000-000000000002','Colleague QA');

set local role anon;
do $$
begin
 begin
  perform 1 from public.dcc_records;
  raise exception 'FAIL: anonymous read';
 exception when insufficient_privilege then null; end;
 begin
  perform 1 from public.dcc_members;
  raise exception 'FAIL: anonymous member list read';
 exception when insufficient_privilege then null; end;
 begin
  perform public.dcc_choose_username('anonymous');
  raise exception 'FAIL: anonymous username change';
 exception when insufficient_privilege then null; end;
 begin
  perform public.dcc_login_rate_check(repeat('1',64),8,900);
  raise exception 'FAIL: public rate check allowed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Invited member A creates records; database overwrites forged attribution.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare d public.dcc_records%rowtype;
begin
 if not public.dcc_is_member() then raise exception 'FAIL: member access'; end if;
 if public.dcc_choose_username(' Irene_QA ')<>'irene_qa' then raise exception 'FAIL: username normalization'; end if;
 begin
  perform public.dcc_choose_username('!invalid');
  raise exception 'FAIL: invalid username accepted';
 exception when raise_exception then
  if SQLERRM='FAIL: invalid username accepted' then raise; end if;
 end;
 insert into public.dcc_records(id,kind,payload,created_by,updated_by,version)
 values ('doc-qa','doc','{"docNo":"QA-001","title":"Procedure","status":"Draft"}',
   '10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002',99)
 returning * into d;
 if d.version<>1 or d.created_by<>'10000000-0000-0000-0000-000000000001'::uuid or d.updated_by<>d.created_by then
  raise exception 'FAIL: record attribution or version can be forged';
 end if;
 insert into public.dcc_records(id,kind,payload,created_by,updated_by)
 values ('act-qa','act','{"date":"2026-12-29","type":"Document Review","quantity":3,"minutes":30,"status":"Ongoing"}',auth.uid(),auth.uid());
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
  values ('dup-qa','doc','{"docNo":" qa-001 "}',auth.uid(),auth.uid());
  raise exception 'FAIL: duplicate normalized document number';
 exception when unique_violation then null; end;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
  values ('blank-qa','doc','{"docNo":" "}',auth.uid(),auth.uid());
  raise exception 'FAIL: blank document number';
 exception when check_violation then null; end;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
  values ('array-qa','act','[]',auth.uid(),auth.uid());
  raise exception 'FAIL: JSON array accepted as record';
 exception when check_violation then null; end;
end $$;
reset role;

-- Outside accounts have no member/data/audit privileges under RLS.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
do $$
begin
 if public.dcc_is_member() or exists(select 1 from public.dcc_records) or exists(select 1 from public.dcc_members) or exists(select 1 from public.dcc_audit) then
  raise exception 'FAIL: uninvited account sees shared workspace';
 end if;
 begin
  insert into public.dcc_members(user_id,display_name) values (auth.uid(),'Unauthorized');
  raise exception 'FAIL: self-enrollment';
 exception when insufficient_privilege then null; end;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
  values (' outsider','act','{}',auth.uid(),auth.uid());
  raise exception 'FAIL: outsider inserted record';
 exception when raise_exception then
  if SQLERRM='FAIL: outsider inserted record' then raise; end if;
 when insufficient_privilege then null; end;
end $$;
reset role;

-- Approved member B can edit shared records; stale optimistic version cannot.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
do $$
declare d public.dcc_records%rowtype; changed integer;
begin
 if (select count(*) from public.dcc_records)<>2 then raise exception 'FAIL: shared records visibility'; end if;
 begin
  perform public.dcc_choose_username('IRENE_QA');
  raise exception 'FAIL: duplicate case-insensitive username';
 exception when unique_violation then null; end;
 perform public.dcc_choose_username('colleague_qa');
 update public.dcc_records set payload='{"docNo":"QA-001","title":"Revised procedure","status":"Approved"}',
   created_by=auth.uid(),version=999
 where id='doc-qa' and version=1 returning * into d;
 if d.version<>2 or d.created_by<>'10000000-0000-0000-0000-000000000001'::uuid or d.updated_by<>auth.uid() then
  raise exception 'FAIL: update attribution or version';
 end if;
 update public.dcc_records set payload='{"docNo":"QA-001","title":"Stale edit"}'
 where id='doc-qa' and version=1;
 get diagnostics changed=row_count;
 if changed<>0 then raise exception 'FAIL: stale edit overwritten'; end if;
 begin
  update public.dcc_records set id='changed-id' where id='doc-qa';
  raise exception 'FAIL: identity mutation';
 exception when raise_exception then if SQLERRM='FAIL: identity mutation' then raise; end if; end;
 if not exists(select 1 from public.dcc_audit where record_id='doc-qa' and action='UPDATE'
   and actor_id=auth.uid() and before_value->>'status'='Draft' and after_value->>'status'='Approved') then
  raise exception 'FAIL: update audit history';
 end if;
 begin
  delete from public.dcc_audit where record_id='doc-qa';
  raise exception 'FAIL: audit deletion by member';
 exception when insufficient_privilege then null; end;
 delete from public.dcc_records where id='act-qa' and version=1;
 if not exists(select 1 from public.dcc_audit where record_id='act-qa' and action='DELETE' and actor_id=auth.uid()) then
  raise exception 'FAIL: delete audit missing';
 end if;
end $$;

-- Realtime presence policy is exercised against the fixture (not a live socket).
select set_config('request.realtime.topic','dcc-team-presence',true);
insert into realtime.messages(extension) values ('presence');
do $$ begin
 if (select count(*) from realtime.messages)<>1 then raise exception 'FAIL: approved presence access'; end if;
 begin
  insert into realtime.messages(extension) values ('broadcast');
  raise exception 'FAIL: disallowed extension';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.realtime.topic','wrong-topic',true);
do $$ begin
 if exists(select 1 from realtime.messages) then raise exception 'FAIL: other topic visibility'; end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
select set_config('request.realtime.topic','dcc-team-presence',true);
do $$ begin
 if exists(select 1 from realtime.messages) then raise exception 'FAIL: uninvited presence read'; end if;
 begin
  insert into realtime.messages(extension) values ('presence');
  raise exception 'FAIL: uninvited presence publish';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Only trusted server may use the login throttle; window reset works.
set local role service_role;
do $$
declare first_ok boolean; second_ok boolean; third_ok boolean;
begin
 first_ok:=public.dcc_login_rate_check(repeat('a',64),2,900);
 second_ok:=public.dcc_login_rate_check(repeat('a',64),2,900);
 third_ok:=public.dcc_login_rate_check(repeat('a',64),2,900);
 if not first_ok or not second_ok or third_ok then raise exception 'FAIL: login rate limit'; end if;
end $$;
reset role;
update public.dcc_login_rate_limits set window_start=now()-interval '16 minutes' where bucket_hash=repeat('a',64);
set local role service_role;
do $$ begin
 if not public.dcc_login_rate_check(repeat('a',64),2,900) then raise exception 'FAIL: login limit window reset'; end if;
end $$;
reset role;
rollback;
\echo PASS: membership RLS, username, document constraints, attribution, shared edits, audit, presence policy, login throttle
