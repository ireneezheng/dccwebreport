# DCC Workspace — Invite-Only Username/Password + Google Sign-In (Development)

**Branch:** `account` (no changes to `main`).

The `account` branch supports **both username/password and Google sign-in** as separate login choices, plus sign out, first-time username/password setup and shared DCC records. **Start with two members; add more by administrator invitation later.** It does not publish a second website automatically. The current GitHub Pages website still serves `main`.

## User experience

- **Login:** choose either your DCC username + password **or** the additional **Continue with Google** button. The username is case-insensitive. Google sign-in does not remove the original login method.
- **First invitation:** an administrator invites a specific email address, and inserts that Supabase Auth user into the invited-member DCC allowlist. The user opens the email invitation in the account-branch preview, then **chooses a unique username and a password**. No public registration is offered.
- **Signed in:** access Document Register, Activity Log, Overview and Reports with the same rights as the other member.
- **My account:** username/password members may change their DCC credentials. Google users authenticate through their Google account; they do not need to create a new DCC password.
- **Sign out:** end the authentication session and immediately hide all shared data.
- **Attribution:** every created/modified document or activity records the actual signed-in member in a database audit log. Both members can see who made each edit.
- **Realtime:** work done by either member syncs to the other after Save. Conflicting edits are rejected rather than silently overwriting a newer version.

**Important:** A static login form by itself is not a security boundary. This implementation uses Supabase Auth, RLS and server-side membership validation. It does not store plain-text passwords, password hashes, or an administrator secret in the public website.

## Activate the backend before testing real sign-ins

The following actions have **not** been performed: creating a Supabase project, provisioning accounts, entering credentials, running SQL or deploying the Edge Function. Connecting these is necessary before the login will work. Use the connected Supabase app in ChatGPT to manage your project directly, or follow these steps manually.

1. Create a [Supabase project](https://supabase.com/dashboard) dedicated to DCC Workspace. Keep it in an appropriate region for your organization's requirements.
2. In Supabase **SQL Editor**, run [`supabase/schema.sql`](./supabase/schema.sql) and then [`supabase/username-auth.sql`](./supabase/username-auth.sql), **in that order**. They create the protected member allowlist, record storage, server audit trail, unique usernames, and login attempt throttling.
3. In **Authentication → Settings**, **disable general signups**. Only a Supabase administrator may invite users. Configure a suitable email provider for invitations, and add the account-branch preview URL to **Authentication → URL Configuration → Redirect URLs**.
4. In **Authentication → Users**, invite the two approved people's email addresses. Copy their Supabase Auth UUIDs. Add only those two IDs to the team:
   ```sql
   insert into public.dcc_members (user_id, display_name)
   values
      ('USER_UUID_1', 'Account 1'),
      ('USER_UUID_2', 'Account 2');
   ```
   Use valid UUIDs, not email addresses. The SQL schema limits access to the identities explicitly added to the member allowlist, with no fixed seat limit.
5. Deploy [`supabase/functions/dcc-username-login/index.ts`](./supabase/functions/dcc-username-login/index.ts) as the Supabase Edge Function **`dcc-username-login`**, allowing unauthenticated requests to **only that login function** (`verify_jwt = false` in [`supabase/config.toml`](./supabase/config.toml)). Its server code checks username, member allowlist, password and rate limits before returning a session.
6. Configure the Edge Function's `ALLOWED_ORIGINS` to contain your preview site's **origin** (e.g. `http://localhost:8000`). If you use `DCC_LOGIN_PEPPER`, store it as a Supabase Edge Function secret. Keep `SUPABASE_SERVICE_ROLE_KEY` on the server **only** and never paste it into frontend source.
7. Fill in [`config.js`](./config.js) using only the project's **public Supabase URL** and **publishable/anon key**. **Never** enter the service-role key, password or private secret in `config.js`.
8. Preview the branch separately, without touching `main`:
   ```sh
   git clone https://github.com/ireneezheng/dccwebreport.git
   cd dccwebreport
   git switch account
   python3 -m http.server 8000
   ```
   Open `http://localhost:8000/` in a browser. A local static server is enough for the frontend; Supabase provides the backend.
9. Send/accept invitation links so they open the preview origin. A signed-in invited member **without a username** receives a first-time setup screen, chooses their own username and **a password of at least 12 characters**, then gains access to the dashboard. Repeat for the second member; add other invited members later using the same steps.
10. Test both accounts in separate browser profiles: login, add document, edit from other member, see author, history and synchronized changes, handle a simultaneous update conflict, change password and sign out. Also verify a non-member cannot access tables, and the general signup endpoint is disabled.

If invitations redirect to the wrong URL, update the Supabase **Site URL/Redirect URLs** and send new invites. Invited email addresses are for secure account provisioning only; users sign in to this web app with their **username and password**.

## Protection notes

- The repository and JavaScript source are public, but protected DCC data resides in Supabase; RLS denies unauthenticated and unapproved identities.
- **Start with two invited identities**, with equal access; the administrator may invite further approved identities later. A user can choose the username for their *approved* identity, not create an unapproved identity.
- Username aliases are stored in the database. The login Edge Function translates an approved username to its associated Auth identity **on the server**, and never returns that user's email address to the visitor.
- The frontend never writes `created_by` or `updated_by` as trusted user input. A database trigger stamps the authenticated user UUID and retains change history.
- Same-record simultaneous editing is **version-checked save**, not Google Docs character-by-character concurrent typing.
- Records previously stored in the original `main` browser localStorage aren't automatically transferred. Import is manual and attributed to the importing account.
- Public hosting is appropriate for this app's shell, but **do not store confidential document contents or attachments** here without the organization's explicit security review.
- Email delivery, secure account recovery, database backups and production security testing still need to be configured.

## Development files

- `index.html`, `styles.css`: frontend shell and styling
- `account-app.js`: login, onboarding, sign out, account settings and shared dashboard UI
- `collab.js`: Supabase Auth, database CRUD, Realtime and version checks
- `config.js`: public project settings only; currently placeholders
- `supabase/schema.sql`: database tables, RLS, history, approved-member access
- `supabase/username-auth.sql`: chosen username and rate-limiting logic
- `supabase/functions/dcc-username-login/index.ts`: secure username/password login endpoint
- `supabase/config.toml`: login function deployment setting
- `exports.js`: yearly Excel and reporting PowerPoint output

## Status and limitations

The branch contains the implementation and documentation, but cannot be fully activated or verified with real usernames and passwords until a Supabase project is connected, the database scripts are run, the login function is deployed and the initial two users are invited. **`main` is unchanged.**

## Adding members later (without opening public signup)

The DCC team starts with two user accounts, but **there is no maximum account count**. **Keep `Allow new users to sign up` disabled**. The Supabase project owner may invite another email through Authentication → Users, then add that Auth user's UUID to `public.dcc_members`. The invited person chooses a unique username and password through the normal onboarding flow. All approved members have identical access to shared DCC records. Everyone else is denied by RLS.

**Important for the already-created Supabase project:** the previous `schema.sql` included a trigger limiting membership to two. Because the user has already run the older SQL, run [`supabase/migrations/20261223_expand_invited_members.sql`](./supabase/migrations/20261223_expand_invited_members.sql) once in Supabase SQL Editor to remove that trigger. This migration does not delete accounts or data. Do **not** re-run the whole original schema simply to remove the limit. If two member accounts already exist, the migration is compatible with them.

## Google Sign-In is optional, not a replacement

The `account` frontend shows two choices: **username/password** and **Continue with Google**. Existing username/password authentication, invite onboarding, login Edge Function and account settings remain in place.

Google OAuth configuration (still pending): in Supabase **Authentication > Sign In / Providers > Google**, enable Google and configure a Google Cloud OAuth Web Client ID and Secret. Use the exact Supabase callback URI displayed by the Google provider in Google Cloud authorized redirect URIs. Under **Authentication > URL Configuration**, allow the HTTPS preview URL that serves the `account` branch. The normal main-branch Pages URL does not preview these changes.

**Public signups can remain disabled.** Both login methods are further restricted by the DCC `dcc_members` allowlist and RLS. For Google to sign in, the chosen Google identity must correspond to an existing, approved Supabase Auth user; Google OAuth identity linking and disabled-signup behavior require live testing. An unapproved Google user is not authorized to access records. Use only public Supabase URL and publishable key in `config.js`. Never commit Google's Client Secret, Supabase's service-role secret or a user's password to GitHub.
