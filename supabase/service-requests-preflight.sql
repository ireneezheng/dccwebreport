-- Read only: no records, member identities, or credentials are returned.
begin read only;
select
 to_regclass('public.dcc_members') is not null as members_ready,
 to_regclass('public.dcc_records') is not null as records_ready,
 to_regprocedure('public.dcc_is_member()') is not null as membership_check_ready,
 to_regclass('public.dcc_unique_document_number') is not null as unique_number_ready,
 exists(select 1 from pg_trigger where tgrelid=to_regclass('public.dcc_records') and tgname='dcc_stamp_record_write' and tgenabled in ('O','A')) as record_attribution_ready,
 2=(select count(*) from pg_class where oid in (to_regclass('public.dcc_members'),to_regclass('public.dcc_records')) and relrowsecurity) as workspace_rls_ready,
 to_regclass('public.dcc_service_requests') is not null as services_already_installed;
commit;
