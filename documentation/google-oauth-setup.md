# DCC Workspace — Google OAuth Setup Record

**Project:** DCC Workspace  
**Repository:** `ireneezheng/dccwebreport`  
**Development branch:** `account` (do not merge into `main` until explicitly approved)  
**Recorded:** 23 December 2026

## Current progress

- [x] Google Cloud project created for DCC Workspace.
- [x] Google Auth Platform branding configured.
- [x] Audience selected: **External** (Testing mode).
- [x] Web application OAuth client created in Google Cloud.
- [ ] **Rotate/reset the OAuth client secret** that was visible in the setup screenshot.
- [ ] Add the first two approved Google accounts as **Test users** in Google Auth Platform → Audience.
- [ ] In Supabase → Authentication → Sign In / Providers → Google, enter the Google OAuth **Client ID** and newly rotated **Client Secret** directly in the secure dashboard. Keep the secret out of this repository.
- [ ] Ensure the Google OAuth client's **Authorized redirect URI** exactly matches the **Callback URL (for OAuth)** shown in Supabase Google provider settings.
- [ ] Configure Supabase Auth URL Configuration and the working preview deployment URL for the `account` branch.
- [ ] Set the *public* Supabase project URL and publishable key in the development app's `config.js` (never a service-role/secret key).
- [ ] Confirm that each approved Google identity exists in Supabase Auth, then add the corresponding Auth user UUID to `public.dcc_members` as an administrator.
- [ ] Test Google sign-in, username/password sign-in, sign-out, denied outsiders, audit attribution, and shared document updates before deploying.

## Sign-in design

**Both methods remain:** existing DCC **username/password** login and optional **Continue with Google**. Neither method grants database access unless the authenticated identity is in the administrator-approved `dcc_members` allowlist; Row Level Security enforces this.

Start with two approved users. Additional members may be invited later by an administrator; public DCC registration remains disabled.

## Credential handling — IMPORTANT

- **Do not upload the OAuth client secret**, the downloaded Google OAuth JSON file, or screenshots that show secrets or tokens to public GitHub.
- The original setup screenshot visibly exposed the OAuth client secret. **Rotate/reset it in Google Cloud → Google Auth Platform → Clients → your web OAuth client**, and only use the replacement secret when configuring Supabase.
- Store credentials in the respective secure provider dashboards or a password manager, not in the repository.
- Google **Client ID** is not a secret, but its full value is intentionally omitted from this document.
- Do not share a Supabase database password, `service_role` key, Google client secret, or authentication tokens in chat.

## Relevant project files

- `collab.js` — DCC authentication and member checks.
- `account-app.js` — DCC login page with username/password and Google options.
- `supabase/schema.sql` — server-side member list, RLS and audit.
- `config.js` — public Supabase project settings (currently placeholders).
- `README.md` — full project setup overview.

**Status:** Documentation saved; Google OAuth integration is not yet live or end-to-end verified. No changes to the `main` branch.
