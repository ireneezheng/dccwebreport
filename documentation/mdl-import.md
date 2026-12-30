# Import & merge Document Register (MDL)

**Staging only while testing.** No real company records in staging.

1. Run `supabase/mdl-import.sql` in the staging project after the existing letter/MDL schema. The additive migration creates an admin-only RPC and a series-insertion guard; it does not create records, reset numbers or deploy an Edge Function.
2. Sign in as a DCC letter request administrator. Open **Document Register → Import MDL**, or **Data & Backup → Import Excel / CSV**.
3. Choose an XLSX sheet or UTF-8 comma-separated CSV (8 MB maximum, 500 data rows per batch, 100 columns; header row 1–20). Map fields; no original file is uploaded. Dates are DD-MM-YYYY, DD/MM/YYYY, ISO or Excel-formatted date cells. Registration date, document number and title are required. XLSX displayed text retains formatted revisions; missing optional fields default to blank, Other, Unspecified, Draft as shown.
4. Preview sends mapped rows to the database for validation only, no writes. Inspect ready, duplicate and invalid rows. Only ready rows can be confirmed. Existing documents, annual sequence collisions and existing request-ledger allocations are skipped, not replaced. Invalid rows are skipped; correct them and re-import.
5. Confirm import. The database serializes imports with request allocations and ordinary MDL saves, validates again, inserts with server-stamped importer/time and raises the configured annual series only when necessary. The import audit is visible via History. No series is automatically created or enabled; subsequently configured years respect existing registered high-water values. Returned ledger numbers retain their existing reuse rules.
6. Verify results and history. Importing the same file twice will not duplicate documents. Do not treat a preview as an official allocation or a backup/restore.

Only Document Register data is included; prior JSON backup import remains separate. Excel macros, legacy .xls, formulas requiring recalculation, arbitrary column values outside the workspace enums, and automatic external document migration are not supported. For official use, verify numbering outside this database and approve the production release separately.
