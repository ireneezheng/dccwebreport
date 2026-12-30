-- READ ONLY. Run against the intended PRODUCTION workspace only.
-- No rows are inserted, updated, or deleted. No names, subjects, phone numbers,
-- auth IDs, passwords, or other real document contents are returned.
begin read only;
with matched as (
 select (m.parts)[1] test_prefix,(m.parts)[2]::integer yr,((m.parts)[3])::numeric seq
 from public.dcc_records r
 cross join lateral regexp_match(upper(btrim(r.payload->>'docNo')),
   '^(TEST-)?SLK-KTG1-GEN-ST-LTR-[A-Z0-9]{1,12}-([0-9]{4})-[IVX]{1,4}-([0-9]{1,19})$') m(parts)
 where r.kind='doc'
), duplicates as (
 select yr,seq,count(*) occurrences from matched group by yr,seq having count(*)>1
), request_relations as (
 select unnest(array['dcc_letter_admins','dcc_letter_number_series','dcc_letter_numbers','dcc_letter_requests',
 'dcc_letter_request_history','dcc_letter_public_rate_limits','dcc_letter_submission_keys','dcc_zoom_accounts',
 'dcc_zoom_requests','dcc_zoom_history','dcc_zoom_account_history','dcc_zoom_manual_meetings']) rel
), base_relations as (
 select c.relname,c.relrowsecurity from pg_catalog.pg_class c
 join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('dcc_members','dcc_records','dcc_audit')
)
select
 (select count(*) from public.dcc_members) as workspace_members,
 (select count(*) from public.dcc_records where kind='doc') as document_records,
 (select count(*) from public.dcc_records where kind='act') as activity_records,
 (select count(*)=3 and coalesce(bool_and(relrowsecurity),false) from base_relations) as workspace_rls_enabled,
 (select count(*) from request_relations where to_regclass('public.'||rel) is not null) as existing_request_tables,
 (select count(*) from matched where test_prefix is not null) as test_number_records,
 (select count(*) from duplicates) as duplicate_annual_sequence_groups,
 (select count(*) from matched where seq<1 or seq>=9223372036854775807::numeric) as invalid_sequence_records,
 (select count(*) from matched where yr=2026 and test_prefix is null) as official_2026_records,
 (select max(seq) from matched where yr=2026 and test_prefix is null) as highest_2026_sequence,
 (select count(*) from matched where yr=2027 and test_prefix is null) as official_2027_records,
 (select max(seq) from matched where yr=2027 and test_prefix is null) as highest_2027_sequence;
commit;
