-- Disposable DB only, after the obsolete migration.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
do $$
declare a uuid; b uuid; n record; m record; d jsonb;
begin
 select i.id into a from public.dcc_letter_admin_queue() as t(q)
 cross join lateral (select (q->>'id')::uuid as id) i where q->>'subject'='Legacy available fixture' limit 1;
 if a is null then raise exception 'FAIL: legacy record missing'; end if;
 d:=public.dcc_letter_admin_detail(a);
 if d->>'status'<>'Obsolete' or d->>'is_available'<>'false' then raise exception 'FAIL: legacy status not migrated'; end if;
end $$;
reset role;
select set_config('dcc.obsolete.a',public.dcc_letter_submit('QA','QA','Letter','Return obsolete test','2098-01-01','6281200000000')::text,true);
select set_config('dcc.obsolete.b',public.dcc_letter_submit('QA','QA','Letter','Next fresh test','2098-01-01','6281200000000')::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
select set_config('dcc.obsolete.token',return_token,true) from public.dcc_letter_reserve(current_setting('dcc.obsolete.a')::uuid,'GOV');
reset role;
set local role service_role;
select public.dcc_letter_return_public(current_setting('dcc.obsolete.a')::uuid,current_setting('dcc.obsolete.token'),'Unused',true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
do $$
declare a uuid:=current_setting('dcc.obsolete.a')::uuid; b uuid:=current_setting('dcc.obsolete.b')::uuid; d jsonb; fresh record; seq1 bigint; seq2 bigint;
begin
 perform public.dcc_letter_release(a,true);
 d:=public.dcc_letter_admin_detail(a);
 if d->>'status'<>'Obsolete' or d->>'is_available'<>'false' or d->>'return_token' is not null
  or not exists(select 1 from jsonb_array_elements(d->'history') h where h->>'event_type'='Obsolete') then raise exception 'FAIL: obsolete status/history'; end if;
 select * into fresh from public.dcc_letter_reserve(b,'GEN');
 seq1:=substring(d->>'letter_number' from '[0-9]+$')::bigint;
 seq2:=substring(fresh.letter_number from '[0-9]+$')::bigint;
 if fresh.reused or seq2<=seq1 then raise exception 'FAIL: obsolete number was reused'; end if;
 begin
  insert into public.dcc_records(id,kind,payload,created_by,updated_by)
  values('obsolete-mdl-conflict','doc',jsonb_build_object('docNo',d->>'letter_number'),auth.uid(),auth.uid());
  raise exception 'FAIL: obsolete number accepted by manual MDL';
 exception when unique_violation then null; end;
end $$;
reset role;
rollback;
select 'PASS: legacy Available migration, approved return becomes Obsolete, permanent nonreuse, audit and MDL collision protection';
