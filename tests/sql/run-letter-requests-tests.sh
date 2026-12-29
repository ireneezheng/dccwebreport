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

