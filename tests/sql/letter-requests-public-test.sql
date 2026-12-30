-- Run after letter-requests-public.sql on the disposable test database only.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values
 ('30000000-0000-0000-0000-000000000001'),('30000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values
 ('30000000-0000-0000-0000-000000000001','API test admin'),('30000000-0000-0000-0000-000000000002','API test member');
insert into public.dcc_letter_admins(user_id) values ('30000000-0000-0000-0000-000000000001');
insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled)
 values (2097,'API-','/2097',4,1,true);

set local role service_role;
do $$
declare a uuid; b uuid; first_ok boolean; second_ok boolean; third_ok boolean;
begin
 first_ok:=public.dcc_letter_public_rate_check(repeat('a',64),2,600);
 second_ok:=public.dcc_letter_public_rate_check(repeat('a',64),2,600);
 third_ok:=public.dcc_letter_public_rate_check(repeat('a',64),2,600);
 if not first_ok or not second_ok or third_ok then
   raise exception 'FAIL: rate limit';
 end if;
 a:=public.dcc_letter_submit_public('77777777-0000-0000-0000-000000000001','Employee','Test','Letter','Request one','2097-01-01','6281200000000');
 b:=public.dcc_letter_submit_public('77777777-0000-0000-0000-000000000001','Employee','Test','Letter','Request one','2097-01-01','6281200000000');
 if a is distinct from b then raise exception 'FAIL: idempotent submission'; end if;
 perform set_config('dcc.test.public_id',a::text,true);
 begin
  perform public.dcc_letter_submit_public('77777777-0000-0000-0000-000000000001','Employee','Test','Letter','Changed','2097-01-01','6281200000000');
  raise exception 'FAIL: changed payload accepted for same submission key';
 exception when invalid_parameter_value then null; end;
end $$;
reset role;

set local role anon;
do $$
begin
 begin
  perform public.dcc_letter_submit_public('77777777-0000-0000-0000-000000000002','Employee','Test','Letter','Test','2097-01-01','6281200000000');
  raise exception 'FAIL: anonymous RPC access';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000002',true);
do $$
begin
 begin
  perform public.dcc_letter_admin_queue(0,100);
  raise exception 'FAIL: ordinary member accessed queue';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000001',true);
do $$
declare row_json jsonb; item jsonb; reserved record;
begin
 select q.item into row_json from public.dcc_letter_admin_queue(0,100) as q(item)
   where q.item->>'id'=current_setting('dcc.test.public_id');
 if row_json is null or row_json ? 'return_token' then raise exception 'FAIL: queue token isolation'; end if;
 select * into reserved from public.dcc_letter_reserve(current_setting('dcc.test.public_id')::uuid);
 item:=public.dcc_letter_admin_detail(current_setting('dcc.test.public_id')::uuid);
 if item->>'return_token' is distinct from reserved.return_token then raise exception 'FAIL: selected detail missing return token'; end if;
 if jsonb_array_length(item->'history')<>2 then raise exception 'FAIL: history count'; end if;
 perform set_config('dcc.test.public_token',reserved.return_token,true);
 begin
  perform 1 from public.dcc_letter_requests;
  raise exception 'FAIL: direct request table read allowed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role service_role;
do $$
begin
 perform public.dcc_letter_return_public(current_setting('dcc.test.public_id')::uuid,current_setting('dcc.test.public_token'),'Cancelled',true);
 perform public.dcc_letter_return_public(current_setting('dcc.test.public_id')::uuid,current_setting('dcc.test.public_token'),'Cancelled',true);
 begin
  perform public.dcc_letter_return_public(current_setting('dcc.test.public_id')::uuid,'wrong','Cancelled',true);
  raise exception 'FAIL: invalid token accepted';
 exception when invalid_parameter_value then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000001',true);
do $$
declare item jsonb;
begin
 item:=public.dcc_letter_admin_detail(current_setting('dcc.test.public_id')::uuid);
 if item->>'return_token' is not null or jsonb_array_length(item->'history')<>3 then
   raise exception 'FAIL: duplicate return audit or token exposed in non-reserved state';
 end if;
 perform public.dcc_letter_release(current_setting('dcc.test.public_id')::uuid,true);
 item:=public.dcc_letter_admin_detail(current_setting('dcc.test.public_id')::uuid);
 if item->>'status'<>'Available' or item->>'is_available'<>'true' then raise exception 'FAIL: released number unavailable'; end if;
end $$;
reset role;
insert into public.dcc_records(id,kind,payload) values ('api-register-collision','doc','{"docNo":"API-0001/2097"}');
set local role authenticated;
select set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000001',true);
do $$
begin
 if public.dcc_letter_admin_detail(current_setting('dcc.test.public_id')::uuid)->>'is_available'<>'false' then
   raise exception 'FAIL: Document Register collision marked available';
 end if;
end $$;
reset role;
rollback;
\echo PASS: public API idempotency, rate limit, admin RPC access, token isolation and available-pool accuracy
