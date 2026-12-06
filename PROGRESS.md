
## Segment 12 — Penyelesaian Step 3: Router API Mitra, Guards, & Siklus Navigasi
- Status: **Selesai**
- Perubahan:
  - Memperbarui `/index.html` bagian logging (`[Mitra]`), cache key/service worker registration (`./sw.js?v=98`), serta auto-update meta check (`mitra-release`).
  - Memperbarui `RH_RPC_READ_WHITELIST`, `rpcUncached`, `isMobileScreenAllowed`, click guard, `RESTORABLE`, dan `NAV_DETAIL_SCREENS` (`s-opdet`, `s-driver-order`, `s-atk-order`).
  - Mengganti seluruh routing `api()` dari modul lama (Reimbursement & Checkpoint Sales) menjadi endpoint Mitra: **Checkpoint Driver** (`rh_submit_driver_checkpoint`, `rh_get_my_driver_checkpoints`, `rh_get_driver_checkpoints`, approval & cancel), **Order Driver** (`rh_submit_driver_order`, `rh_get_my_driver_orders`, `rh_get_driver_orders`, approval & cancel), **Order ATK** (`rh_get_atk_catalog`, `rh_submit_atk_order`, `rh_get_my_atk_orders`, `rh_get_atk_orders`, `rh_sync_atk_catalog`, approval & cancel), serta memastikan `p_job_code: null` pada penyimpanan profil karyawan.
