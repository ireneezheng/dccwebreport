-- Run against an empty disposable database initialized with the fixture and
-- supabase/letter-requests.sql. Roll back all fixture records when done.
\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
  ('10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values
  ('10000000-0000-0000-0000-000000000001','Test admin'),
  ('10000000-0000-0000-0000-000000000002','Test member');
insert into public.dcc_letter_admins(user_id) values ('10000000-0000-0000-0000-000000000001');
insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled)
  values (2099,'TEST-','/2099',4,1,true);
insert into public.dcc_records(id,kind,payload) values
  ('existing','doc','{"docNo":"test-0001/2099"}');

-- Public API callers have no direct table access or mutation RPC access.
set local role anon;
do $$
begin
  begin
    perform 1 from public.dcc_letter_requests;
    raise exception 'FAIL: anonymous table read was allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dcc_letter_submit('Anonymous','Test','Letter','Test','2099-01-01','6281200000000');
    raise exception 'FAIL: anonymous submission bypassed server';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Server-only submission produces a unique request ID and normalized contact.
set local role service_role;
select set_config('dcc.test.req1',public.dcc_letter_submit('Test employee','Maintenance','Letter','First','2099-01-01','0812 0000 0000')::text,true);
select set_config('dcc.test.req2',public.dcc_letter_submit('Test employee','Maintenance','Letter','Second','2099-01-01','+62 812 0000 0000')::text,true);
select set_config('dcc.test.req3',public.dcc_letter_submit('Test employee','Operation','Letter','Third','2099-01-01','6281200000000')::text,true);
select set_config('dcc.test.req4',public.dcc_letter_submit('Test employee','Operation','Letter','Fourth','2099-01-01','6281200000000')::text,true);
select set_config('dcc.test.req5',public.dcc_letter_submit('Test employee','Operation','Letter','Disabled series','2100-01-01','6281200000000')::text,true);
do $$
begin
  if current_setting('dcc.test.req1')=current_setting('dcc.test.req2') then raise exception 'FAIL: duplicate request IDs'; end if;
end $$;
reset role;

-- Invited ordinary DCC member cannot view or approve incoming requests.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
do $$
begin
  if public.dcc_letter_is_admin() or exists(select 1 from public.dcc_letter_requests) then raise exception 'FAIL: member saw admin data'; end if;
  begin
    perform public.dcc_letter_reserve(current_setting('dcc.test.req1')::uuid);
    raise exception 'FAIL: member was allowed to reserve';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Admin can view requests and transition by RPC, not direct UPDATE.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare
  r1 record;
  r2 record;
begin
  if not public.dcc_letter_is_admin() then raise exception 'FAIL: administrator not recognized'; end if;
  if (select whatsapp from public.dcc_letter_requests where id=current_setting('dcc.test.req1')::uuid)<>'6281200000000' then raise exception 'FAIL: contact normalization'; end if;
  begin
    update public.dcc_letter_requests set status='Rejected' where id=current_setting('dcc.test.req1')::uuid;
    raise exception 'FAIL: direct mutation allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dcc_letter_reserve(current_setting('dcc.test.req5')::uuid);
    raise exception 'FAIL: missing/disabled series allocated a number';
  exception when invalid_parameter_value then null; end;
  select * into r1 from public.dcc_letter_reserve(current_setting('dcc.test.req1')::uuid);
  select * into r2 from public.dcc_letter_reserve(current_setting('dcc.test.req2')::uuid);
  if r1.letter_number<>'TEST-0002/2099' or r2.letter_number<>'TEST-0003/2099' or r1.reused or r2.reused then
    raise exception 'FAIL: sequential allocation or Document Register collision check';
  end if;
  if length(r1.return_token)<>64 then raise exception 'FAIL: return link token missing'; end if;
  perform set_config('dcc.test.token1',r1.return_token,true);
  perform set_config('dcc.test.token2',r2.return_token,true);
  begin
    perform public.dcc_letter_reserve(current_setting('dcc.test.req1')::uuid);
    raise exception 'FAIL: reserved request was reallocated';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- Return requires the correct ID, token, status and employee confirmation.
set local role service_role;
do $$
begin
  begin
    perform public.dcc_letter_request_return(current_setting('dcc.test.req1')::uuid,'wrong','Cancelled',true);
    raise exception 'FAIL: wrong return token accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.dcc_letter_request_return(current_setting('dcc.test.req1')::uuid,current_setting('dcc.test.token1'),'Cancelled',false);
    raise exception 'FAIL: missing employee confirmation';
  exception when invalid_parameter_value then null; end;
  perform public.dcc_letter_request_return(current_setting('dcc.test.req1')::uuid,current_setting('dcc.test.token1'),'Unused',true);
  perform public.dcc_letter_request_return(current_setting('dcc.test.req2')::uuid,current_setting('dcc.test.token2'),'Unused',true);
end $$;
reset role;

-- Release first allocation; retain second when the return is declined.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare
  r3 record;
  rejected boolean := false;
begin
  begin
    perform public.dcc_letter_release(current_setting('dcc.test.req1')::uuid,false);
  exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'FAIL: release without admin confirmation'; end if;
  perform public.dcc_letter_release(current_setting('dcc.test.req1')::uuid,true);
  perform public.dcc_letter_decline_return(current_setting('dcc.test.req2')::uuid,'Letter still required');
  select * into r3 from public.dcc_letter_reserve(current_setting('dcc.test.req3')::uuid);
  if r3.letter_number<>'TEST-0002/2099' or not r3.reused then raise exception 'FAIL: returned number not reused'; end if;
  if not exists(select 1 from public.dcc_letter_request_history where request_id=current_setting('dcc.test.req1')::uuid and event_type='Reused') then
    raise exception 'FAIL: prior request reuse was not audited';
  end if;
  if (select count(*) from public.dcc_letter_requests q join public.dcc_letter_numbers n on n.id=q.number_id
       where n.letter_number='TEST-0002/2099' and q.status in ('Reserved','Issued','Return Requested'))<>1 then
    raise exception 'FAIL: multiple active holders';
  end if;
  perform set_config('dcc.test.token3',r3.return_token,true);
  perform public.dcc_letter_issue(current_setting('dcc.test.req3')::uuid,true);
  perform public.dcc_letter_reject(current_setting('dcc.test.req4')::uuid,'Incomplete request');
  if (select status from public.dcc_letter_requests where id=current_setting('dcc.test.req4')::uuid)<>'Rejected' then
    raise exception 'FAIL: rejection status';
  end if;
  if exists(select 1 from public.dcc_letter_request_history where actor_type='admin' and actor_id is distinct from '10000000-0000-0000-0000-000000000001'::uuid) then
    raise exception 'FAIL: admin attribution';
  end if;
  if exists(select 1 from public.dcc_letter_request_history where details::text like '%'||current_setting('dcc.test.token3')||'%') then
    raise exception 'FAIL: bearer token exposed in audit';
  end if;
end $$;
reset role;

set local role service_role;
do $$
begin
  begin
    perform public.dcc_letter_request_return(current_setting('dcc.test.req3')::uuid,current_setting('dcc.test.token3'),'Issued',true);
    raise exception 'FAIL: officially issued number accepted for return';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- Protect releases when the number has meanwhile appeared in the live register.
set local role service_role;
select public.dcc_letter_request_return(current_setting('dcc.test.req2')::uuid,current_setting('dcc.test.token2'),'Unused',true);
reset role;
insert into public.dcc_records(id,kind,payload) values
  ('issued-outside-request','doc','{"docNo":"TEST-0003/2099"}');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare blocked boolean := false;
begin
  begin
    perform public.dcc_letter_release(current_setting('dcc.test.req2')::uuid,true);
  exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'FAIL: registered number released'; end if;
end $$;
reset role;

rollback;
\echo PASS: access control, numbering, collision check, token validation, release, reuse, issued number lockout, audit
