
## Segment 14 — Pembersihan SQL Live & Ekspor Lengkap Paket Migrasi `/database/mitra/`
- Status: **Selesai**
- Perubahan:
  - Memperbarui fungsi & trigger live di `hcwlsspcarjhegrkstat` (`hris_mitra_attendance_dayoff_guard`, `submit_dayoff_attendance_with_photo`, `hr_save_attendance_adjustment`, `trg_hris_validate_outside_location`, `trg_z_mitra_attendance_dayoff_guard`, dan index `idx_approval_log_notif_all`) agar menggunakan GUC `app.mitra_*` dan kategori notifikasi Mitra (`DRIVER_CHECKPOINT_*`, `DRIVER_ORDER_*`, `ATK_ORDER_*`) tanpa sisa `reholz`, `DL[1-5]`, atau `REIMBURSEMENT`.
  - Mengekspor skema utuh dari database live ke `/database/mitra/01_schema_and_tables.sql`, `02_core_and_attendance_rpcs.sql`, `03_requests_driver_atk_rpcs.sql`, `04_admin_hr_rpcs_and_grants.sql`, `05_seed_mitra_defaults.sql` (termasuk 16 departemen & 117 item ATK, 14 kode `master_cuti` bersih, kantor `Pusat` Gempol, dan akun bootstrap `ADMIN001`), serta `FULL_MITRA_SCHEMA.sql` (lolos uji eksekusi idempotent dan nol hit string legacy).
