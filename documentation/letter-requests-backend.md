# Letter Number Request — backend setup (request branch)

This is the staged backend and frontend integration for the DCC request module. The committed configuration remains **demo mode**; no live requests are submitted until test configuration is explicitly enabled. Do not enter confidential data in the preview.

## Current annual numbering format

After the initial schema and public migrations, apply **`supabase/letter-requests-format.sql`** once to the staging database. It refuses a nonempty number ledger; reconcile any prior allocations before migration. The staging bootstrap remains the initial four-migration installer, so fresh projects also need this additional migration.

The administrator enters a required uppercase letter code (1–12 letters/digits, e.g. GOV or GEN) at Approve & reserve. The server determines the approval year and Roman month (I–XII) in Asia/Jakarta (WIB), not the requested letter date. The annual counter is shared across all categories and months. It is not reset by month or code. For a same-year unused returned sequence, the new number is rendered using the new approval month and chosen code; the old request's allocation snapshot and historical events retain the old full number. Never reuse a previous-year sequence in the current year. The sequence identity and active-holder uniqueness remain protected by the annual series lock and unique indexes. Public submitters do not decide the code.

The format is `SLK-KTG1-GEN-ST-LTR-<CODE>-<YEAR>-<ROMAN_MONTH>-<SEQUENCE>`. Testing uses `TEST-SLK-KTG1-GEN-ST-LTR-` as the prefix. In the existing staging project the migration converts only the known Step 5 synthetic series, preserving next_sequence and enabled. No real number or production sequence is seeded. Production series configuration must explicitly use the official prefix, empty suffix, pad_width=1 and a reconciled starting sequence.

The old first-stage schema and its regression suite remain for migration verification. The current admin RPC is `dcc_letter_reserve(uuid,text)`; the older one-argument RPC is removed.

## Schema and access

- `dcc_letter_requests`: employee request records and workflow state.
- `dcc_letter_number_series`: explicit official numbering configuration, by letter year.
- `dcc_letter_numbers`: ledger of annual sequence identities and latest rendered numbers, globally unique within the request engine (case-insensitive).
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

A newly approved request uses the lowest eligible released sequence for the approval year before generating a new one. Its code and Roman month are recalculated. The original released request retains its own immutable number snapshot and a Reused event links both renderings to the new request. Its historical status stays Available; compute the **current available pool** from ledger numbers that lack a Reserved, Issued, or Return Requested holder, not solely from historical request status.

A row lock on the year/series serializes reservation and release. A partial unique index independently ensures a ledger number has only one active holder. The globally unique normalized number index prevents duplicate ledger numbers across years. The engine also skips annual sequences already present in Document Register, including a different letter code or month, and refuses to release such sequences. The existing Document Register writes do not yet share the reservation transaction; enforcing a cross-module linkage/locking protocol is a future integration task. Do not issue numbers independently from the register and request module until this is resolved.

## Staged setup

1. Create a **test Supabase project** and apply the existing `supabase/schema.sql` first.
2. Review and apply `supabase/letter-requests.sql`, then `supabase/letter-requests-public.sql`, and then `supabase/letter-requests-format.sql` to the empty test project.
3. Reconcile the official starting sequence and confirm the actual categories with DCC. There is **one yearly counter**, shared across codes and months. The admin chooses the code; the existing requested letter date is retained independently of the server approval date.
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
     (2027, 'TEST-SLK-KTG1-GEN-ST-LTR-', '', 1, 1, false);
   ```

   Do not enable until DCC confirms the format and next sequence. Do not change the prefix or counter after allocations have been generated without a controlled migration. Production requires the official prefix and reconciled next_sequence, rather than the staging example. This template is not an approved letter number format.

6. Configure and deploy the staged public Edge Function on the **test** project using the steps below. It validates employee data, Cloudflare Turnstile challenges, exact allowed origins, request size and persistent rate limits. It uses server-only service credentials and returns the request ID rather than private details.
7. Set the public request configuration to live only after test data, authorization and numbering are ready. The signed-in admin UI calls the admin RPCs through the existing DCC session. In live mode the request module never reads or writes its demo store; anonymous standalone admin preview is disabled. Existing Google and username/password login remain unchanged.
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

Each run needs a fresh isolated database/cluster. The fixture deliberately does not apply the entire Supabase Auth/Realtime stack. The pure JavaScript tests also exercise the guarded endpoint and adapter using mocked network responses. The CI browser smoke tests use Chromium and mocked live network responses. Actual Edge Function deployment, production Supabase migration, real challenge verification, delivery of WhatsApp messages, and end-to-end browser tests with real test accounts remain separate validation steps.

GitHub Actions also defines a request-branch-only test workflow (`.github/workflows/letter-requests-tests.yml`) that uses a disposable PostgreSQL 16 service and no production credentials.



## Staged live-mode integration (test only)

- The default `request-config.js` is deliberately `mode: "demo"`. There is no silent demo fallback if live access fails.
- The additional `supabase/letter-requests-public.sql` migration provides server-only rate limits and idempotent submissions/returns. Admin queue/detail RPCs are admin-gated; the detail RPC returns the opaque reservation token only for a Reserved request. The migration replaces direct authenticated SELECT privileges on the request tables with these narrow RPCs. Apply it after the first migration.
- The public employee Edge Function uses Cloudflare Turnstile as an independent human-verification layer. Create a Turnstile widget for the authorized test website(s). The site key is public; the secret is **server only**. Origin matching is an extra layer, not authentication.
- Required Edge Function secrets/settings (enter in the test project's Edge Functions secrets panel or appropriate secret manager; never commit their values):
  - `DCC_LETTER_REQUESTS_ENABLED=true` (default false).
  - `DCC_LETTER_ALLOWED_ORIGINS`: comma-separated exact HTTPS origins of approved frontends, e.g. `https://example-test-site.example`. Local test origin must be explicitly allowed if needed.
  - `DCC_TURNSTILE_SECRET`: the test widget secret.
  - `DCC_LETTER_RATE_PEPPER`: a randomly generated high-entropy server-only secret.
  - Supabase provides `SUPABASE_URL` and the legacy JWT `SUPABASE_SERVICE_ROLE_KEY` to the deployed function; only this trusted server function sends the service credential to PostgREST. Do not substitute a public key or expose the service JWT.
- Deploy the function to the **test project only** (make sure the CLI is linked to that project):
  ```sh
  supabase functions deploy dcc-letter-request --no-verify-jwt
  ```
  The function is deliberately publicly callable for employees without user JWTs; it checks the challenge, origin, payload shape, rate limit and return token itself. It fails closed without complete server configuration.
- Point the existing public `DCC_CONFIG` at the test Supabase project and its publishable key, with test accounts configured. Set `request-config.js` to `mode: "live"`, `approvedProjectUrl` to the **same** test project URL, and `turnstileSiteKey` to the associated public site key. Do not use production credentials/settings for the test. The public form uses only that publishable key; admin calls use the existing authenticated session.
- The employee form verifies requests through the Edge Function and receives only the new request ID; retries of the same unmodified submission use a random idempotency key. Return links include the ID and bearer token in the URL fragment, which is cleared on page load. Reopen the original WhatsApp link if the page is refreshed before returning. The token is not part of list responses, public responses, or audit events. WhatsApp sends remain manual.
- The admin queue refreshes every 30 seconds while idle, and has a manual refresh action. Authorization is checked on every admin queue/detail and mutation RPC. Browser previews remain separate from live data. The visible queue currently loads paginated snapshots up to a bounded size; larger registers require server-side search/archiving.
- Durable rate buckets are HMAC-hashed and limited per contact/return ID and globally. Do not log tokens, payloads or secrets. Configure monitoring and retention/cleanup for old rate-limit buckets before launch. Review abuse protection and privacy separately for the real employee audience.
- The older limitation still applies: the existing Document Register lacks a shared transactional linkage with the request number ledger. It is **not safe to enable independent official issuance across both modules** until the DCC numbering/SOP and that integration are agreed.

References for configuration: [Supabase Edge Function authentication](https://supabase.com/docs/guides/functions/auth), [Cloudflare Turnstile client-side embedding](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/), and [server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
