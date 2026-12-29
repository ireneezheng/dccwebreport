# Letter Number Request — backend setup (request branch)

This is a staged backend migration for the DCC request module. The existing UI remains a **browser-local prototype**; no live requests are submitted yet. Do not enter confidential data in the preview.

## Schema and access

- `dcc_letter_requests`: employee request records and workflow state.
- `dcc_letter_number_series`: explicit official numbering configuration, by letter year.
- `dcc_letter_numbers`: immutable-by-API ledger of generated numbers, globally unique within the request engine (case-insensitive).
- `dcc_letter_request_history`: timestamped submissions and state transitions, including admin attribution and number reuse.
- `dcc_letter_admins`: opt-in authorization for DCC members who may approve, reject, issue, or release numbers. Existing invited members are not automatically granted this role.

The migration grants admin read access through RLS and mutations through narrow RPCs. No anonymous table access or direct writes by ordinary workspace members are granted. The employee submission and return RPCs are available only to the server-side `service_role`, not to the browser.

## Workflow

| Previous state | Action | Result |
| --- | --- | --- |
| — | Employee submits | Pending Approval |
| Pending Approval | Admin approves | Reserved (number allocated) |
| Pending Approval | Admin rejects | Rejected |
| Reserved | Admin confirms official use | Issued (cannot be returned or reused) |
| Reserved | Employee submits valid return token and confirms non-use | Return Requested |
| Return Requested | Admin confirms non-use | Available (historical allocation released) |
| Return Requested | Admin declines return | Reserved |

A newly approved request uses the lowest eligible released number for the same year before generating a new one. The original released request remains in the history and a Reused event links it to the new request. Its historical status stays Available; compute the **current available pool** from ledger numbers that lack a Reserved, Issued, or Return Requested holder, not solely from historical request status.

A row lock on the year/series serializes reservation and release. A partial unique index independently ensures a ledger number has only one active holder. The globally unique normalized number index prevents duplicate ledger numbers across years. The engine also skips numbers already present in Document Register and refuses to release numbers found there. The existing Document Register writes do not yet share the reservation transaction; enforcing a cross-module linkage/locking protocol is a future integration task. Do not issue numbers independently from the register and request module until this is resolved.

## Staged setup

1. Create a **test Supabase project** and apply the existing `supabase/schema.sql` first.
2. Review and apply `supabase/letter-requests.sql` to the test project.
3. Choose the actual official numbering format, numbering series boundaries, and starting sequence with DCC. The current implementation supports **one independently numbered series per letter year** with a literal prefix, sequence padding, and suffix. If official rules require department- or letter-type-specific sequences, extend the data model before enabling it.
4. With privileged SQL access only, explicitly add approved existing DCC member UUIDs to `public.dcc_letter_admins`. Example (replace placeholder before executing):

   ```sql
   insert into public.dcc_letter_admins(user_id)
   values ('APPROVED_DCC_AUTH_USER_UUID');
   ```

5. Configure an official series only after reconciling all numbers already issued or reserved outside DCC Workspace. Example template (replace all placeholders; disabled on purpose):

   ```sql
   insert into public.dcc_letter_number_series
     (series_year, prefix, suffix, pad_width, next_sequence, enabled)
   values
     (2027, 'CONFIRM_PREFIX', 'CONFIRM_SUFFIX', 4, 1, false);
   ```

   Do not enable until DCC confirms the format and next sequence. Do not edit prefix/suffix/pad width after a ledger number has been generated without a controlled migration. This template is not an approved letter number format.

6. Build the public Edge Function for employee submit/return with server-side request validation, anti-abuse controls/rate limiting, limits on request body size, and minimal public responses. Keep the service role key exclusively on the server; do not commit it or use it in the frontend. Return links must include the request ID and opaque token, avoid logging tokens, and prevent referral leakage. The admin workflow still sends WhatsApp messages manually.
7. Connect the authenticated admin UI to its RPCs; remove demo storage and demo-number generation before production use. Preserve existing Google and username/password login.
8. Test two-admin concurrency against the **test project**, review the existing register integration, and obtain DCC approval before production migration.

## Automated database test suite

The files in `tests/sql/` are intended for an **empty disposable PostgreSQL 15+ instance**, not a production or real Supabase database. The fixture creates minimal stand-ins for Supabase roles and existing DCC tables. It tests database constraints, RPC transitions, admin/employee access, return tokens, history, duplicate approval, and two overlapping transactions.

For example, on a machine with Docker and the PostgreSQL client:

```sh
docker run --rm -d --name dcc-letter-test-db \
  -e POSTGRES_PASSWORD=local_test_only -e POSTGRES_DB=dcc_test \
  -p 127.0.0.1:55432:5432 postgres:16
# Wait until PostgreSQL is ready (docker exec dcc-letter-test-db pg_isready).
DCC_TEST_DATABASE_URL='postgresql://postgres:local_test_only@127.0.0.1:55432/dcc_test' \
DCC_DISPOSABLE_TEST_DATABASE=yes bash tests/sql/run-letter-requests-tests.sh
docker stop dcc-letter-test-db
```

Each run needs a fresh isolated database/cluster. The fixture deliberately does not apply the entire Supabase Auth/Realtime stack. Production Supabase migration, actual API integration, delivery of WhatsApp messages, and browser tests remain separate validation steps.

GitHub Actions also defines a request-branch-only test workflow (`.github/workflows/letter-requests-tests.yml`) that uses a disposable PostgreSQL 16 service and no production credentials.
