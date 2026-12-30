-- Run after the real collaboration schema and staging-only MDL migration.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values('20000000-0000-0000-0000-000000000003');
insert into public.dcc_members(user_id,display_name)
 values('20000000-0000-0000-0000-000000000003','Ordinary member');
select set_config('dcc.mdl.old',(select r.id::text from public.dcc_letter_requests r where r.status='Issued' limit 1),true);
select set_config('dcc.mdl.new',(select r.id::text from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id where n.sequence_no=2),true);
select set_config('dcc.mdl.rollback',(select r.id::text from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id where n.sequence_no=3),true);
select set_config('dcc.mdl.new_number',(select allocated_letter_number from public.dcc_letter_requests where id=current_setting('dcc.mdl.new')::uuid),true);

do $$ begin
 if has_column_privilege('authenticated','public.dcc_records','letter_request_id','INSERT')
  or has_column_privilege('authenticated','public.dcc_records','letter_request_id','UPDATE') then
   raise exception 'FAIL: client can forge MDL source column';
 end if;
 if exists(select 1 from public.dcc_records where letter_request_id is not null) then
  raise exception 'FAIL: migration silently backfilled issued records';
 end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',true);
do $$
begin
 begin
  perform public.dcc_letter_issue(current_setting('dcc.mdl.new')::uuid,true);
  raise exception 'FAIL: non-admin issued a request';
 exception when insufficient_privilege then null; end;
 begin
  perform public.dcc_letter_sync_issued(current_setting('dcc.mdl.old')::uuid);
  raise exception 'FAIL: non-admin synced a request';
 exception when insufficient_privilege then null; end;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
   values('conflict-active','doc',jsonb_build_object('docNo',regexp_replace(current_setting('dcc.mdl.new_number'),'LTR-[A-Z0-9]+-','LTR-OTHER-')),
    auth.uid(),auth.uid());
  raise exception 'FAIL: manual document reused reserved sequence';
 exception when unique_violation then null; end;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
   values('spoof','doc',jsonb_build_object('docNo','OTHER-123','sourceRequestId',current_setting('dcc.mdl.old')),auth.uid(),auth.uid());
  raise exception 'FAIL: forged JSON relationship accepted';
 exception when invalid_parameter_value then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',true);
do $$
declare rid uuid:=current_setting('dcc.mdl.new')::uuid; rold uuid:=current_setting('dcc.mdl.old')::uuid; d record; mid text; original text;
begin
 if public.dcc_letter_admin_detail(rid)->'mdl_record_id'<>'null'::jsonb then raise exception 'FAIL: reservation was registered'; end if;
 if exists(select 1 from public.dcc_records where letter_request_id=rid) then raise exception 'FAIL: reservation was registered'; end if;
 perform public.dcc_letter_issue(rid,true);
 select * into strict d from public.dcc_records where letter_request_id=rid;
 original:=d.payload->>'docNo';
 if d.kind<>'doc' or d.created_by<>auth.uid() or d.updated_by<>auth.uid()
  or original<>current_setting('dcc.mdl.new_number')
  or d.payload->>'sourceRequestId'<>rid::text or d.payload->>'letterDate'<>'2098-01-01'
  or d.payload->>'category'<>'Letter / Correspondence' or d.payload->>'status'<>'Approved'
  or d.payload->>'direction'<>'Unspecified' or d.payload->>'title'<>'Concurrent test'
  or d.payload->>'owner'<>'Test' or d.payload->>'department'<>'Test'
  or d.payload ?| array['whatsapp','return_token','returnToken'] then
  raise exception 'FAIL: incorrect MDL mapping/attribution or private data copied';
 end if;
 if public.dcc_letter_admin_detail(rid)->>'mdl_record_id'<>d.id then raise exception 'FAIL: detail link missing'; end if;
 if not exists(select 1 from public.dcc_audit where record_id=d.id and action='INSERT' and actor_id=auth.uid()) then
  raise exception 'FAIL: MDL insert not audited';
 end if;
 begin
  perform public.dcc_letter_issue(rid,true);
  raise exception 'FAIL: issued twice';
 exception when raise_exception then
  if SQLERRM<>'Only reserved numbers can be issued' then raise; end if;
 end;
 mid:=public.dcc_letter_sync_issued(rid);
 if mid<>d.id then raise exception 'FAIL: idempotent sync created new record'; end if;
 mid:=public.dcc_letter_sync_issued(rold);
 if mid<>public.dcc_letter_sync_issued(rold) then raise exception 'FAIL: old request sync duplicated'; end if;
 if (select count(*) from public.dcc_records where letter_request_id=rold)<>1 then raise exception 'FAIL: old record sync missing'; end if;
 if not exists(select 1 from jsonb_array_elements(public.dcc_letter_admin_detail(rold)->'history') h where h->>'event_type'='MDL Registered') then
  raise exception 'FAIL: old-request registration audit missing';
 end if;
 begin
  update public.dcc_records set payload=payload||jsonb_build_object('docNo','CHANGED') where id=d.id;
  raise exception 'FAIL: issued number editable';
 exception when invalid_parameter_value then null; end;
 begin
  delete from public.dcc_records where id=d.id;
  raise exception 'FAIL: issued MDL deletable';
 exception when invalid_parameter_value then null; end;
 update public.dcc_records set payload=payload||jsonb_build_object('status','Archived','remarks','QA') where id=d.id;
 if not exists(select 1 from public.dcc_records where id=d.id and payload->>'docNo'=original and payload->>'status'='Archived' and version=2) then
  raise exception 'FAIL: ordinary edits or versioning broken';
 end if;
end $$;
reset role;

-- Force a write failure to prove that issuance and MDL creation are one transaction.
create function public.dcc_test_force_mdl_failure() returns trigger language plpgsql as $$
begin
 if new.letter_request_id is not null then raise exception 'Injected MDL insert failure'; end if;
 return new;
end $$;
create trigger dcc_test_mdl_failure before insert on public.dcc_records
 for each row execute function public.dcc_test_force_mdl_failure();
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
do $$
declare rid uuid:=current_setting('dcc.mdl.rollback')::uuid; d jsonb;
begin
 begin
  perform public.dcc_letter_issue(rid,true);
  raise exception 'FAIL: injected error did not roll back';
 exception when raise_exception then
  if SQLERRM<>'Injected MDL insert failure' then raise; end if;
 end;
 d:=public.dcc_letter_admin_detail(rid);
 if d->>'status'<>'Reserved' or d->>'mdl_record_id' is not null
  or exists(select 1 from jsonb_array_elements(d->'history') h where h->>'event_type'='Issued') then
  raise exception 'FAIL: issue status/history survived MDL failure';
 end if;
end $$;
reset role;
rollback;
\echo PASS: MDL atomic issuance, admin authorization, existing issued sync, audit attribution, data minimization and immutable issued identity.
