# Panduan Migrasi Database Mitra HRIS (`PT. Mitra Binamandiri Makmur`)

Paket SQL di folder `/database/mitra/` berisi skema bersih lengkap, RPC, trigger, dan data awal (termasuk 16 departemen & 117 item ATK dari Workspace serta akun awal `ADMIN001`). File-file ini dapat dipindahkan kapan saja ke **project Supabase baru mana pun**.

---

## Daftar File Migrasi (`/database/mitra/`)

1. `01_schema_and_tables.sql` — Ekstensi (`pgcrypto`, `pg_trgm`, `uuid-ossp`, `vector`), seluruh tabel inti, tabel baru (`driver_checkpoints`, `driver_orders`, `atk_departments`, `atk_catalog_items`, `atk_orders`), index, constraint (`Kantor` vs `Dinas Luar`, tanpa `Area 1-4` dan `job_code` kosong), serta RLS aktif di semua tabel.
2. `02_core_and_attendance_rpcs.sql` — Auth (`login_pin`, `session_karyawan`, `logout`, `change_my_password`), Face ID, private storage helper, absensi reguler & Piket/Standby (`Kantor` vs `Dinas Luar`), ringkasan & monitoring kehadiran, serta penyesuaian absensi Superadmin.
3. `03_requests_driver_atk_rpcs.sql` — Time Off / Cuti + pembatalan, Checkpoint Driver (`Support`, `Outdoor`, `Indoor`, `Radin`), Order Driver (minimal `H-2`), Order ATK (`OB-YYYYMMDD-NNN` + sinkronisasi katalog), notifikasi, dan dashboard panel terpadu.
4. `04_admin_hr_rpcs_and_grants.sql` — Direktori karyawan, data personal, kontrak berakhir, dokumen karyawan, kalender kerja, jadwal shift, aturan aplikasi, trigger tabel, dan hak eksekusi RPC.
5. `05_seed_mitra_defaults.sql` — Kantor pusat `Pusat` (Gempol, Pasuruan), `master_cuti` bersih, aturan jadwal default, 16 departemen ATK, 117 item ATK aktif dari Workspace, dan akun bootstrap `SUPERADMIN`.
6. `FULL_MITRA_SCHEMA.sql` — Gabungan lengkap `01` s/d `05` untuk migrasi satu kali jalan.

---

## Cara Migrasi ke Project Supabase Baru

### Opsi A — Via Supabase SQL Editor (Paling Mudah)
1. Buat project baru di [Supabase Dashboard](https://supabase.com/dashboard).
2. Buka **SQL Editor** → buat query baru → tempel isi `FULL_MITRA_SCHEMA.sql` (atau jalankan berurutan `01` → `02` → `03` → `04` → `05`) lalu klik **Run**.
3. Buka menu **Storage** → klik **New bucket** → isi nama `evidence`, pastikan toggle **Public bucket** dalam kondisi **OFF (Private)**.
4. Deploy Edge Function `api` (dan opsional `photo-retention-worker`) via Supabase CLI:
   ```bash
   supabase login
   supabase link --project-ref <PROJECT_REF_BARU>
   supabase functions deploy api --no-verify-jwt
   supabase functions deploy photo-retention-worker
   ```
5. Salin **Project URL** dan **anon / publishable key** ke konfigurasi `SUPABASE_URL` & `SUPABASE_ANON_KEY` pada `index.html` dan `server.js` (atau environment variables).

### Opsi B — Via PostgreSQL `psql`
```bash
psql "<POSTGRES_CONNECTION_STRING>" -f database/mitra/FULL_MITRA_SCHEMA.sql
```

---

## Akun Login Bootstrap Awal
- **NIK**: `ADMIN001`
- **PIN Sementara**: `123456` *(wajib segera diganti melalui menu Akun / Profil setelah login pertama)*
- **Role**: `SUPERADMIN`

---

## Sinkronisasi Bridge Aplikasi `Workspace` ↔ `Mitra HRIS`
Jika menjalankan server lokal/cloud penuh (`node server.js`), atur environment variable pada `.env` (berdasarkan `.env.example`, tanpa pernah commit file `.env`):
- `MITRA_SUPABASE_URL`
- `MITRA_SUPABASE_SERVICE_ROLE_KEY` *(opsional untuk auto-bridge ke HRIS)*
- `WORKSPACE_SUPABASE_URL`
- `WORKSPACE_SUPABASE_SERVICE_ROLE_KEY` *(opsional untuk auto-sync katalog ATK & Checkpoint Driver)*

Bila variabel server bridge belum diisi, aplikasi tetap berjalan penuh menggunakan **Sync JSON/SQL Manual** di panel Workspace dan Database Migration Vault (`dbmigration`).
