# DCC Workspace — two-account collaboration (development)

This is the **`account` development branch**, based on DCC Workspace. **`main` and its existing GitHub Pages website are unchanged**. Do not merge this branch until the two-account workflow has been tested.

## What is implemented on this branch

- Two invited accounts with **identical permissions** to create, edit and delete DCC documents and work activities.
- Secure email-and-password login through **Supabase Auth** (no public sign-up form).
- Shared PostgreSQL database instead of each browser's `localStorage`.
- Near-real-time sync of saved records to both browsers, plus an online presence indicator.
- Shows **Created by**, **Last edited by**, and timestamps on records.
- Automatic server-side audit log of INSERT, UPDATE and DELETE actions, including who performed them and what changed.
- Conflict detection through record versions: a stale edit **fails instead of silently overwriting** the newer saved version.
- Existing overview, document register, activity log, report periods, Excel and PowerPoint exports.
- Manual JSON backup and **explicit import** of the previous single-user records.

**Collaboration level:** Both can work simultaneously on different records. When editing the *same* record, both can open it, but the first successful save wins; the second receives a conflict warning and must reopen to review changes. This is **not Google Docs character-by-character co-editing**, typing indicators, or merged text cursor positions.

## Setup — required before the two accounts can log in

You need a Supabase project. There are **no hard-coded usernames, passwords or private credentials** in this repository.

1. Create a project at [Supabase](https://supabase.com/dashboard).
2. In **SQL Editor**, run all of [`supabase/schema.sql`](./supabase/schema.sql). This creates the DCC database, RLS membership rules, edit audit, optimistic version control, document-number uniqueness, and Realtime policies.
3. In **Authentication → Providers / Sign In / Settings**, turn off general new-user signups. The only users should be administrator-created or invited. Use a secure email-and-password flow; set the site URL/redirect URLs if you invite users by email.
4. Under **Authentication → Users**, create/invite **exactly two** users. Give them separate email addresses and passwords. Confirm their email addresses according to your Supabase Auth configuration.
5. Copy each person's **Auth user UUID** (not their email address). In **SQL Editor**, execute:
   ```sql
   insert into public.dcc_members (user_id, display_name)
   values
     ('UUID_OF_FIRST_AUTH_USER', 'Account 1 Name'),
     ('UUID_OF_SECOND_AUTH_USER', 'Account 2 Name');
   ```
   The first two members have identical DCC access. The database rejects a third member unless someone is removed first.
6. In **Project Settings → API / Connect**, copy the **Project URL** and **publishable/anon public key** into [`config.js`](./config.js). The URL must be a normal `https://...supabase.co` project URL. Do **not** use a `service_role` or secret API key, and never commit passwords or other private data.
7. Test the `account` branch on **localhost** with a static server:
   ```bash
   git clone https://github.com/ireneezheng/dccwebreport.git
   cd dccwebreport
   git checkout account
   python3 -m http.server 8000
   ```
   Then open `http://localhost:8000/` in two different browsers or private browsing profiles.
8. Log in separately as Account 1 and Account 2, create one DCC record, then edit it from the other account. Verify the author and latest editor names, update propagation, and conflict message. Review **History** to see changes. Repeat for Activity Log.

**Heads-up about GitHub Pages:** The existing public URL `https://ireneezheng.github.io/dccwebreport/` still serves **`main`**. Simply pushing changes to the `account` branch does not deploy them to that URL. Use local preview or a separate branch preview service until you approve deployment.

## Data model and permissions

- `public.dcc_members`: two-account allowlist, readable by members; only backend/SQL admin can change membership.
- `public.dcc_records`: document and activity metadata with version number, UUID actor attribution, and creation/modification timestamps; each signed-in member has equal access.
- `public.dcc_audit`: database-generated, read-only change log. Only admins can modify logs through privileged DB access.
- Realtime: Postgres changes for authenticated records; an authenticated **private Presence** channel restricted to DCC members.
- Enforced by database **Row Level Security** and triggers, not merely hidden UI buttons.

The code intentionally stores no document attachments, full file contents, passwords or signing credentials. GitHub Pages is public; private documents should be kept in your organization's approved storage.

## Conflict and data migration rules

- Record updates/deletes require the version the editor originally opened. A newer saved version blocks stale actions.
- Do not overwrite a changed form with a live update; unsaved text remains until the user chooses to close it.
- JSON imports are **opt-in**, not automatic, and skip identical record IDs. Back up the shared database before large imports.
- The name of the importer becomes the **Created by** value for imported historical records. This does not reconstruct previous offline editors.
- Browser cache or lost internet access can delay realtime notifications. Always wait for the **saved successfully** confirmation before assuming an edit is committed.
- The public `config.js` file contains only a project URL and publishable key; **never** put a private secret in frontend files.

## Files

- `index.html` and `styles.css` — shared account UI.
- `account-app.js` — shared dashboard, forms, author labels, conflict UX and reporting views.
- `collab.js` — authentication, cloud CRUD, Realtime and audit client.
- `config.js` — empty public Supabase setup fields.
- `supabase/schema.sql` — database schema and security policies.
- `exports.js` — reporting formats.

## Status

Code scaffolded in `account` only. JavaScript syntax, unconfigured state, login render, and mocked data save/update/conflict paths have been verified. **Full end-to-end login, realtime operation and production database security cannot be verified until a Supabase project is connected and two users are provisioned.** Do not treat this as a production-ready document control system before testing access control and backup/restore.
