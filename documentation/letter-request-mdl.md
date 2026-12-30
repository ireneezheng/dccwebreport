# Letter Number Request → Document Register (MDL)

**Test environment only.** Do not apply to the official DCC database or connect it to real records.

## Installation
1. Open the existing `dcc-workspace-staging` Supabase project.
2. Run all of [letter-requests-mdl.sql](../supabase/letter-requests-mdl.sql) after the annual format migration.
3. Expect `DCC STAGING: Letter Request to Document Register integration installed`. If any error occurs, stop; the transaction rolls back.
4. Deploy the matching staging frontend. No new Edge Function, keys, or real numbering series are required.
5. In Requests select a Reserved test request, confirm **Mark as issued**, and click **View in Document Register**. Verify the record appears once, with correct creator/audit, and is not duplicated by a second issue.
6. For a previously Issued test request, use **Register in MDL** once. Previously issued numbers are not automatically copied by the migration.

## Mapping and integrity
- Number, subject, requester/PIC, department and letter date are copied; category is Letter / Correspondence. Internal and Outgoing map directly; Other is Unspecified. The register date is the current server date in WIB and completion date is the actual original issue date in WIB. Status starts Approved, since actual distribution may still be pending. Revision/approver/remarks remain blank because they were not requested.
- Only Issued letters enter the register. Pending, Reserved, Rejected or returned numbers stay in Requests and its audit history.
- A foreign key and unique request link prevent multiple MDL records. Manual records cannot use an annual sequence already reserved or issued; concurrent manual writes and allocation share a transaction lock. The database also rejects equivalent annual sequences in MDL regardless of category/month.
- Linked issued document numbers and source relationships cannot change or be deleted. Metadata can be edited and records archived using existing version checks. Phone and return tokens are not copied.
- A user without the letter-admin role cannot issue or backfill. Existing DCC membership grants visibility of registered records. Audit uses the authenticated actor, including the admin who performs a legacy backfill.

## Tests
The existing PostgreSQL suite also installs the real collaboration schema and this migration, checks atomic rollback if the register insert fails, source integrity, idempotency, authorization, audit attribution and overlapping manual registration versus allocation. Browser mocks verify the issue action and navigation. Run only against disposable test databases. Staging UAT requires the user's SQL migration and browser tests before production planning.
