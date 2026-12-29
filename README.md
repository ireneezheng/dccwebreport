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

## Pengujian otomatis

GitHub Actions menjalankan pengujian unit, database PostgreSQL terisolasi, browser Chromium, dan file ekspor Excel/PowerPoint. Pengujian menggunakan data sintetis dan autentikasi simulasi, bukan database Supabase live. Lihat [dokumentasi QA](documentation/workspace-qa.md).
