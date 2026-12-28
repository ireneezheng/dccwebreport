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
- The preview uses sample records and a dedicated browser-only demo store; it deliberately does **not** write to Supabase or the live Document Register. Demo numbers are not official letter numbers. Submission, reservation, release, reuse and the WhatsApp draft are for UI testing only. Production number format, secure public submission, admin-only permissions, and transactional allocation/audit rules still require backend implementation. Do not enter confidential data.

