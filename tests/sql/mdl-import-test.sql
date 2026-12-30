-- Only disposable test DB. Run after letter-requests-mdl.sql and prior tests.
begin;
do $$
declare
 y integer:=extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer;
 n text:='TEST-SLK-KTG1-GEN-ST-LTR-'; base jsonb:='{"title":"Synthetic import","registered":"2026-12-29","category":"Letter / Correspondence","direction":"Outgoing","status":"Approved","revision":"00"}';
 batch jsonb; preview jsonb; result jsonb; ledger text;
 old_count bigint; old_next bigint;
 actor uuid:='20000000-0000-0000-0000-000000000001';
begin
 select count(*) into old_count from public.dcc_records;
 select s.next_sequence into old_next from public.dcc_letter_number_series s where s.series_year=y;
 select letter_number into ledger from public.dcc_letter_numbers where series_year=y limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 batch:=jsonb_build_array(
  base||jsonb_build_object('docNo',n||'GOV-'||y||'-I-900001','created_by','forged'),
  base||jsonb_build_object('docNo',n||'GEN-'||y||'-II-900001'),
  base||jsonb_build_object('docNo',ledger),
  base||jsonb_build_object('docNo','SLK-KTG1-GEN-ST-LTR-GEN-'||y||'-I-900002'),
  base||jsonb_build_object('docNo','MDL-BAD-DATE','registered','2026-02-31'),
  base||jsonb_build_object('docNo',n||'GOV-2198-I-25'),
  base||jsonb_build_object('docNo','MDL-IMPORT-PLAIN'));
 preview:=public.dcc_mdl_import_documents(batch,false);
 if (preview->0->>'status')<>'ready' or (preview->1->>'status')<>'duplicate'
  or (preview->2->>'status')<>'duplicate' or (preview->3->>'status')<>'invalid'
  or (preview->4->>'status')<>'invalid' or (preview->5->>'status')<>'ready'
  or (preview->6->>'status')<>'ready' then raise exception 'Unexpected import preview: %',preview; end if;
 if (select count(*) from public.dcc_records)<>old_count or
 (select s.next_sequence from public.dcc_letter_number_series s where s.series_year=y)<>old_next then raise exception 'Preview changed data';end if;
 result:=public.dcc_mdl_import_documents(batch,true);
 if (select count(*) from jsonb_array_elements(result) x where x->>'status'='imported')<>3 then raise exception 'Unexpected commit: %',result;end if;
 if (select s.next_sequence from public.dcc_letter_number_series s where s.series_year=y)<>900002 then raise exception 'Current year high-water not updated';end if;
 if exists(select 1 from public.dcc_letter_number_series where series_year=2198) then raise exception 'Import initialized an unconfigured year';end if;
 insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled) values(2198,n,'',1,1,false);
 if (select s.next_sequence from public.dcc_letter_number_series s where s.series_year=2198)<>26 then raise exception 'New year ignored imported sequence';end if;
 if (select count(*) from public.dcc_audit where actor_id=actor and action='INSERT' and after_value->>'importSource'='Excel/CSV')<>3 then raise exception 'Missing importer audit';end if;
 if exists(select 1 from public.dcc_records where payload->>'importSource'='Excel/CSV' and (created_by<>actor or payload ? 'created_by')) then raise exception 'Attribution forged';end if;
 result:=public.dcc_mdl_import_documents(batch,true);
 if exists(select 1 from jsonb_array_elements(result) x where x->>'status'='imported') or (select count(*) from public.dcc_records)<>old_count+3 then raise exception 'Repeated import created duplicate';end if;
 if has_function_privilege('anon','public.dcc_mdl_import_documents(jsonb,boolean)','execute') then raise exception 'Public import grant';end if;
 perform set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000099',true);
 begin perform public.dcc_mdl_import_documents(batch,false);raise exception 'Nonmember allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;
select 'PASS: import preview, duplicate/ledger checks, invalid dates, stage separation, year counters, audits, future series and access';
