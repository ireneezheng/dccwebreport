#!/usr/bin/env bash
# Runs only against a disposable local PostgreSQL instance, not a live Supabase DB.
set -euo pipefail
: "${DCC_TEST_DATABASE_URL:?Set a local disposable PostgreSQL database URL}"
case "$DCC_TEST_DATABASE_URL" in
  postgresql://*@127.0.0.1:*/*|postgresql://*@localhost:*/*) ;;
  *) echo "Refusing a non-local database URL" >&2; exit 2 ;;
esac
[[ "${DCC_DISPOSABLE_TEST_DATABASE:-}" == "yes" ]] || {
  echo "Set DCC_DISPOSABLE_TEST_DATABASE=yes only for an empty disposable instance." >&2; exit 2;
}
cd "$(dirname "$0")/../.."
psql_safe() { psql -X -v ON_ERROR_STOP=1 "$DCC_TEST_DATABASE_URL" "$@"; }
psql_safe -f tests/sql/letter-requests-fixture.sql
psql_safe -f supabase/letter-requests.sql
psql_safe -f tests/sql/letter-requests-test.sql
psql_safe -f supabase/letter-requests-public.sql
psql_safe -f tests/sql/letter-requests-public-test.sql
# Mimic the exact unused Step 5 staging series before applying the new format.
psql_safe -c "insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled) values (2026,'TEST-','/DCC/2026',4,1,true),(2027,'TEST-','/DCC/2027',4,1,true);"
psql_safe -f supabase/letter-requests-format.sql
psql_safe <<'SQL'
do $$ begin
  if (select count(*) from public.dcc_letter_number_series where series_year in (2026,2027)
      and prefix='TEST-SLK-KTG1-GEN-ST-LTR-' and suffix='' and pad_width=1 and next_sequence=1 and enabled)<>2 then
    raise exception 'FAIL: unused staging series was not upgraded safely';
  end if;
end $$;
delete from public.dcc_letter_number_series where series_year in (2026,2027);
SQL
psql_safe -f tests/sql/letter-requests-format-test.sql

# A real concurrent test: two authenticated admins, separate sessions,
# overlapping transactions. First transaction holds its series lock briefly.
psql_safe <<'SQL'
insert into auth.users(id) values
  ('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values
  ('20000000-0000-0000-0000-000000000001','Concurrent admin 1'),
  ('20000000-0000-0000-0000-000000000002','Concurrent admin 2');
insert into public.dcc_letter_admins(user_id) select user_id from public.dcc_members;
insert into public.dcc_letter_number_series(series_year,prefix,suffix,pad_width,next_sequence,enabled)
  values (extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer,'TEST-SLK-KTG1-GEN-ST-LTR-','',1,1,true);
SQL
submit() {
  psql_safe -qAt -c "select public.dcc_letter_submit('Test','Test','Letter','Concurrent test','2098-01-01','6281200000000');"
}
reserve() {
  local request_id="$1" admin_id="$2" hold_seconds="$3"
  psql_safe -qAt <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','$admin_id',true);
select letter_number from public.dcc_letter_reserve('$request_id'::uuid,case when '$admin_id' like '%001' then 'GOV' else 'GEN' end);
select pg_sleep($hold_seconds);
commit;
SQL
}
first="$(submit)"
second="$(submit)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
reserve "$first" "20000000-0000-0000-0000-000000000001" 2 >"$tmp/first" &
one=$!
sleep 0.2
reserve "$second" "20000000-0000-0000-0000-000000000002" 0 >"$tmp/second" &
two=$!
wait "$one"
wait "$two"
psql_safe <<'SQL'
do $$
begin
  if (select count(*) from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id
      where n.series_year=extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer and r.status='Reserved')<>2 then
    raise exception 'FAIL: concurrent reservations did not both succeed';
  end if;
  if (select count(distinct n.letter_number) from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id
      where n.series_year=extract(year from (statement_timestamp() at time zone 'Asia/Jakarta'))::integer and r.status='Reserved')<>2 then
    raise exception 'FAIL: concurrent reservation allocated duplicate numbers';
  end if;
  if (select count(distinct n.sequence_no) from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id
      where r.status='Reserved')<>2 then raise exception 'FAIL: concurrent category changes duplicated sequence'; end if;
end $$;
SQL

# Two approvals of the SAME request: precisely one must succeed.
third="$(submit)"
reserve "$third" "20000000-0000-0000-0000-000000000001" 2 >"$tmp/third-1" 2>&1 &
one=$!
sleep 0.2
reserve "$third" "20000000-0000-0000-0000-000000000002" 0 >"$tmp/third-2" 2>&1 &
two=$!
set +e
wait "$one"; status_one=$?
wait "$two"; status_two=$?
set -e
if [[ ("$status_one" == 0 && "$status_two" == 0) || ("$status_one" != 0 && "$status_two" != 0) ]]; then
  cat "$tmp/third-1" "$tmp/third-2" >&2
  echo "FAIL: simultaneous approval of one request should succeed exactly once" >&2
  exit 1
fi
if ! grep -q 'Only pending requests can be reserved' "$tmp/third-1" "$tmp/third-2"; then
  echo "FAIL: duplicate approval failed for an unexpected reason" >&2
  exit 1
fi
echo "PASS: overlapping reservations are unique; duplicate approval is blocked"


# Install the REAL shared-workspace schema after legacy fixture tests.
# The earlier fixture intentionally has only the columns used by legacy tests.
psql_safe <<'SQL'
alter table public.dcc_records
 add column version integer not null default 1,
 add column created_by uuid not null references auth.users(id),
 add column updated_by uuid not null references auth.users(id),
 add column created_at timestamptz not null default now(),
 add column updated_at timestamptz not null default now();
create schema realtime;
create table realtime.messages(extension text);
create function realtime.topic() returns text language sql as $$ select 'dcc-team-presence'::text $$;
create publication supabase_realtime;
SQL
psql_safe -f supabase/schema.sql
# Existing issued letter from before the migration must be reconciled explicitly.
psql_safe <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
select public.dcc_letter_issue('$first'::uuid,true);
commit;
SQL
psql_safe -f supabase/letter-requests-mdl.sql
psql_safe -f tests/sql/letter-requests-mdl-test.sql

# Exercise cross-module locking with a genuine overlapping manual MDL write and approval.
# A manual record takes the next unused sequence; reservation must wait and skip it.
next_sequence="$(psql_safe -qAt -c "select next_sequence from public.dcc_letter_number_series where enabled")"
manual_number="$(psql_safe -qAt -c "select public.dcc_letter_format_number('TEST-SLK-KTG1-GEN-ST-LTR-','MANUAL',(statement_timestamp() at time zone 'Asia/Jakarta')::date,$next_sequence)")"
fourth="$(submit)"
psql_safe <<SQL >"$tmp/mdl-manual" 2>&1 &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true);
insert into public.dcc_records(id,kind,payload,created_by,updated_by)
 values('manual-concurrency','doc',jsonb_build_object('docNo','$manual_number'),
 '20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');
select pg_sleep(2);
commit;
SQL
one=$!
sleep 0.3
reserve "$fourth" "20000000-0000-0000-0000-000000000002" 0 >"$tmp/mdl-reserve" 2>&1 &
two=$!
wait "$one"
wait "$two"
actual="$(psql_safe -qAt -c "select n.sequence_no from public.dcc_letter_requests r join public.dcc_letter_numbers n on n.id=r.number_id where r.id='$fourth'")"
[[ "$actual" == "$((next_sequence+1))" ]] || { echo 'FAIL: cross-module sequence collision'; exit 1; }
echo 'PASS: manual MDL write and concurrent approval use distinct annual sequences'


# Additive MDL import, including transaction locking and sequence high-water.
psql_safe -f supabase/mdl-import.sql
psql_safe -f supabase/mdl-import.sql
psql_safe -f tests/sql/mdl-import-test.sql
# Two actual overlapping imports of the same historical document: one insert.
import_same(){
 psql_safe -qAt <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','$1',true);
select public.dcc_mdl_import_documents('[{"docNo":"QA-CONCURRENT-IMPORT","title":"QA","registered":"2026-12-29","category":"Other","direction":"Unspecified","status":"Draft"}]'::jsonb,true)->0->>'status';
select pg_sleep($2);
commit;
SQL
}
import_same '20000000-0000-0000-0000-000000000001' 2 >"$tmp/import-one" & one=$!
sleep .2
import_same '20000000-0000-0000-0000-000000000002' 0 >"$tmp/import-two" & two=$!
wait "$one";wait "$two"
[[ "$(grep -h -c '^imported$' "$tmp/import-one" "$tmp/import-two" | awk '{s+=$1} END{print s}')" == 1 ]]
[[ "$(grep -h -c '^duplicate$' "$tmp/import-one" "$tmp/import-two" | awk '{s+=$1} END{print s}')" == 1 ]]
[[ "$(psql_safe -qAt -c "select count(*) from public.dcc_records where payload->>'docNo'='QA-CONCURRENT-IMPORT'")" == 1 ]]
echo 'PASS: two overlapping MDL imports write exactly one document'

# Preserve a real legacy returned record across the final policy migration.
legacy="$(psql_safe -qAt -c "select public.dcc_letter_submit('QA','QA','Letter','Legacy available fixture','2098-01-01','6281200000000');")"
legacy_token="$(psql_safe -qAt <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',true) \gset
select return_token from public.dcc_letter_reserve('$legacy','GOV');
commit;
SQL
)"
psql_safe <<SQL
select public.dcc_letter_return_public('$legacy','$legacy_token','Unused',true);
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
select public.dcc_letter_release('$legacy',true);
reset role;
SQL
psql_safe -f supabase/letter-requests-obsolete.sql
psql_safe -f supabase/letter-requests-obsolete.sql
psql_safe -f tests/sql/letter-requests-obsolete-test.sql
