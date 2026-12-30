#!/usr/bin/env bash
set -euo pipefail
: "${DCC_QA_DATABASE_URL:?Set local disposable PostgreSQL URL}"
case "$DCC_QA_DATABASE_URL" in
 postgresql://*@127.0.0.1:*/*|postgresql://*@localhost:*/*) ;;
 *) echo "Refusing a non-local database URL" >&2; exit 2 ;;
esac
[[ "${DCC_DISPOSABLE_TEST_DATABASE:-}" == yes ]] || { echo "Specify an empty disposable database" >&2; exit 2; }
cd "$(dirname "$0")/../../.."
psql_safe(){ psql -X -v ON_ERROR_STOP=1 "$DCC_QA_DATABASE_URL" "$@"; }
psql_safe -f tests/workspace/sql/fixture.sql
psql_safe -f supabase/schema.sql
psql_safe -f supabase/username-auth.sql
# Fresh production-like schema: read-only preflight must return safe counts.
preflight="$(psql_safe -qAt -F '|' -f supabase/production-preflight.sql)"
[[ "$preflight" == "0|0|0|t|0|0|0|0|0||0|" ]] || { echo "FAIL: empty workspace preflight: $preflight"; exit 1; }
echo "PASS: production preflight is read-only and reports expected empty-workspace counts"
psql_safe -f tests/workspace/sql/workspace-test.sql

# Actual concurrent transactions, not just a sequential mock.
psql_safe <<'SQL'
insert into auth.users(id) values
 ('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002');
insert into public.dcc_members(user_id,display_name) values
 ('20000000-0000-0000-0000-000000000001','Editor A'),('20000000-0000-0000-0000-000000000002','Editor B');
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
insert into public.dcc_records(id,kind,payload,created_by,updated_by)
 values('concurrent-doc','doc','{"docNo":"CONCURRENT-001","title":"Original"}',auth.uid(),auth.uid());
reset role;
SQL
edit(){
 local actor="$1" title="$2" hold="$3"
 psql_safe -qAt <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','$actor',true);
with edited as (update public.dcc_records set payload=jsonb_build_object('docNo','CONCURRENT-001','title','$title') where id='concurrent-doc' and version=1 returning id) select 'updates:'||count(*) from edited;
select pg_sleep($hold);
commit;
SQL
}
tmp="$(mktemp -d)";trap 'rm -rf "$tmp"' EXIT
edit '20000000-0000-0000-0000-000000000001' 'Editor A' 2 >"$tmp/a" &
one=$!;sleep .2
edit '20000000-0000-0000-0000-000000000002' 'Editor B' 0 >"$tmp/b" &
two=$!
wait "$one";wait "$two"
[[ "$(grep -h -c '^updates:1$' "$tmp/a" "$tmp/b" | awk '{s+=$1} END{print s}')" == 1 ]]
[[ "$(grep -h -c '^updates:0$' "$tmp/a" "$tmp/b" | awk '{s+=$1} END{print s}')" == 1 ]]
psql_safe <<'SQL'
do $$ begin
 if (select version from public.dcc_records where id='concurrent-doc')<>2
   or (select count(*) from public.dcc_audit where record_id='concurrent-doc' and action='UPDATE')<>1 then
   raise exception 'FAIL: overlapping versioned edits or audit';
 end if;
end $$;
SQL
echo "PASS: two overlapping document edits, exactly one is committed and audited"

