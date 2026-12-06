
## Segment 06 — Paket Migrasi Database Mitra, Edge Functions & Provisioning Target (`hcwlsspcarjhegrkstat`)
- Status: **Selesai**
- Perubahan & Verifikasi:
  - Membuat paket SQL portabel & modular di `/database/mitra/`:
    - `01_schema_and_tables.sql` (`27` tabel di `public`, termasuk tabel baru `driver_checkpoints`, `driver_orders`, `atk_departments`, `atk_catalog_items`, `atk_orders`; `absensi.area` dibatasi hanya `Kantor` & `Dinas Luar`; `pengajuan_cuti` bersih dari Area 1–4; tabel reimbursement/sales/incentive dihapus).
    - `02_core_and_attendance_rpcs.sql` (auth, Face ID, Storage helper, absensi reguler & Piket/Standby hanya `Kantor`/`Dinas Luar`, monitoring/summary kode `H`/`DL`/`P`/`PL`/`SDL`/`SDR-DL`, penyesuaian absensi, serta pemaksaan `job_code = NULL`).
    - `03_requests_driver_atk_rpcs.sql` (Time Off tanpa Area 1–4, 10 RPC **Checkpoint Driver** `Support`/`Outdoor`/`Indoor`/`Radin`, 9 RPC **Order Driver** dengan trigger validasi minimal `H-2`, 11 RPC **Order ATK** `OB-YYYYMMDD-NNN` & sinkronisasi katalog, serta unified `bootstrap`, `get_pending_approvals`, `get_my_pending_requests`, `rh_get_pending_cancellation_approvals`, `hr_get_pending_approval_tracking`, `hr_get_dashboard_panels`, dan `get_my_notifications`).
    - `04_admin_hr_rpcs_and_grants.sql` (direktori karyawan, profil tanpa `job_code`, dokumen, kalender, jadwal, laporan bulanan, 24 trigger tabel, serta `REVOKE`/`GRANT` ketat).
    - `05_seed_mitra_defaults.sql` (kantor pusat `Pusat` Gempol Pasuruan, 14 `master_cuti` bersih tanpa `DLKA1-4`, jadwal default, 16 departemen ATK, 117 item ATK aktif dari Workspace, dan akun bootstrap `ADMIN001` dengan PIN awal `123456`).
    - `FULL_MITRA_SCHEMA.sql` (gabungan `01`–`05`) & `MIGRATION_GUIDE.md` (panduan migrasi ke project baru).
  - Membuat `/supabase/functions/api/index.ts` (tanpa reimbursement) & `/supabase/functions/photo-retention-worker/index.ts`.
  - Menerapkan seluruh skema + seed ke `https://hcwlsspcarjhegrkstat.supabase.co`:
    - `27` tabel & seluruh RPC/trigger/extension terpasang (`HTTP 201`), bucket privat `evidence` terbuat (`200 OK`), Edge Function `api` & `photo-retention-worker` terdeploy aktif (`201`).
    - Terverifikasi live: `ping_server` (`200`), `login_pin` `ADMIN001` (`role: SUPERADMIN`, `job_code: null`), `get_master_cuti` (`14` baris), `rh_get_atk_catalog` (`16` departemen, `117` item ATK), `rh_submit_driver_order` H-0 ditolak otomatis dengan pesan minimal `H-2`, dan `/functions/v1/api` (`pingServer` `200 OK`).

## Segment 07 — Integrasi `Workspace` <-> Mitra HRIS (Checkpoint Driver, Order Driver, Order ATK, & Bridge Server)
- Status: **Selesai**
- Perubahan & Verifikasi:
  - `/Workspace/assets/js/ops-settings-logic.js`: menambahkan pengaturan mode alokasi checkpoint driver (`checkpointAllocationMode`: `retroactive_from_prev` / `forward_from_checkpoint` / `manual_schedule_only`, `checkpointRequireApproved`, `checkpointTailFallback`).
  - `/Workspace/assets/js/driver-logic.js` & `/Workspace/assets/js/driver-reports.js`: menambahkan `parseCheckpointWibInfo()`, `convertDriverCheckpointsToSegments()`, dan `normalizeHrisDriverOrders()`. Logika pembagian jam kerja & lembur driver kini otomatis menghitung irisan dari Checkpoint Driver (contoh: absen `07:00` + checkpoint `10:00` untuk `Indoor` -> `07:00–10:00` dihitung `Indoor`, irisan selanjutnya mengikuti checkpoint berikutnya hingga pulang) serta otomatis menekan anomali `NO_SCHEDULE` bila hari tersebut tercakup checkpoint.
  - `/Workspace/assets/js/ops-views.js`: menambahkan sinkronisasi & tampilan integrasi Mitra HRIS (`hrga_hris_driver_checkpoints_v1`, `hrga_hris_driver_orders_v1`, `hrga_hris_atk_orders_v1`) di Jadwal Driver, Manajemen Driver, Input ATK, dan System Settings Driver (dengan import JSON inline tanpa dialog browser).
  - `/server.js` & `/.env.example`: menambahkan `.env` loader opsional (tanpa menyimpan secret di repo), proteksi route `.env`, endpoint `/api/migration/full-sql`, serta bridge `/api/hris-bridge/status`, `/api/hris-bridge/pull`, dan `/api/hris-bridge/sync-atk-catalog`; memperbarui `priorityOrder` tabel Mitra (`driver_checkpoints`, `driver_orders`, `atk_departments`, `atk_catalog_items`, `atk_orders`).
  - Terverifikasi test & syntax: `node --check` seluruh file JS terkait bersih, dan `node --test Workspace/tests/driver-checkpoint-bridge.test.mjs` lulus `2/2` (memverifikasi irisan retroaktif/maju/manual, alokasi payroll Indoor/Outdoor, kode checksheet `I`/`O`, dan normalisasi Order Driver).

