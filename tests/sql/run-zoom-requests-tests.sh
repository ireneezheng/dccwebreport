#!/usr/bin/env bash
set -euo pipefail
: "${DCC_TEST_DATABASE_URL:?}"
case "$DCC_TEST_DATABASE_URL" in
 postgresql://*@127.0.0.1:*/*|postgresql://*@localhost:*/*) ;;
 *) echo "Refusing non-local database"; exit 2;;
esac
[[ "${DCC_DISPOSABLE_TEST_DATABASE:-}" == yes ]]
cd "$(dirname "$0")/../.."
psql_safe(){ psql -X -v ON_ERROR_STOP=1 "$DCC_TEST_DATABASE_URL" "$@"; }
psql_safe -f supabase/zoom-requests.sql
psql_safe -f supabase/zoom-requests.sql
psql_safe -f tests/sql/zoom-requests-test.sql
psql_safe -f supabase/zoom-admin-revision.sql
psql_safe -f supabase/zoom-admin-revision.sql
psql_safe -f tests/sql/zoom-admin-revision-test.sql
psql_safe -f supabase/zoom-manual-meeting.sql
psql_safe -f supabase/zoom-manual-meeting.sql
psql_safe -f tests/sql/zoom-manual-meeting-test.sql
psql_safe -f supabase/zoom-no-whatsapp.sql
psql_safe -f supabase/zoom-no-whatsapp.sql
psql_safe -f tests/sql/zoom-no-whatsapp-test.sql
# Real concurrency: two admins request the same last available account.
submit(){
 psql_safe -qAt <<'SQL'
select public.dcc_zoom_submit(gen_random_uuid(),repeat('c',64),jsonb_build_object('name','QA','department','QA','title','Overlap test','date',((statement_timestamp() at time zone 'Asia/Jakarta')::date+2)::text,'start','09:00','end','10:00','participants','QA','translator','No','recording','No','notes',''))->>'id';
SQL
}
first="$(submit)"; second="$(submit)"
approve(){
 psql_safe -qAt <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','$2',true);
select public.dcc_zoom_admin_action('$1',1,'approve')->>'assigned_label';
select pg_sleep($3);
commit;
SQL
}
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
approve "$first" '20000000-0000-0000-0000-000000000001' 2 >"$tmp/first" 2>&1 & one=$!
sleep 0.2
approve "$second" '20000000-0000-0000-0000-000000000002' 0 >"$tmp/second" 2>&1 & two=$!
set +e
wait "$one"; a=$?
wait "$two"; b=$?
set -e
if [[ ("$a" == 0 && "$b" == 0) || ("$a" != 0 && "$b" != 0) ]] || ! grep -q 'No active Zoom account is free' "$tmp/first" "$tmp/second"; then
 cat "$tmp/first" "$tmp/second"; echo 'FAIL: last account booked concurrently'; exit 1
fi
[[ "$(psql_safe -qAt -c "select count(*) from public.dcc_zoom_requests where status='Approved' and id in ('$first','$second')")" == 1 ]]
echo 'PASS: concurrent approvals cannot double-book the last active Zoom account'
