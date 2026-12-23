# DCC Supabase setup progress — 23 December 2026

**Scope:** account branch only. No merge or push to main.

## Latest user update

The user confirmed completing the Supabase project creation step and asked for the next steps.

## Instructions provided

1. In the newly created Supabase project, go to **SQL Editor → New query**.
2. Open `supabase/schema.sql` in this branch, copy the complete SQL, paste it into the SQL Editor and choose **Run**.
3. If successful, open **New query** and run the full `supabase/username-auth.sql` contents.
4. If a SQL error appears, stop and share the error text/screenshot rather than continuing to the next step.
5. After both scripts succeed: disable public signup; configure redirect URLs; invite two users; allowlist their Auth UUIDs; deploy the username-login Edge Function; configure the public frontend URL and publishable key; and test member and non-member access.

## Verification and limitations

- The two SQL files were verified to exist in the `account` GitHub branch.
- No Supabase connection is currently available to execute or independently verify the SQL.
- The user's confirmation of project creation is recorded; successful SQL execution is not yet confirmed.
- Do not share the database password or the service-role secret; never add them to GitHub.
- The standalone Word living report was updated locally for this task; the branch's stored DOCX has not been replaced in this update.
