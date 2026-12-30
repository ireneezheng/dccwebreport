# DCC Workspace — production readiness checklist

**Current state:** the request features were tested in the isolated `dccwebreport-staging` GitHub Pages site and Supabase staging database. The original `main` project has a different, configured Supabase project. Do not use the staging site or database for confidential company records. Do not merge the staging browser configuration directly into `main`. The candidate PR uses the original production connection and an explicit release hold. While held, letter and Zoom forms/queues and spreadsheet MDL imports are inactive; the existing workspace is available. This is code review only, not production activation.

## 1. Automated release checks

- Run the workspace regression workflow (unit, PostgreSQL, Chromium and actual Excel/PPT export files) on the request snapshot.
- Run letter/Zoom regression (PostgreSQL/RLS, concurrent approval, request state/version checks, browser and edge mocks).
- The production configuration guard runs on pull requests against `main` and pushes to `main`; it detects staging URL, demo request mode, mismatched project and missing site key. A failed check is a stop signal, not a substitute for required branch protection or human review.
- No production database calls are made by CI. Green simulated tests do not establish production configuration or production user permissions.

## 2. Inspect production without changing it

Open the **existing production Supabase project** used by the original `main` site, not `dcc-workspace-staging`. Verify project identity from the dashboard and the main config. Run [production-preflight.sql](../supabase/production-preflight.sql) in SQL Editor. It is read-only and returns counts, not confidential row contents.

Stop if workspace RLS is not enabled, request tables already exist (partially or fully), any TEST-prefixed records exist, annual sequence duplicates or invalid sequence values are reported. Reconcile with DCC before migration; never delete or edit official historical records automatically. The highest 2027 sequence reflects only records already in this database. Confirm the official internal/external register and next sequence with DCC before enabling the series.

If any base tables are missing, stop and identify the correct project. Before writes, back up current production records, schema, auth/member allowlist, audit history and existing configuration via approved company procedures. Verify restoration capability and obtain maintenance/release approval. Never export service role keys to GitHub.

## 3. Prepare and verify a production release candidate

- Keep `main` unchanged until explicitly approved. Reconcile the request branch with updated main QA changes in a release branch. Preserve production's original `config.js` values; configure request-specific production URL, publishable key and authorized production Turnstile site key, never copy the staging config or seeding script.
- Prepare production migrations only after reviewing preflight. The current letter format and MDL migrations have staging/empty-ledger guards; do not bypass those guards or run `staging-bootstrap.sql` against production. A production-safe, rehearsed migration must preserve existing records and stop on incompatible history. Do not initialize a TEST series in production.
- Use the existing official year/sequence policy. For 2027 start at 1 only if DCC confirms no official 2027 numbers already exist (including numbers outside this system). Do not silently skip, alter, seed or backfill real numbers. Keep any approved old-year records.
- Apply and verify the MDL import migration after the production-safe MDL integration. Reconcile existing external 2026/2027 records; preview, import only approved records, then verify the next annual sequence.
- Apply `letter-requests-obsolete.sql` and `zoom-no-whatsapp.sql` after the corresponding database migrations; redeploy the updated Zoom function before activating. Configure approved request admins by their actual production membership; never reuse QA credentials. Confirm both existing username/password and Google Sign-In are preserved.
- Deploy production Edge Functions with explicit production origin allowlist, production Turnstile secret, private rate pepper, and server-held service key. Keep request-enabled flags off until migration, access policies and release verification succeed. Confirm pre-login function configuration applies only to the challenge-gated employee endpoints.
- Before activating, replace the release hold with both request modes set to live, `releasePending: false`, the verified production URL and the public production Turnstile site key. Verify server-side flags and successful CI, review the configuration and changes, and obtain explicit go-live approval. Do not mark the draft ready for activation until the checklist is complete. Verify live production origin and credential boundaries after deploy and before allowing real requests.

## 4. Operational acceptance

- Verify signed-in admins, unauthenticated/nonmember denial, live database requests, edit history, annual numbering and cancellation/obsolete rules with approved test procedures. Never consume an official number solely to test unless DCC explicitly authorizes it.
- DCC allocates Zoom accounts in the database; admins manually create, update or cancel meetings in Zoom, then save the attendee invitation. No external availability verification.
- WhatsApp replies are human-reviewed and sent manually using the approved linked account. No delivery tracking, automatic sending, Zoom API or Outlook integration is included.
- Record retention, access review, backup cadence and support responsibilities must be approved by DCC management before handling confidential documents.

## Rollback

If a release fails: disable the production employee request flags first, stop new official allocations, restore the prior approved frontend/configuration, and review database state. Do not roll back by deleting official allocations or issued MDL records. Database restoration, if necessary, must follow the verified backup/restore plan, considering records created after cutover. Keep staging available for troubleshooting.
