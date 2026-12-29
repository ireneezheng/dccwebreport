-- Test the new format after legacy migrations and format upgrade.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values
 ('40000000-0000-0000-0000-000000000001'),('40000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values
 ('40000000-0000-0000-0000-000000000001','Format admin'),('40000000-0000-0000-0000-000000000002','Format member');
insert into public.dcc_letter_admins(user_id) values ('40000000-0000-0000-0000-000000000001');

-- Check all twelve Roman months and annual sequence formatting deterministically,
-- including the user's example as an assertion only, never as stored data.
do $$
declare m integer; roman text[]:=array['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
begin
 for m in 1..12 loop
  if public.dcc_letter_format_number('SLK-KTG1-GEN-ST-LTR-','GOV',make_date(2026,m,1),207)
     <> 'SLK-KTG1-GEN-ST-LTR-GOV-2026-'||roman[m]||'-207' then
   raise exception 'FAIL: Roman month %',m;
  end if;
 end loop;
 if public.dcc_letter_format_number('SLK-KTG1-GEN-ST-LTR-','GEN','2027-01-01',1)
    <> 'SLK-KTG1-GEN-ST-LTR-GEN-2027-I-1' then raise exception 'FAIL: new-year formatting'; end if;
end $$;

-- Real server-clock allocation test. Seed a synthetic returned sequence 2
-- bearing a different month and code; seed another from the previous year.
do $$
declare d date:=(statement_timestamp() at time zone 'Asia/Jakarta')::date;
 y integer:=extract(year from d)::integer;
 alt_date date:=make_date(y,case when extract(month from d)=1 then 2 else extract(month from d)::integer-1 end,1);
 oldid uuid; old_number text; previous_id uuid; previous_number text;
begin
 insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled)
 values(y,'TEST-SLK-KTG1-GEN-ST-LTR-','',1,3,true),(y-1,'TEST-SLK-KTG1-GEN-ST-LTR-','',1,2,true);
 old_number:=public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','GOV',alt_date,2);
 insert into public.dcc_letter_numbers(series_year,sequence_no,letter_number)
 values(y,2,old_number) returning id into oldid;
 insert into public.dcc_letter_requests(id,requester_name,department,letter_type,subject,letter_date,whatsapp,
   status,number_id,allocated_letter_number,letter_code,allocated_at,return_token,return_reason,return_unused_confirmed)
 values('44444444-0000-0000-0000-000000000001','Synthetic','Test','Letter','Old released request',alt_date,'6281200000000',
   'Available',oldid,old_number,'GOV',alt_date::timestamp at time zone 'Asia/Jakarta',repeat('1',64),'Unused',true);
 previous_number:=public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','GOV',make_date(y-1,12,1),1);
 insert into public.dcc_letter_numbers(series_year,sequence_no,letter_number)
 values(y-1,1,previous_number) returning id into previous_id;
 insert into public.dcc_letter_requests(id,requester_name,department,letter_type,subject,letter_date,whatsapp,
   status,number_id,allocated_letter_number,letter_code,allocated_at,return_token,return_reason,return_unused_confirmed)
 values('44444444-0000-0000-0000-000000000002','Synthetic','Test','Letter','Last year',make_date(y-1,12,1),'6281200000000',
   'Available',previous_id,previous_number,'GOV',make_date(y-1,12,1)::timestamp at time zone 'Asia/Jakarta',repeat('2',64),'Unused',true);
 -- Same sequence exists under a different category/month in Document Register.
 insert into public.dcc_records(id,kind,payload) values('format-register','doc',
   jsonb_build_object('docNo',public.dcc_letter_format_number('SLK-KTG1-GEN-ST-LTR-','OTHER',alt_date,3)));
 perform set_config('dcc.format.old_number',old_number,true);
 perform set_config('dcc.format.year',y::text,true);
 perform set_config('dcc.format.expected_reuse',public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','GEN',d,2),true);
 perform set_config('dcc.format.expected_fresh',public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','HR',d,4),true);
 perform set_config('dcc.format.expected_next',public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','GOV',d,5),true);
 perform set_config('dcc.format.expected_again',public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','GEN',d,4),true);
end $$;

set local role service_role;
select set_config('dcc.format.r1',public.dcc_letter_submit('Test','Test','Letter','First','2099-01-01','6281200000000')::text,true);
select set_config('dcc.format.r2',public.dcc_letter_submit('Test','Test','Letter','Second','2099-01-02','6281200000000')::text,true);
select set_config('dcc.format.r3',public.dcc_letter_submit('Test','Test','Letter','Third','2099-01-03','6281200000000')::text,true);
select set_config('dcc.format.r4',public.dcc_letter_submit('Test','Test','Letter','Fourth','2099-01-04','6281200000000')::text,true);
reset role;

set local role anon;
do $$ begin
 begin
  perform public.dcc_letter_reserve(current_setting('dcc.format.r1')::uuid,'GEN');
  raise exception 'FAIL: anonymous reservation';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
  perform public.dcc_letter_reserve(current_setting('dcc.format.r1')::uuid,'GEN');
  raise exception 'FAIL: regular member reservation';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000001',true);
do $$
declare r record; former jsonb; item jsonb;
begin
 if public.dcc_letter_admin_detail('44444444-0000-0000-0000-000000000002')->>'is_available'<>'false' then
  raise exception 'FAIL: previous year sequence is available';
 end if;
 begin
  perform public.dcc_letter_reserve(current_setting('dcc.format.r1')::uuid,'GOV-XII');
  raise exception 'FAIL: invalid code';
 exception when invalid_parameter_value then null; end;
 select * into r from public.dcc_letter_reserve(current_setting('dcc.format.r1')::uuid,' gen ');
 if not r.reused or r.letter_number<>current_setting('dcc.format.expected_reuse') then
  raise exception 'FAIL: updated month/code reuse %',r.letter_number;
 end if;
 former:=public.dcc_letter_admin_detail('44444444-0000-0000-0000-000000000001');
 if former->>'letter_number'<>current_setting('dcc.format.old_number')
    or former->>'is_available'<>'false'
    or not exists(select 1 from jsonb_array_elements(former->'history') h
      where h->>'event_type'='Reused' and h->'details'->>'reassigned_letter_number'=current_setting('dcc.format.expected_reuse')) then
  raise exception 'FAIL: prior snapshot or reuse audit changed';
 end if;
 item:=public.dcc_letter_admin_detail(current_setting('dcc.format.r1')::uuid);
 if item->>'letter_code'<>'GEN' or item->>'letter_number'<>current_setting('dcc.format.expected_reuse')
    or item->>'letter_date'<>'2099-01-01' then raise exception 'FAIL: approval date vs letter date'; end if;
 if not exists(select 1 from public.dcc_letter_admin_queue(0,500) q
    where q->>'id'='44444444-0000-0000-0000-000000000001' and q->>'letter_number'=current_setting('dcc.format.old_number')) then
   raise exception 'FAIL: queue historical snapshot';
 end if;
 select * into r from public.dcc_letter_reserve(current_setting('dcc.format.r2')::uuid,'HR');
 if r.reused or r.letter_number<>current_setting('dcc.format.expected_fresh') then
  raise exception 'FAIL: same-year register collision or counter';
 end if;
 perform set_config('dcc.format.token2',r.return_token,true);
 select * into r from public.dcc_letter_reserve(current_setting('dcc.format.r3')::uuid,'GOV');
 if r.reused or r.letter_number<>current_setting('dcc.format.expected_next') then
  raise exception 'FAIL: shared counter across letter codes';
 end if;
 perform public.dcc_letter_issue(current_setting('dcc.format.r3')::uuid,true);
end $$;
reset role;

set local role service_role;
select public.dcc_letter_request_return(current_setting('dcc.format.r2')::uuid,current_setting('dcc.format.token2'),'Unused',true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000001',true);
select public.dcc_letter_release(current_setting('dcc.format.r2')::uuid,true);
do $$
declare r record;
begin
 select * into r from public.dcc_letter_reserve(current_setting('dcc.format.r4')::uuid,'GEN');
 if not r.reused or r.letter_number<>current_setting('dcc.format.expected_again') then
  raise exception 'FAIL: actual release and changed-code reuse';
 end if;
 if public.dcc_letter_admin_detail(current_setting('dcc.format.r2')::uuid)->>'letter_number'<>current_setting('dcc.format.expected_fresh') then
  raise exception 'FAIL: actual release lost prior letter number';
 end if;
end $$;
reset role;
do $$ begin
 if (select next_sequence from public.dcc_letter_number_series where series_year=current_setting('dcc.format.year')::integer)<>6 then
  raise exception 'FAIL: reused number incremented annual counter';
 end if;
end $$;
rollback;
\echo PASS: annual format, all Roman months, approval date, code change, historical snapshots, register collisions, cross-year isolation, actual release/reuse and admin authorization.
