# DCC Workspace

Web workspace untuk **Document Control & Reporting** di PLTU KALTENG-1.

## Status

- **Workspace:** Overview, Document Register (MDL), Activity Log, Reports, shared database, user attribution, edit history, username/password dan Google Sign-In.
- **MDL import:** Excel/CSV mapping, dry-run duplicate/invalid preview, append-only merge, audit attribution and annual number high-water protection (requires MDL import migration).
- **Letter Number Request:** form karyawan, approval, nomor surat tahunan, bulan Romawi sesuai tanggal approval WIB, reserve/issue, pengembalian nomor belum terpakai menjadi Obsolete (tidak dipakai ulang), audit history, dan pencatatan MDL atomik saat issued.
- **Zoom Meeting Request:** form karyawan sederhana tanpa private status link, queue admin, alokasi akun Zoom dan conflict check, revisi jadwal oleh DCC, pembatalan, riwayat, dan input undangan Zoom manual.
- **WhatsApp:** draft balasan yang direview dan dikirim manual oleh admin. Tidak ada pengiriman otomatis.
- **QA:** unit, browser Chromium, PostgreSQL dengan transaksi bersamaan, access control, dan pengujian ekspor XLSX/PPTX. Pengujian menggunakan data sintetis/disposable DB atau mocked API, bukan production.

## Lingkungan

- `main`: workspace production asli. Release kandidat mempertahankan koneksi database production dan menahan Letter/Zoom/MDL import sampai checklist production disetujui.
- `release/request-2027`: review PR dengan fitur baru terkunci; bukan go-live.
- `request`: pengembangan dan QA fitur request. Konfigurasi branch ini bukan konfigurasi production.
- [DCC staging](https://ireneezheng.github.io/dccwebreport-staging/): integrasi testing dengan database Supabase staging terpisah. **Synthetic data only.**

Jangan gunakan staging untuk dokumen atau data pribadi aktual. Jangan langsung merge konfigurasi staging ke main. Production belum diaktifkan untuk modul request baru. Release hold sengaja menutup UI dan API adapter; aktivasi membutuhkan perubahan konfigurasi yang direview setelah migration production.

## Dokumentasi

- [Production readiness checklist](documentation/production-readiness.md)
- [Workspace QA](documentation/workspace-qa.md)
- [Letter request setup dan test](documentation/letter-requests-backend.md)
- [MDL Excel/CSV import](documentation/mdl-import.md)
- [MDL integration](documentation/letter-request-mdl.md)
- [Zoom request, admin revision dan manual invitation](documentation/zoom-requests-backend.md)

## Backlog (tidak diperlukan untuk mode manual)

Zoom API, Outlook Calendar, WhatsApp API resmi, jadwal kerja dan duty-admin routing. Pengaturan eksternal tersebut tidak diklaim aktif.

### Request policy update
Before enabling requests, apply `supabase/letter-requests-obsolete.sql` after the MDL migrations and `supabase/zoom-no-whatsapp.sql` after the Zoom migrations; redeploy the updated Zoom Edge Function. Production release hold remains unchanged.
