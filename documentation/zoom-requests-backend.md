# Zoom Meeting Requests — staging backend

This phase adds the scheduling database and protected public gateway, not a Zoom API or Outlook connection. The existing Zoom preview remains unchanged until the migration and gateway are verified. Use only synthetic data on staging.

## Setup order

1. Confirm the Supabase project is **dcc-workspace-staging**, not the production DCC project. Existing letter request schema, public rate limiter and administrator allowlist must already be installed.
2. Open `supabase/zoom-requests.sql` on branch `request`, open Raw, copy the entire file into a new SQL Editor query, and run once. The result should say `DCC STAGING Zoom schema installed (1 active account on first install)`. The transaction is additive; rerunning does not change existing account settings.
3. Verify in SQL Editor:

   ```sql
   select label, active from public.dcc_zoom_accounts order by id;
   select relname, relrowsecurity
   from pg_class
   where relname in ('dcc_zoom_accounts','dcc_zoom_requests','dcc_zoom_history','dcc_zoom_account_history')
   order by relname;
   ```

   On first installation, Zoom Account 1 is active, Zoom Account 2 inactive, and all four RLS values true. These labels are placeholders, not actual Zoom accounts.
4. Deploy a separate Edge Function named `dcc-zoom-request`, using the two files from `supabase/functions/dcc-zoom-request/`: `index.ts` and `handler.mjs`. Do not modify the existing letter request function. Keep `DCC_ZOOM_REQUESTS_ENABLED=false` until the public UI and staging tests are ready. The gateway uses the established Turnstile secret, allowed origins and rate pepper (with distinct Zoom rate-limit buckets); Supabase service key stays server-side. The public gateway performs origin allowlisting, action/hostname-bound Turnstile verification and rate limiting before service-role-only RPC calls. When connecting the public form, configure the gateway to allow pre-login requests with Turnstile rather than requiring a legacy user JWT, and verify the new calls before enabling.
5. After gateway and SQL verification, wire the frontend to the dedicated Zoom API. Enable only the staging configuration; the original `main` branch remains unchanged.

## Authorization and scheduling

- The same allowlisted request admins manage Zoom requests and resource settings. Other invited workspace members cannot call admin RPCs.
- A public request requires a client-generated random UUID and independent 256-bit random access code (64 lowercase hexadecimal chars). Only the hash is stored. Hold the code privately; never put it into search indexes, logging or shared storage. A request ID alone cannot access its record. The client should present a private status link or code immediately and keep the same UUID/code for retries; do not store personal request data in localStorage.
- Every employee request must pass a Turnstile challenge with action `dcc_zoom_submit`, `dcc_zoom_status` or `dcc_zoom_resubmit`. Public revision must provide the latest version.
- All approval and account-setting transactions share a database lock. An approval allocates the first active resource without an overlapping approved booking; adjacent time ranges can coexist. The requested meeting must be in the future, same day WIB, start before end. Pending requests do not reserve accounts. Cancellation frees the booking. Deactivation only prevents future allocations; it does not cancel already approved meetings.
- A rejected stale version requires fetching the current state. Resubmission preserves earlier request details in admin audit history. Account configuration changes also have a dedicated audit table. No meeting link, actual external calendar availability, WhatsApp send, working-hour policy or duty-admin routing is implemented in this backend.

## RPC contract

Public gateway JSON: `{action, challenge, payload}`. Payload always includes `id` and `token`. Submission and resubmission also include `name, department, title, date (YYYY-MM-DD), start/end (HH:MM), participants, translator/recording (Yes/No), notes (may be empty)`. Resubmission includes `version`. Successful response: `{ok:true,record}`.

Admin RPCs: `dcc_zoom_admin_queue(p_offset,p_limit)`, `dcc_zoom_admin_detail(p_id)`, `dcc_zoom_admin_action(p_id,p_version,p_action,p_reason)` (approve/revise/cancel), `dcc_zoom_accounts_list()`, `dcc_zoom_account_save(p_id,p_label,p_active)` (null ID creates a resource).

## Simplified employee flow (admin schedule revision)

Apply `supabase/zoom-admin-revision.sql` after the original schema. The migration only adds an authenticated admin RPC; no Edge Function redeployment is needed. In the updated live UI, employees submit the form and see an acknowledgment with a reference, rather than storing a private link. DCC coordinates reviews/revisions through established contact channels manually (no phone number is collected by the form). If revision is needed, an admin can mark Revision Requested, agree on the schedule through WhatsApp, then use **Edit schedule** to return it to Pending Review. The earlier schedule, reason and authenticated actor are recorded in history. Approval still rechecks available accounts transactionally. Previously approved requests cannot be edited in place; cancel and create a new request if necessary.

The internally generated UUID/access secret still provide idempotent retries without displaying or storing the secret. The older public status/resubmit RPCs remain protected for compatibility, but the simplified form does not expose them. No automated messages or external meeting are created. If a submission response is lost, the employee can retry the same details within the same page or contact DCC with the displayed reference.

## Manual Zoom invitation (no API)

Apply `supabase/zoom-manual-meeting.sql` after the Zoom schema and admin revision migration. The admin opens an approved request, creates the meeting in the allocated Zoom account externally, then pastes the attendee invitation or join link in **Zoom invitation** and selects Save. DCC parses the scheduled `https://…zoom.us/j/…` invitation, meeting ID and optional passcode, saves it via an authorized version-checked RPC, and incorporates it into the manual WhatsApp reply. Existing meeting details may be updated; canceling the DCC request does not cancel the real Zoom meeting, which must be canceled manually in Zoom.

Only admin detail returns the invitation fields. They are excluded from public status, queues, and audit events. The URL is validated against standard Zoom attendee links; host start links, arbitrary domains and host tokens are rejected. The actual external meeting date/time, account, recording, and other settings are not verified by DCC; the admin must check them in Zoom. No Zoom credentials, API or Outlook connection are required.

### Contact-free request update
Apply `supabase/zoom-no-whatsapp.sql` after all Zoom migrations and redeploy the updated `dcc-zoom-request` Edge Function before enabling the frontend. New submissions and resubmissions do not collect a WhatsApp number. Historical payloads and audit records are retained. The admin can copy a reply and send it through an existing contact; direct phone-based WhatsApp launch is removed. Rate limits remain global and per normalized requester name/department (or request ID for status/resubmission).
