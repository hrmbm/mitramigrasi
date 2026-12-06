/**
 * HR&GA Workspace <-> HRMS Two-Way Sync Module (Kode untuk Google Apps Script)
 * ----------------------------------------------------------------------------
 * Pasang file ini sebagai file script baru di Google Apps Script (mis. HrgaSync.gs),
 * lalu sambungkan router pada fungsi doPost(e) utama.
 * Tidak mengubah sheet Karyawan secara otomatis saat HR&GA Workspace melakukan POST:
 * seluruh usulan masuk ke sheet "_HRGA_SYNC_QUEUE" dengan status PENDING sampai
 * Admin/HR menyetujuinya lewat notifikasi di HRMS.
 */

const HRGA_SYNC_QUEUE_SHEET = '_HRGA_SYNC_QUEUE';

function jsonOutHrga_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Panggil fungsi ini di baris paling atas fungsi doPost(e) existing Anda:
 *   var hrgaRes = handleHrgaSyncPost_(e);
 *   if (hrgaRes) return hrgaRes;
 * (Jika bukan payload HR&GA Sync, fungsi mengembalikan null sehingga logic WhatsApp webhook lama tetap berjalan normal.)
 */
function handleHrgaSyncPost_(e) {
  var raw = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
  if (!raw || raw.charAt(0) !== '{') return null;

  var body = null;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    return null;
  }

  var action = body && body.action ? String(body.action) : '';
  if (action !== 'hrms_sync_pull' && action !== 'hrms_sync_post') {
    return null;
  }

  try {
    var email = String(body.email || '').trim();
    var password = String(body.password || '');
    if (!email || !password) {
      return jsonOutHrga_({ ok: false, status: 401, error: 'Email dan password HRMS wajib diisi.' });
    }

    // Gunakan fungsi login() bawaan HRMS
    var auth = login(email, password, { source: 'HRGA_WORKSPACE_SYNC' });
    if (!auth || !auth.token || auth.success === false) {
      return jsonOutHrga_({
        ok: false,
        status: 401,
        error: (auth && auth.message) || 'Autentikasi HRMS gagal.'
      });
    }

    var role = String((auth.user && auth.user.role) || '').toUpperCase();
    if (role !== 'ADMIN' && role !== 'HR') {
      return jsonOutHrga_({
        ok: false,
        status: 403,
        error: 'Hanya akun ADMIN atau HR yang dapat menyinkronkan data karyawan.'
      });
    }

    if (action === 'hrms_sync_pull') {
      var empRes = getEmployees(auth.token);
      var rows = Array.isArray(empRes && empRes.data) ? empRes.data : [];
      var pending = listPendingHrgaSyncRows_();
      return jsonOutHrga_({
        ok: true,
        employees: rows,
        pendingBatches: pending.length,
        pulledAt: new Date().toISOString()
      });
    }

    if (action === 'hrms_sync_post') {
      var items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) {
        return jsonOutHrga_({ ok: false, error: 'Tidak ada item perubahan untuk diantrekan.' });
      }
      var batchId = 'SYNC-' + Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyyMMdd-HHmmss') + '-' + Math.floor(100 + Math.random() * 900);
      enqueueHrgaSyncBatch_({
        batchId: batchId,
        submittedBy: String(body.submittedBy || email),
        submittedAt: String(body.submittedAt || new Date().toISOString()),
        items: items
      });
      return jsonOutHrga_({
        ok: true,
        batchId: batchId,
        queuedCount: items.length
      });
    }
  } catch (err) {
    return jsonOutHrga_({
      ok: false,
      error: (err && err.message) ? err.message : 'Terjadi kesalahan saat memproses sync HRMS.'
    });
  }

  return null;
}

function getOrCreateHrgaSyncSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(HRGA_SYNC_QUEUE_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(HRGA_SYNC_QUEUE_SHEET);
    sheet.appendRow([
      'BATCH_ID',
      'STATUS',
      'SUBMITTED_BY',
      'SUBMITTED_AT',
      'ITEM_COUNT',
      'ITEMS_JSON',
      'REVIEWED_BY',
      'REVIEWED_AT',
      'REVIEW_NOTE'
    ]);
    sheet.hideSheet();
  }
  return sheet;
}

function enqueueHrgaSyncBatch_(batch) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getOrCreateHrgaSyncSheet_();
    sheet.appendRow([
      batch.batchId,
      'PENDING',
      batch.submittedBy || 'HR&GA Workspace',
      batch.submittedAt || new Date().toISOString(),
      Array.isArray(batch.items) ? batch.items.length : 0,
      JSON.stringify(batch.items || []),
      '',
      '',
      ''
    ]);
  } finally {
    lock.releaseLock();
  }
}

function listPendingHrgaSyncRows_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(HRGA_SYNC_QUEUE_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var status = String(values[r][1] || '').toUpperCase();
    if (status !== 'PENDING') continue;
    var items = [];
    try {
      items = JSON.parse(values[r][5] || '[]');
    } catch (e) {
      items = [];
    }
    out.push({
      _sheetRow: r + 1,
      batchId: String(values[r][0] || ''),
      status: status,
      submittedBy: String(values[r][2] || ''),
      submittedAt: String(values[r][3] || ''),
      itemCount: Number(values[r][4] || items.length || 0),
      items: items
    });
  }
  out.reverse();
  return out;
}

function normalizeNikSyncKey_(val) {
  return String(val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Dipanggil oleh UI HRMS via google.script.run untuk menampilkan notifikasi & perbandingan diff.
 */
function getPendingHrmsSyncQueue(token) {
  if (!token) return { success: false, message: 'Sesi HRMS tidak valid.' };
  var empRes = getEmployees(token);
  if (!empRes || empRes.success === false) {
    return { success: false, message: (empRes && empRes.message) || 'Gagal memuat data karyawan HRMS.' };
  }
  var batches = listPendingHrgaSyncRows_();
  var liveList = Array.isArray(empRes.data) ? empRes.data : [];
  var liveByNik = {};
  for (var i = 0; i < liveList.length; i++) {
    var row = liveList[i];
    var nikKey = normalizeNikSyncKey_(row.NIK || row.Nik || '');
    if (nikKey && !liveByNik[nikKey]) {
      liveByNik[nikKey] = row;
    }
  }
  return {
    success: true,
    batches: batches,
    liveByNik: liveByNik
  };
}

/**
 * Menyetujui sebagian atau seluruh item dalam 1 batch sync, lalu menulis ke Employee sheet
 * menggunakan fungsi updateEmployee() / addEmployee() bawaan HRMS.
 */
function approveHrmsSyncBatch(token, batchId, approvedDecisions) {
  if (!token || !batchId) {
    return { success: false, message: 'Parameter batch tidak lengkap.' };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var empRes = getEmployees(token);
    if (!empRes || empRes.success === false) {
      return { success: false, message: 'Akses HRMS ditolak atau sesi berakhir.' };
    }
    var liveByNik = {};
    var liveRows = Array.isArray(empRes.data) ? empRes.data : [];
    for (var i = 0; i < liveRows.length; i++) {
      var k = normalizeNikSyncKey_(liveRows[i].NIK || liveRows[i].Nik || '');
      if (k && !liveByNik[k]) liveByNik[k] = liveRows[i];
    }

    var sheet = getOrCreateHrgaSyncSheet_();
    var values = sheet.getDataRange().getValues();
    var targetRowIdx = -1;
    var batchItems = [];
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '') === String(batchId) && String(values[r][1] || '').toUpperCase() === 'PENDING') {
        targetRowIdx = r + 1;
        batchItems = JSON.parse(values[r][5] || '[]');
        break;
      }
    }
    if (targetRowIdx < 0) {
      return { success: false, message: 'Batch notifikasi tidak ditemukan atau sudah diproses.' };
    }

    var decisionMap = approvedDecisions || {};
    var updatedCount = 0;
    var addedCount = 0;
    var errors = [];

    for (var idx = 0; idx < batchItems.length; idx++) {
      var item = batchItems[idx];
      var nikKey = normalizeNikSyncKey_(item.nik);
      var itemDecision = decisionMap[String(idx)] || decisionMap[nikKey] || null;
      if (!itemDecision || itemDecision.approved !== true) continue;

      if (item.action === 'add') {
        var addRes = addEmployee(token, item.proposedRow || {});
        if (addRes && addRes.success === false) {
          errors.push((item.nama || item.nik) + ': ' + (addRes.message || 'gagal tambah'));
        } else {
          addedCount++;
        }
      } else if (item.action === 'update') {
        var live = liveByNik[nikKey];
        if (!live || !live._rowNumber) {
          errors.push((item.nama || item.nik) + ': data karyawan tidak ditemukan di HRMS');
          continue;
        }
        var merged = {};
        for (var prop in live) {
          if (Object.prototype.hasOwnProperty.call(live, prop) && prop !== '_rowNumber') {
            merged[prop] = live[prop];
          }
        }
        var allowedHeaders = Array.isArray(itemDecision.headers) ? itemDecision.headers : null;
        var changes = Array.isArray(item.changes) ? item.changes : [];
        var appliedFieldCount = 0;
        for (var c = 0; c < changes.length; c++) {
          var ch = changes[c];
          if (allowedHeaders && allowedHeaders.indexOf(ch.header) < 0) continue;
          merged[ch.header] = ch.to;
          appliedFieldCount++;
        }
        if (appliedFieldCount > 0) {
          var updRes = updateEmployee(token, Number(live._rowNumber), merged);
          if (updRes && updRes.success === false) {
            errors.push((item.nama || item.nik) + ': ' + (updRes.message || 'gagal update'));
          } else {
            updatedCount++;
          }
        }
      }
    }

    var finalStatus = (updatedCount + addedCount) > 0 ? 'APPROVED' : 'SKIPPED';
    sheet.getRange(targetRowIdx, 2).setValue(finalStatus);
    sheet.getRange(targetRowIdx, 7).setValue(Session.getActiveUser().getEmail() || 'HR/ADMIN');
    sheet.getRange(targetRowIdx, 8).setValue(new Date().toISOString());
    sheet.getRange(targetRowIdx, 9).setValue(
      'Update: ' + updatedCount + ', Tambah: ' + addedCount + (errors.length ? ' | Error: ' + errors.join('; ') : '')
    );

    return {
      success: errors.length === 0,
      updatedCount: updatedCount,
      addedCount: addedCount,
      errors: errors,
      message: errors.length
        ? 'Sebagian selesai (' + updatedCount + ' diperbarui, ' + addedCount + ' ditambah), error: ' + errors.join('; ')
        : 'Berhasil menyetujui: ' + updatedCount + ' karyawan diperbarui, ' + addedCount + ' karyawan ditambahkan.'
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menolak seluruh usulan perubahan pada 1 batch notifikasi.
 */
function rejectHrmsSyncBatch(token, batchId, reason) {
  if (!token || !batchId) return { success: false, message: 'Batch tidak valid.' };
  var empRes = getEmployees(token);
  if (!empRes || empRes.success === false) {
    return { success: false, message: 'Akses HRMS ditolak atau sesi berakhir.' };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getOrCreateHrgaSyncSheet_();
    var values = sheet.getDataRange().getValues();
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '') === String(batchId) && String(values[r][1] || '').toUpperCase() === 'PENDING') {
        sheet.getRange(r + 1, 2).setValue('REJECTED');
        sheet.getRange(r + 1, 7).setValue(Session.getActiveUser().getEmail() || 'HR/ADMIN');
        sheet.getRange(r + 1, 8).setValue(new Date().toISOString());
        sheet.getRange(r + 1, 9).setValue(String(reason || 'Ditolak dari notifikasi HRMS'));
        return { success: true, message: 'Batch usulan ditolak.' };
      }
    }
    return { success: false, message: 'Batch tidak ditemukan atau sudah diproses.' };
  } finally {
    lock.releaseLock();
  }
}
