# DCC Workspace

DCC Workspace adalah website untuk **document control** dan **work activity reporting**. Proyek ini masih dalam tahap pengembangan awal.

## Progress saat ini

- **Frontend:** tampilan website untuk Overview, Document Register, Activity Log, dan Reports sudah dibuat.
- **Database:** struktur database dan pengaturan akses awal sudah disiapkan menggunakan Supabase.
- **Akun & login:** integrasi Supabase Authentication sedang dikembangkan. **Sign in with Google** sudah berhasil diuji dengan satu akun yang disetujui. Pilihan **username/password** dan **sign out** tersedia di frontend, tetapi seluruh alur username/password belum selesai diuji.
- **Kolaborasi:** fitur penyimpanan bersama, identitas pengguna, dan sinkronisasi data sudah dikembangkan; pengujian lengkap dengan dua akun masih perlu dilakukan.

## Teknologi

HTML, CSS, JavaScript, serta Supabase (Authentication dan PostgreSQL).

## Selanjutnya

Melanjutkan pengujian login kedua akun, penyimpanan dan pengeditan dokumen, sinkronisasi data antarpengguna, serta keamanan akses database.

> Website ini masih dalam pengembangan dan belum dinyatakan siap digunakan untuk dokumen internal yang sensitif.


## Letter Number Request — UI preview (`request` branch)

- `request.html`: employee request and unused-number return form (no DCC login).
- `request-admin.html`: standalone admin UI preview; the same UI is available in the signed-in workspace under **Requests**.
- The preview uses sample records and a dedicated browser-only demo store; it deliberately does **not** write to Supabase or the live Document Register. Demo numbers are not official letter numbers. Submission, reservation, release, reuse and the WhatsApp draft are for UI testing only. Production number format still needs DCC confirmation. The staged integration below remains disabled by default. Do not enter confidential data.


## Letter Number Request — staged database backend

The additive migration `supabase/letter-requests.sql` implements the number ledger, request state transitions, separate admin role, return token, transactional reservation/reuse and audit events. No real numbering series or admin account is enabled by default. The existing UI preview remains demo-only.

See [backend setup and testing](documentation/letter-requests-backend.md) for the migration steps, official numbering configuration, security boundaries, limitations, and disposable database test suite.



## Letter Number Request — staged frontend/backend integration

The request module now has an explicit, disabled-by-default live mode. The employee form calls a guarded Edge Function (without dashboard login), and the signed-in admin UI uses the existing DCC authentication session and narrow database RPCs. Live mode does not read/write the browser demo store. Public submission, return-link verification, idempotency, rate limiting and admin access are covered by additional automated tests. The function and migrations have not been deployed to the live Supabase project.

See [staged live-mode setup](documentation/letter-requests-backend.md#staged-live-mode-integration-test-only) for the test project, challenge keys, deployment and numbering requirements.


## Workspace regression QA

The `qa-testing` branch adds automated regression coverage for previous DCC features (authentication, Document Register, Activity Log, collaboration, reporting, export and access control) and reruns the letter request tests. See [Workspace QA](documentation/workspace-qa.md) for scope, test commands, and isolated bug fixes. Test fixtures do not use live Supabase credentials or records.

## Annual letter number format

The new staging migration [letter-requests-format.sql](supabase/letter-requests-format.sql) adds administrator-selected letter code, server approval year/month in WIB (Roman month), a shared annual counter, and same-year sequence reuse with historical number snapshots. Apply after the initial staging bootstrap/public migration, only before any numbers have been allocated. See the [numbering setup guide](documentation/letter-requests-backend.md#current-annual-numbering-format).

## Automatic Document Register (MDL) — staging only

Apply [letter-requests-mdl.sql](supabase/letter-requests-mdl.sql) in the existing staging project **after** the annual format migration. The migration refuses non-test series and unreconciled active-request collisions. It does not silently backfill historical issues. Newly issued letters generate exactly one MDL record in the same database transaction; previous issued test letters can be added explicitly with **Register in MDL**. See [MDL integration notes](documentation/letter-request-mdl.md) for setup, mapping, access rules and tests.

## Zoom Meeting Request — UI preview

The employee form `request-zoom.html` and the **Requests → Zoom meetings** admin view support synthetic meeting requests, same-day WIB start/end times, participants, translator/recording requirements, approval, request revision, cancellation, and status history. The standalone `request-zoom-admin.html` is also a browser-local mock. The demo checks overlap against approved demo meetings only; it assumes a single shared schedule. It does not contact Supabase, create Zoom links, send WhatsApp messages, or create Outlook calendar events. Never enter real meeting information. Working-hours messages, on-duty admin routing, calendar/resource availability and production permissions require a separate backend integration and UAT. Dedicated logic and browser regression tests run with the Letter Request QA workflow.
