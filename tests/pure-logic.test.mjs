import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const mig04 = fs.readFileSync(path.join(ROOT, 'database/migrations/20261204_reports_admin_permissions_and_checkpoints.sql'), 'utf8');
const mig05 = fs.readFileSync(path.join(ROOT, 'database/migrations/20261205_full_sync_formulas_areas_deactivation_and_manage.sql'), 'utf8');
const mig06 = fs.readFileSync(path.join(ROOT, 'database/migrations/20261206_checkpoint_daily_reset.sql'), 'utf8');
const mig07 = fs.readFileSync(path.join(ROOT, 'database/migrations/20261207_employee_sync_and_checkpoint_cancellations.sql'), 'utf8');
const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

function loadPureHelpers() {
  const startMarker = '/* ---------- Flexible Work Rules & Area Restrictions Engine ---------- */';
  const endMarker = '/* Log error lokal:';
  const sIdx = html.indexOf(startMarker);
  const eIdx = html.indexOf(endMarker);
  assert.ok(sIdx > 0 && eIdx > sIdx, 'Pure helper section markers must exist in index.html');
  const slice = html.slice(sIdx, eIdx);

  const windowStub = { crypto: globalThis.crypto };
  const sandbox = {
    window: windowStub,
    globalThis: windowStub,
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    btoa,
    atob,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: { userAgent: 'node-test', onLine: true },
    S: { user: null },
    DATA: { karList: [], empList: [] },
    CACHE: {},
    toast: () => {},
    console
  };
  windowStub.window = windowStub;
  vm.runInNewContext(slice, sandbox, { filename: 'pure-helpers-slice.js' });
  return { w: windowStub, s: sandbox };
}

const { w } = loadPureHelpers();

test('1. Release markers across index.html & sw.js are synchronized', () => {
  assert.match(html, /<meta name="reholz-release" content="v14\.18\.0-hris-audit-fixes">/);
  assert.match(html, /<meta name="app-release" content="v14\.18\.0-hris-audit-fixes">/);
  assert.match(html, /var RH_HTML_RELEASE = 'v14\.18\.0-hris-audit-fixes';/);
  assert.match(html, /var RH_DISPLAY_VERSION = 'v14\.18\.0';/);
  assert.match(html, /\.\/sw\.js\?v=96/);
  assert.match(sw, /const RH_SW_RELEASE = 'v96-hris-audit-fixes';/);
  assert.match(sw, /const RH_EXPECTED_HTML_RELEASE = 'v14\.18\.0-hris-audit-fixes';/);
  assert.match(sw, /const RH_SHELL_CACHE = 'rehholz-app-shell-v96';/);
});

test('2. Legacy terminology ("Area lainnya" / "Surabaya & Sekitarnya") removed from UI & standardized', () => {
  assert.equal(w.rhNormalizeAreaDisplay('Surabaya & Sekitarnya'), 'Area Sekitar');
  assert.equal(w.rhNormalizeAreaDisplay('Area lainnya'), 'Area Lain');
  assert.equal(w.rhNormalizeAreaDisplay('Area lainnya', { recapLabel: true }), 'Area Lain');
  assert.equal(w.rhNormalizeAreaDisplay('AX'), 'Area Lain');
  assert.equal(w.rhNormalizeAreaDisplay('SBY'), 'Area Sekitar');
  assert.equal(w.rhNormalizeAbsensiAreaValue('Area lainnya'), 'Area Lain');
  assert.equal(w.rhNormalizeAbsensiAreaValue('Surabaya & Sekitarnya'), 'Area Sekitar');
  assert.ok(!/<option[^>]*value=["']Area lainnya["']/i.test(html), 'No HTML <option> should carry value="Area lainnya"');
  assert.ok(!/<option[^>]*>Area lainnya<\/option>/i.test(html), 'No HTML <option> should display Area lainnya');
  assert.ok(!/<option[^>]*>Surabaya/i.test(html), 'No HTML <option> should display Surabaya & Sekitarnya');
});

test('3. Attendance codes synchronize across Area Sekitar, DL1-DLL, SDL1-SDLL, P-PL, SDR-DL1-DLL, and approval filter', () => {
  // Regular office & Area Sekitar -> H
  assert.equal(w.rhResolveStandardAttendanceCode({ area: 'Dalam Kantor', clock_in: '08:00' }), 'H');
  assert.equal(w.rhResolveStandardAttendanceCode({ area: 'Area Sekitar', clock_in: '08:00' }), 'H');
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_code: 'H', clock_in_area: 'Area 1' }), 'DL1');
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_code: 'H', area: 'Area Lain' }), 'DLL');

  // Standby (day off)
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'STANDBY', outside_area: 'Area 2', is_day_off: true }), 'SDL2');
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'STANDBY', outside_area: 'Area Lain', is_day_off: true }), 'SDLL');

  // Piket (day off)
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'PIKET', outside_area: 'Dalam Kantor', is_day_off: true }), 'P');
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'PIKET', outside_area: 'Area 3', is_day_off: true }), 'P3');
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'PIKET', outside_area: 'Area Lain', is_day_off: true }), 'PL');

  // Sakit surat dokter saat Dinas Luar -> SDR-DL*
  assert.equal(w.rhResolveStandardAttendanceCode({ time_off_code: 'SDR', sick_outside_area: 'Area 4' }), 'SDR-DL4');
  assert.equal(w.rhResolveStandardAttendanceCode({ time_off_code: 'SDR', sick_outside_area: 'Area Lain' }), 'SDR-DLL');

  // Unapproved monitoring rows must not upgrade summary code to DL1
  const enriched = w.rhEnrichAttendanceSummaryRows(
    [{ employee_id: '0010', date: '2026-11-27', attendance_code: 'H', check_in: '08:00' }],
    [
      { employee_id: '0010', date: '2026-11-27', event_type: 'Clock In', outside_location: true, area: 'Area 1', status_approval: 'PENDING_ATASAN' },
      { employee_id: '0010', date: '2026-11-27', event_type: 'Clock Out', outside_location: false, area: 'Dalam Kantor', status_approval: 'VALID' }
    ]
  );
  assert.equal(enriched[0].attendance_code, 'H');

  // Approved monitoring rows DO upgrade mixed day to DL1
  const enrichedApproved = w.rhEnrichAttendanceSummaryRows(
    [{ employee_id: '0010', date: '2026-11-27', attendance_code: 'H', check_in: '08:00' }],
    [
      { employee_id: '0010', date: '2026-11-27', event_type: 'Clock In', outside_location: true, area: 'Area 1', status_approval: 'DISETUJUI' },
      { employee_id: '0010', date: '2026-11-27', event_type: 'Clock Out', outside_location: false, area: 'Dalam Kantor', status_approval: 'VALID' }
    ]
  );
  assert.equal(enrichedApproved[0].attendance_code, 'DL1');
});

test('4. Incentive math zeroes meal & transport for HYBRID/WFA while keeping office/Area Sekitar subsidies', () => {
  const formula = { meal_other: 20000, meal_ob: 10000, transport_daily: 15385, phone_daily: 3846 };

  const hybridTotals = w.rhComputeIncentiveRowTotals({
    employee_id: '0099',
    job_code: 'HYBRID',
    meal_days: 20,
    meal_amount: 400000,
    transport_days: 20,
    transport_amount: 307700,
    phone_days: 20,
    phone_amount: 76920,
    reimbursement_entertain_amount: 100000
  }, formula);
  assert.equal(hybridTotals.meal, 0);
  assert.equal(hybridTotals.mealDays, 0);
  assert.equal(hybridTotals.transport, 0);
  assert.equal(hybridTotals.transportDays, 0);
  assert.equal(hybridTotals.phone, 76920);
  assert.equal(hybridTotals.reimEntertain, 100000);
  assert.equal(hybridTotals.total, 176920);
  assert.equal(hybridTotals.isNoMealTransportJob, true);

  const wfaTotals = w.rhComputeIncentiveRowTotals({
    employee_id: '0100',
    job_code: 'WFA',
    meal_amount: 400000,
    transport_amount: 300000,
    phone_amount: 76920
  }, formula);
  assert.equal(wfaTotals.meal, 0);
  assert.equal(wfaTotals.transport, 0);
  assert.equal(wfaTotals.total, 76920);

  const staffTotals = w.rhComputeIncentiveRowTotals({
    employee_id: '0020',
    job_code: 'STAFF',
    meal_days: 20,
    meal_amount: 400000,
    transport_days: 20,
    transport_amount: 307700,
    phone_days: 20,
    phone_amount: 76920
  }, formula);
  assert.equal(staffTotals.meal, 400000);
  assert.equal(staffTotals.transport, 307700);
  assert.equal(staffTotals.total, 784620);
});

test('5. Incentive Audit segment discovery & filtering works with standard & dynamic columns', () => {
  const sampleRows = [
    {
      employee_id: '0010',
      nama: 'Chadaffi',
      job_code: 'PM',
      bonus_proyek_amount: 250000,
      meal_amount: 40000,
      area_2_amount: 150000,
      details: [
        { date: '2026-11-10', attendance_code: 'H', area: 'Area Sekitar', punctuality_status: 'ON_TIME', meal_eligible: true, meal_amount: 20000, transport_eligible: true, transport_amount: 15385, phone_eligible: true },
        { date: '2026-11-11', attendance_code: 'DL2', area: 'Area 2', punctuality_status: 'ON_TIME', outside_eligible: true, outside_amount: 150000, phone_eligible: true }
      ]
    },
    {
      employee_id: '0099',
      nama: 'Budi Hybrid',
      job_code: 'HYBRID',
      meal_amount: 0,
      transport_amount: 0,
      reimbursement_entertain_amount: 120000,
      details: [
        { date: '2026-11-10', attendance_code: 'H', area: 'Dalam Kantor', punctuality_status: 'ON_TIME', meal_amount: 20000, transport_amount: 15385, phone_eligible: true }
      ]
    }
  ];

  const segments = w.rhDiscoverIncentiveAuditSegments(sampleRows);
  assert.ok(segments.some((s) => s.key === 'MEAL'));
  assert.ok(segments.some((s) => s.key === 'OUTSIDE_2'));
  assert.ok(segments.some((s) => s.key === 'DYN:bonus_proyek_amount'), 'New dynamic backend *_amount columns must appear automatically');

  const outside2 = w.rhBuildIncentiveAuditView(sampleRows, 'OUTSIDE_2', 'ALL', {});
  assert.equal(outside2.rows.length, 1);
  assert.equal(outside2.rows[0].segmentValue, 150000);
  assert.match(outside2.rows[0].reason, /Dinas Luar Area 2/);

  const mealView = w.rhBuildIncentiveAuditView(sampleRows, 'MEAL', 'ALL', {});
  const hybridRow = mealView.rows.find((r) => r.nik === '0099');
  assert.equal(hybridRow.segmentValue, 0);
  assert.match(hybridRow.reason, /HYBRID.*tanpa uang makan & transport/i);
});

test('6. Synchronized Attendance XLSX workbook generates 3 sheets with live Excel formulas', () => {
  const sheets = w.rhBuildSynchronizedAttendanceWorkbook([
    { employee_id: '0020', full_name: 'Andi Staff', job_code: 'STAFF', date: '2026-11-10', check_in: '07:55', check_out: '17:05', punctuality_status: 'ON_TIME', attendance_code: 'H', area: 'Area Sekitar' },
    { employee_id: '0020', full_name: 'Andi Staff', job_code: 'STAFF', date: '2026-11-11', check_in: '08:00', check_out: '17:00', attendance_code: 'DL2', area: 'Area 2' },
    { employee_id: '0099', full_name: 'Citra Hybrid', job_code: 'HYBRID', date: '2026-11-10', check_in: '09:00', check_out: '18:00', punctuality_status: 'ON_TIME', attendance_code: 'H', area: 'Dalam Kantor' }
  ], { meal_other: 20000, meal_ob: 10000, transport_daily: 15385, phone_daily: 3846 });

  assert.equal(sheets.length, 3);
  assert.deepEqual(Array.from(sheets, (s) => s.name), ['Laporan Absensi', 'Rekap Insentif (Rumus)', 'Tarif Formula']);
  const recap = sheets[1].rows;
  assert.equal(recap[1][0], '0020');
  assert.ok(recap[1][6].f.includes('IF(OR(C2="HYBRID",C2="WFA"),0'), 'Excel formula must exclude HYBRID/WFA from Uang Makan');
  assert.ok(recap[1][8].f.includes('IF(OR(C2="HYBRID",C2="WFA"),0'), 'Excel formula must exclude HYBRID/WFA from Transport');
  assert.ok(recap[1][13].f.includes('COUNTIFS'));
  assert.ok(recap[1][14].f.includes("'Tarif Formula'!"));
});

test('7. UI structure & SQL migration invariants match all user specifications', () => {
  // Separate Audit Insentif page, Rekap Insentif has single table
  assert.ok(html.includes('id="rkp-incentive-audit"'));
  assert.ok(html.includes('data-p="incentive-audit"'));
  const recapFnSlice = html.slice(html.indexOf('function loadIncentiveEmployeeRecap()'), html.indexOf('function incentiveLedgerPeriodLabel('));
  assert.ok(!recapFnSlice.includes('rk-inc-audit-details'), 'Rekap Insentif must render only 1 table without inline details audit dropdowns');

  // Role permissions default includes incentive-audit and side-by-side matrix UI exists
  const rp = w.rhDefaultRolePermissions();
  assert.ok('incentive-audit' in rp.KARYAWAN.desktopMenus);
  assert.ok('incentive-audit' in rp.ADMIN.desktopMenus);
  assert.ok(html.includes('rk-roleaccess-matrix'));

  // Karyawan Nonaktif view tabs & exact columns
  assert.ok(html.includes('data-emp-view="NONAKTIF"'));
  assert.ok(html.includes('Tanggal Nonaktif'));
  assert.ok(html.includes('Alasan'));
  assert.ok(html.includes('Keterangan'));

  // n8n-style Formula flowchart
  assert.ok(html.includes('rkFormulaN8nFlow'));
  assert.ok(html.includes('rh-n8n-canvas'));

  // Manajemen Data date range & sales checkpoints tab
  assert.ok(html.includes('rh_admin_delete_sales_checkpoints_range'));
  assert.ok(html.includes('Checkpoint Sales'));

  // SQL migrations verified & patched
  assert.ok(!mig04.includes('k.atasan_id'), '20261204 must use k.approval_line_id instead of k.atasan_id');
  assert.ok(mig04.includes('k.approval_line_id'));
  assert.ok(mig04.includes('migration_key, applied_at, notes'));
  assert.ok(mig05.includes("NOT IN ('HYBRID','WFA')"));
  assert.ok(mig05.includes('hr_deactivate_karyawan'));
  assert.ok(mig05.includes('rh_admin_get_attendance_range'));
  assert.ok(mig05.includes('rh_admin_delete_sales_checkpoints_range'));
  assert.ok(mig05.includes("p_date > v_today_wib"), '20261205 fixes today attendance adjustment insert guard');
});

test('8. Laporan Presensi Kode Presensi & Dashboard Checkpoint Sales connection', () => {
  // Absent / no clock-in row with stale area metadata must stay — (not DLL)
  assert.equal(w.rhResolveStandardAttendanceCode({ area: 'Area Lain', check_in: null, check_out: null }, false, false), '—');
  // In-office row with outside_location=false must stay H even if stale area='Area Lain'
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_code: 'H', area: 'Area Lain', outside_location: false, check_in: '08:00' }, true, false), 'H');
  // Branch/location_setting_name must not hijack area
  assert.equal(w.rhResolveStandardAttendanceCode({ location_setting_name: 'Area 1', check_in: '08:00' }, true, false), 'H');
  // Piket in Area Sekitar must stay P (not H)
  assert.equal(w.rhResolveStandardAttendanceCode({ attendance_mode: 'PIKET', area: 'Area Sekitar', attendance_code: 'P', check_in: '09:00' }, true, false), 'P');

  // SQL hr_get_attendance_summary must guard event_area behind outside_location IS TRUE (no hardcoded TRUE fallback)
  const summarySql = mig05.slice(mig05.indexOf('CREATE OR REPLACE FUNCTION public.hr_get_attendance_summary'), mig05.indexOf('CREATE OR REPLACE FUNCTION public.hr_get_attendance_monitoring'));
  assert.ok(summarySql.includes('WHEN BOOL_OR(COALESCE(a.outside_location,FALSE))'), 'hr_get_attendance_summary event_area must check outside_location before calling rh_normalize_absensi_area(..., TRUE)');

  // SQL hr_get_dashboard_panels must return sales_checkpoints_today
  assert.ok(mig05.includes("'sales_checkpoints_today'"));

  // Checkpoint RPC callers in index.html must match 20261204/20261205 signatures
  assert.ok(!html.includes('p_date_from'), 'Checkpoint RPCs must use p_start_date / p_end_date');
  assert.ok(!html.includes('p_checkpoint_id'), 'rh_admin_delete_sales_checkpoint must use p_id');
  assert.ok(html.includes('p_lat: cp.latitude'), 'rh_submit_checkpoint must send p_lat');
  assert.ok(html.includes('p_lon: cp.longitude'), 'rh_submit_checkpoint must send p_lon');

  // Dashboard connects Checkpoint Sales panel & actions
  assert.ok(html.includes('rk-dash-panel--checkpoint'));
  assert.ok(html.includes('Checkpoint Sales Hari Ini'));
  assert.ok(html.includes('data-rk-dash-go="sales"'));

  // Auto-sync pending local checkpoints & rh_submit mutation cache invalidation
  assert.ok(html.includes('rhSyncPendingLocalCheckpoints'));
  assert.ok(html.includes('rh_submit|'));
  assert.ok(html.includes('isRpcMissing'));
});

test('9. Manajemen Data multi-select checkbox & bulk deletion helpers', () => {
  let sel = w.rhUpdateManageSelection({}, ['id1', 'id2'], true);
  let state = w.rhComputeManageSelectionState(sel, ['id1', 'id2', 'id3']);
  assert.equal(state.count, 2);
  assert.equal(state.total, 3);
  assert.equal(state.allSelected, false);
  assert.equal(state.indeterminate, true);

  // Select all & prune stale/non-visible IDs
  sel = w.rhUpdateManageSelection(sel, ['id3', 'stale99'], true);
  state = w.rhComputeManageSelectionState(sel, ['id1', 'id2', 'id3']);
  assert.equal(state.count, 3);
  assert.equal(state.allSelected, true);
  assert.equal(state.indeterminate, false);
  assert.deepEqual(Array.from(state.selectedIds), ['id1', 'id2', 'id3']);

  // Uncheck single row
  sel = w.rhUpdateManageSelection(sel, 'id2', false);
  state = w.rhComputeManageSelectionState(sel, ['id1', 'id2', 'id3']);
  assert.equal(state.count, 2);
  assert.equal(state.indeterminate, true);

  // UI hooks & Time Off row click guard
  assert.ok(html.includes('data-rk-manage-select-all="1"'));
  assert.ok(html.includes('data-rk-manage-check='));
  assert.ok(html.includes('data-rk-manage-delete-selected="1"'));
  assert.ok(html.includes('async function adminManageDeleteSelected()'));
  assert.ok(html.includes("ev.target.closest('button, a, input, label, .rk-manage-check-cell')"));
});

test('10. Persebaran Karyawan checkpoint marker uses red teardrop pin & two-line permanent tooltip', () => {
  const pinHtml = w.rhCheckpointMapPinHtml();
  assert.ok(pinHtml.includes('viewBox="0 0 25 41"'));
  assert.ok(pinHtml.includes('fill="#D92D20"'));
  const tipHtml = w.rhFormatCheckpointMapTooltip('Citra Devi Afrinal', 1);
  assert.ok(tipHtml.includes('Citra Devi Afrinal'));
  assert.ok(tipHtml.includes('Checkpoint 1'));
  assert.ok(tipHtml.indexOf('Citra Devi Afrinal') < tipHtml.indexOf('Checkpoint 1'));
  assert.ok(html.includes("className:'rk-checkpoint-map-label'"));
  assert.ok(html.includes('permanent:true,direction:\'top\''));
});

test('11. Sales checkpoints reset daily per Asia/Jakarta calendar day & per employee', () => {
  // WIB midnight boundary conversion (+07:00)
  assert.equal(w.rhJakartaDateIsoFromValue('2026-12-03T17:30:00Z'), '2026-12-04');
  assert.equal(w.rhJakartaDateIsoFromValue('2026-12-03T16:59:59Z'), '2026-12-03');
  assert.equal(w.rhJakartaDateIsoFromValue(new Date('2026-12-03T18:00:00Z')), '2026-12-04');
  assert.equal(w.rhNormalizeCheckpointRow({ checkpoint_date: '2026-12-04', checkpoint_at: '2026-12-04T01:00:00Z' }).dateIso, '2026-12-04');

  const multiDayRows = [
    // Yesterday (2026-12-03 WIB): 3 checkpoints for EMP01
    { id: 'y1', employee_id: 'EMP01', checkpoint_date: '2026-12-03', checkpoint_at: '2026-12-03T02:00:00Z', sequence_no: 1, start_from: 'Kantor', arrived_coord: '-7.25, 112.75', company_firm: 'PT A' },
    { id: 'y2', employee_id: 'EMP01', checkpoint_date: '2026-12-03', checkpoint_at: '2026-12-03T04:00:00Z', sequence_no: 2, start_from: 'PT A', arrived_coord: '-7.26, 112.76', company_firm: 'PT B' },
    { id: 'y3', employee_id: 'EMP01', checkpoint_date: '2026-12-03', checkpoint_at: '2026-12-03T07:00:00Z', sequence_no: 3, start_from: 'PT B', arrived_coord: '-7.27, 112.77', company_firm: 'PT C' },
    // Today (2026-12-04 WIB): persisted DB sequence_no might have been 4 before migration, must renumber to 1
    { id: 't1', employee_id: 'EMP01', checkpoint_date: '2026-12-04', checkpoint_at: '2026-12-04T01:30:00Z', sequence_no: 4, start_from: 'Kantor', arrived_coord: '-7.28, 112.78', company_firm: 'PT D' },
    // Another employee today also starts from 1
    { id: 'e2t1', employee_id: 'EMP02', checkpoint_date: '2026-12-04', checkpoint_at: '2026-12-04T02:00:00Z', sequence_no: 9, start_from: 'Gudang', arrived_coord: '-7.29, 112.79', company_firm: 'PT E' }
  ];

  // Yesterday-only rows must not leak into today or prefill #cpStartFrom
  const yesterdayOnly = multiDayRows.filter((r) => r.checkpoint_date === '2026-12-03');
  assert.equal(w.rhFilterCheckpointsForDate(yesterdayOnly, '2026-12-04', 'EMP01').length, 0);
  assert.equal(w.rhResolveNextCheckpointStartFrom(yesterdayOnly, '2026-12-04'), '');

  // Today rows filter cleanly & carry forward latest destination of today only
  const todayForEmp1 = w.rhFilterCheckpointsForDate(multiDayRows, '2026-12-04', 'EMP01');
  assert.equal(todayForEmp1.length, 1);
  assert.equal(w.rhResolveNextCheckpointStartFrom(todayForEmp1, '2026-12-04'), 'PT D');

  // Daily numbering resets to #0001 per employee per Jakarta calendar day
  const numbered = w.rhAssignDailyCheckpointNumbers(multiDayRows);
  const byId = Object.fromEntries(numbered.map((r) => [r.id, r]));
  assert.equal(byId.y1.sequenceNo, 1);
  assert.equal(byId.y3.sequenceNo, 3);
  assert.equal(byId.t1.sequenceNo, 1);
  assert.equal(byId.t1.nomor, '0001');
  assert.equal(byId.e2t1.sequenceNo, 1);
  assert.equal(byId.e2t1.nomor, '0001');

  // Lifecycle & rollover hooks + migration SQL invariants
  assert.ok(html.includes('function rhEnsureCheckpointDayFresh()'));
  assert.ok(html.includes('function rhCheckDayRollover('));
  assert.ok(html.includes("document.addEventListener('visibilitychange'"));
  assert.ok(html.includes("window.addEventListener('pageshow'"));
  assert.ok(html.includes('panelsDate'));
  assert.ok(mig06.includes('ROW_NUMBER() OVER'));
  assert.ok(mig06.includes('PARTITION BY upper(btrim(employee_id)), checkpoint_date'));
  assert.ok(mig06.includes('pg_advisory_xact_lock'));
  assert.ok(mig06.includes("AT TIME ZONE 'Asia/Jakarta'"));
});

test('12. All interactive tables have search filters and unnecessary UI guides are removed', () => {
  assert.ok(html.includes('function rhFilterTableRows(tableEl, query, options)'));
  assert.ok(html.includes('function rhAttachTableSearch(inputOrId, tableOrGetter, options)'));

  const requiredSearchIds = [
    'rkAreaMatrixSearch',
    'rkDelSearch',
    'rkRoleAccessSearch',
    'rkManageSearch',
    'rkDashKontrakSearch',
    'rkAttMonitorSearch',
    'rkAttMetricSearch',
    'rkLocSearch',
    'rkRuleScheduleSearch',
    'rkCalSearch',
    'rkTorHistSearch',
    'rkErrorSearch',
    'rkLapRekapSearch',
    'rkLapKontrakSearch',
    'rkLapCutiSearch',
    'rkLapInoutSearch',
    'rkIncEmpSearch',
    'rkFormulaMatrixSearch',
    'rkFormulaSubsidiSearch',
    'rkFormulaRatesSearch',
    'rkFormulaExtrasSearch',
    'rkIncExclusionSearch',
    'rkIncAuditSearch'
  ];
  for (const id of requiredSearchIds) {
    assert.ok(html.includes(`id="${id}"`) || html.includes(`'${id}'`) || html.includes(`"${id}"`), `Missing table search input ${id}`);
  }

  // Formula dirty check must ignore search bar typing
  assert.ok(html.includes("input:not(.rk-table-search-in)"));

  // Print CSS hides search bars cleanly
  assert.ok(html.includes('body.rh-desk-on .rk-no-print, body.rh-desk-on .rk-table-search-bar'));

  // Unnecessary instructional guides removed
  assert.ok(!html.includes('id="kirimHint"'));
  assert.ok(!html.includes('Pilih foto dari perangkat atau ambil selfie.'));
  assert.ok(!html.includes('Kolom Total adalah penjumlahan seluruh komponen'));
  assert.ok(!html.includes('Mencatat error JavaScript dan Promise'));
});

test('13. Desktop employee modals guard backdrop drag-close, expose Role/all fields, and provide 10 smart dropdowns', () => {
  assert.ok(html.includes('shade.dataset.downOnBackdrop'));
  assert.ok(html.includes('id="edRole"'));
  assert.ok(html.includes("api('hrSaveEmployeeProfile'"));
  assert.ok(html.includes('delete empUI.detailExtraByNik[data.nik]'));
  assert.ok(mig07.includes('CREATE OR REPLACE FUNCTION public.rh_save_employee_profile'));

  const comboFields = ['department', 'jobLevel', 'jobPosition', 'jobCode', 'grade', 'className', 'education', 'religion', 'maritalStatus', 'bankName'];
  for (const field of comboFields) {
    const opts = w.rhEmpComboOptions(field, [{ department: 'Custom Div', bank_name: 'Bank Custom' }], 'Nilai Baru');
    assert.ok(opts.includes('Nilai Baru'), `${field} options must include current value`);
    assert.ok(html.includes(`empComboSelect(`) && html.includes(`'${field}'`), `Editor must render combo select for ${field}`);
  }
  assert.equal(w.rhEmpComboValue('BCA', 'Custom'), 'BCA');
  assert.equal(w.rhEmpComboValue('__OTHER__', 'Bank Daerah'), 'Bank Daerah');
});

test('14. Sales checkpoint defaults transport to Pilih..., enforces cancellation workflow, and skips cancelled rows in numbering', () => {
  assert.match(html, /<select id="cpTransportMode">[\s\S]*?<option value="" selected>Pilih\.\.\.<\/option>/);
  const normBlank = w.rhNormalizeCheckpointRow({ id: '1', employee_id: 'E1', checkpoint_date: '2026-12-06', checkpoint_at: '2026-12-06T02:00:00Z' });
  assert.equal(normBlank.transportMode, '');

  assert.equal(w.rhCanDirectCancelCheckpoint({ id: 'c1', employee_id: '0010', status: 'PENDING_ATASAN' }, '0010'), true);
  assert.equal(w.rhCanDirectCancelCheckpoint({ id: 'c2', employee_id: '0010', status: 'DISETUJUI' }, '0010'), false);
  assert.equal(w.rhCanRequestCancelCheckpoint({ id: 'c2', employee_id: '0010', status: 'DISETUJUI' }, '0010'), true);
  assert.equal(w.rhCanRequestCancelCheckpoint({ id: 'c3', employee_id: '0010', status: 'DISETUJUI', cancel_status: 'PENDING_ATASAN' }, '0010'), false);
  assert.equal(w.rhCheckpointStatusPresentation({ status: 'DISETUJUI', cancel_status: 'PENDING_HR' }).text, 'Batal · Menunggu Superadmin');
  assert.equal(w.rhCheckpointStatusPresentation({ status: 'DIBATALKAN' }).tone, 'info');

  const mixed = [
    { id: 'c1', employee_id: 'E1', checkpoint_date: '2026-12-06', checkpoint_at: '2026-12-06T01:00:00Z', company_firm: 'PT Batal', status: 'DIBATALKAN', cancel_status: 'DISETUJUI' },
    { id: 'c2', employee_id: 'E1', checkpoint_date: '2026-12-06', checkpoint_at: '2026-12-06T02:00:00Z', company_firm: 'PT Aktif', status: 'PENDING_ATASAN' }
  ];
  const numbered = w.rhAssignDailyCheckpointNumbers(mixed);
  const byId = Object.fromEntries(numbered.map((r) => [r.id, r]));
  assert.equal(byId.c1.sequenceNo, 0);
  assert.equal(byId.c2.sequenceNo, 1);
  assert.equal(w.rhResolveNextCheckpointStartFrom(mixed, '2026-12-06'), 'PT Aktif');

  for (const fn of [
    'rh_cancel_checkpoint_request',
    'rh_request_checkpoint_cancellation',
    'rh_process_checkpoint_approval',
    'rh_process_checkpoint_cancellation',
    'rh_get_pending_checkpoint_approvals'
  ]) {
    assert.ok(mig07.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `20261207 must define ${fn}`);
  }
});

test('15. Manajemen Data enforces 24-hour time inputs and formatting', () => {
  assert.ok(html.includes('id="rkAdjustHour"'));
  assert.ok(html.includes('id="rkAdjustMinute"'));
  assert.equal(w.rhFormatTime24('02:30 PM'), '14:30');
  assert.equal(w.rhFormatTime24('12:05 AM'), '00:05');
  assert.equal(w.rhFormatTime24('8:7:00') !== undefined, true);
  assert.match(w.rhFormatCheckpointDateTime('2026-12-06T01:05:00Z'), /\b08:05:00$/);
});

test('16. Global error filter suppresses benign browser/network noise and removes admin-contact boilerplate', () => {
  assert.equal(w.rhShouldNotifyGlobalError(new Error('ResizeObserver loop limit exceeded')), false);
  assert.equal(w.rhShouldNotifyGlobalError(new Error('AbortError')), false);
  assert.equal(w.rhShouldNotifyGlobalError(new Error('Failed to fetch')), false);
  assert.equal(w.rhShouldNotifyGlobalError('Script error.', 'https://tile.openstreetmap.org/1/2/3.png'), false);
  assert.equal(w.rhShouldNotifyGlobalError(new Error('Validasi input salah')), true);
  assert.ok(!/Hubungi administrator/i.test(html), 'UI copy must not contain "Hubungi administrator"');
  assert.ok(!html.includes('Terjadi kendala. Muat ulang halaman'), 'Spurious reload toast message must be removed');
  assert.ok(html.includes('window.rhReadClientErrorLog = rhReadClientErrorLog;'), 'rhReadClientErrorLog must be exported to window for desktop Log page');
  assert.ok(html.includes('window.rhClearClientErrorLog = rhClearClientErrorLog;'), 'rhClearClientErrorLog must be exported to window for desktop Log page');
});

test('17. PWA approver 10:00 WIB reminder & Service Worker app badge logic work accurately', () => {
  // 09:59 WIB -> 02:59 UTC (before 10:00 WIB)
  const before10 = w.rhComputeApproverNotificationState({ absensi: [{}], cuti: [{}, {}] }, new Date('2026-12-06T02:59:00Z'), '');
  assert.equal(before10.hourWib, 9);
  assert.equal(before10.totalPending, 3);
  assert.equal(before10.shouldNotify, false);

  // 10:05 WIB -> 03:05 UTC (past 10:00 WIB, not yet notified today)
  const at10 = w.rhComputeApproverNotificationState({ absensi: [{}], cuti: [{}, {}], checkpoints: [{}] }, new Date('2026-12-06T03:05:00Z'), '2026-12-05');
  assert.equal(at10.hourWib, 10);
  assert.equal(at10.totalPending, 4);
  assert.equal(at10.shouldNotify, true);

  // Already notified today in WIB -> deduplicated
  const dup = w.rhComputeApproverNotificationState({ absensi: [{}] }, new Date('2026-12-06T04:00:00Z'), at10.todayWib);
  assert.equal(dup.shouldNotify, false);

  assert.ok(sw.includes("data.type === 'SET_APP_BADGE'"));
  assert.ok(sw.includes("addEventListener('periodicsync'"));
  assert.ok(html.includes('setAppBadge'));
});

test('18. Password-protected DB vault, GS & Colab direct launch, removal of JSON backup/restore buttons, and SSRF protection', async () => {
  assert.ok(html.includes('id="rkp-dbmigration"'));
  assert.ok(html.includes('Database Saat Ini'));
  assert.ok(html.includes('Target Supabase Baru'));
  assert.ok(html.includes('id="rkMigSaveConfigBtn"'));
  assert.ok(html.includes('id="rkMigSaveConfigMainBtn"'));
  assert.ok(html.includes('id="rkMigUnlockBtn"'));
  assert.ok(html.includes('id="rkMigOpenColabBtn"'));
  assert.ok(html.includes('id="rkMigDownloadColabBtn"'));
  assert.ok(html.includes('id="rkMigDownloadGsBtn"'));
  assert.ok(!html.includes('id="rkMigDownloadJsonBtn"'), 'Unduh Backup JSON button must be removed');
  assert.ok(!html.includes('id="rkMigSyncTargetBtn"'), 'Restore Data & Storage button must be removed');
  assert.ok(!html.includes('id="rkMigAllowNonEmpty"'), 'Restore overwrite checkbox must be removed');
  assert.ok(!html.includes('data-mig-select-table'));
  assert.ok(!html.includes('rk-mig-explain'), 'Unnecessary guide list must be removed for UI clean');
  assert.ok(!html.includes('rhRunGoogleDriveBackupManifest'), 'Broken Drive OAuth toast handler must be removed');
  assert.ok(!html.includes('sourceS3Key') && !html.includes('targetS3Key'), 'Confusing Storage S3 key inputs must be removed');

  const sampleCfg = {
    sourceRef: 'qfnlnaaamgbdfpapalvc',
    sourceUrl: 'https://qfnlnaaamgbdfpapalvc.supabase.co',
    sourceServiceKey: 'test-src-service-key-secret-value',
    sourcePooler: 'postgres://postgres.src:secretpass@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres',
    pat: 'sbp_test_pat_secret_12345',
    targetRef: 'newprojref',
    targetUrl: 'https://newprojref.supabase.co',
    targetServiceKey: 'test-tgt-service-key-secret-value',
    targetPooler: 'postgres://postgres.tgt:secretpass2@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'
  };

  // 1) Vault AES-256-GCM encryption/decryption & rhNormalizeWorkRules preservation
  const vault = await w.rhEncryptMigrationVault(sampleCfg, 'RahasiaReHolz2026!', { updatedBy: 'Superadmin' });
  assert.equal(vault.alg, 'AES-256-GCM');
  assert.ok(!JSON.stringify(vault).includes(sampleCfg.sourceServiceKey));
  assert.ok(!JSON.stringify(vault).includes(sampleCfg.targetPooler));
  const decryptedVault = await w.rhDecryptMigrationVault(vault, 'RahasiaReHolz2026!');
  assert.equal(decryptedVault.sourceServiceKey, sampleCfg.sourceServiceKey);
  assert.equal(decryptedVault.targetUrl, sampleCfg.targetUrl);
  assert.equal(decryptedVault.targetPooler, sampleCfg.targetPooler);
  await assert.rejects(() => w.rhDecryptMigrationVault(vault, 'WrongPassword!'), /salah/i);

  const token = w.rhEncodeVaultToken(vault);
  assert.ok(token.startsWith('REHOLZ_VAULT_V1:'));
  assert.deepEqual(w.rhDecodeVaultToken(token), vault);

  const normalizedRules = w.rhNormalizeWorkRules({ migrationVault: vault });
  assert.deepEqual(normalizedRules.migrationVault, vault);

  // 2) Apps Script (.gs) encryption + real VM execution test with password gate
  const gsVault = await w.rhEncryptGsVault(sampleCfg, 'RahasiaReHolz2026!');
  const gsCode = w.rhBuildAppsScriptBackupCode({ encryptedGsVault: gsVault });
  assert.ok(gsCode.includes('unlockBackupConfig'));
  assert.ok(gsCode.includes('lockBackupConfig'));
  assert.ok(gsCode.includes('runMidnightDeltaBackup'));
  assert.ok(gsCode.includes('continueMidnightDeltaBackup'));
  assert.ok(gsCode.includes('MAX_EXEC_MS = 270000'));
  assert.ok(gsCode.includes('BACKUP_STATE_JSON'));
  assert.ok(gsCode.includes("inTimezone('Asia/Jakarta')"));
  assert.ok(!gsCode.includes(sampleCfg.sourceServiceKey), '.gs must never contain plaintext service role key');
  assert.ok(!gsCode.includes(sampleCfg.targetServiceKey), '.gs must never contain plaintext target key');
  assert.ok(!gsCode.includes(sampleCfg.targetUrl), '.gs must never contain plaintext target URL');

  const propsMap = new Map();
  const createdTriggers = [];
  const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
  const toBuf = (arr) => Buffer.from(arr.map((b) => b & 0xff));
  const gsSandbox = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsMap.has(k) ? propsMap.get(k) : null),
        setProperty: (k, v) => { propsMap.set(k, String(v)); },
        deleteProperty: (k) => { propsMap.delete(k); }
      })
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: (fn) => ({
        timeBased: () => ({
          everyDays: () => ({ atHour: () => ({ nearMinute: () => ({ inTimezone: () => ({ create: () => createdTriggers.push(fn) }) }) }) }),
          after: () => ({ create: () => createdTriggers.push(fn) })
        })
      })
    },
    Utilities: {
      base64Decode: (s) => toSigned(Buffer.from(s, 'base64')),
      newBlob: (input) => {
        if (typeof input === 'string') return { getBytes: () => toSigned(Buffer.from(input, 'utf8')) };
        return { getDataAsString: (enc) => toBuf(input).toString(enc && enc.toLowerCase() === 'utf-8' ? 'utf8' : 'utf8') };
      },
      computeHmacSha256Signature: (msgBytes, keyBytes) => {
        const mac = crypto.createHmac('sha256', toBuf(keyBytes)).update(toBuf(msgBytes)).digest();
        return toSigned(mac);
      }
    }
  };
  vm.runInNewContext(gsCode, gsSandbox, { filename: 'reholz_midnight_delta_backup.gs' });
  assert.throws(() => gsSandbox.runMidnightDeltaBackup(), /terkunci/i);
  assert.throws(() => gsSandbox.unlockBackupConfig('SalahPass123'), /salah/i);
  const unlockRes = gsSandbox.unlockBackupConfig('RahasiaReHolz2026!');
  assert.equal(unlockRes.ok, true);
  assert.equal(unlockRes.sourceUrl, sampleCfg.sourceUrl);
  assert.equal(unlockRes.hasSourceKey, true);
  assert.equal(unlockRes.hasTarget, true);
  gsSandbox.setupMidnightTrigger();
  assert.ok(createdTriggers.includes('runMidnightDeltaBackup'));
  gsSandbox.lockBackupConfig();
  assert.throws(() => gsSandbox.runMidnightDeltaBackup(), /terkunci/i);

  // 3) Colab notebook (.ipynb) password gating & repo notebook verification
  const nbRaw = w.rhBuildColabMigrationNotebook({ encryptedVault: vault });
  const nb = JSON.parse(nbRaw);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 6);
  assert.ok(nbRaw.includes('REHOLZ_VAULT_V1:'));
  assert.ok(nbRaw.includes('RH_CONFIG_UNLOCKED'));
  assert.ok(!nbRaw.includes(sampleCfg.sourceServiceKey), 'Colab notebook must never contain plaintext service key');
  assert.ok(!nbRaw.includes(sampleCfg.targetPooler), 'Colab notebook must never contain plaintext pooler URI');
  assert.ok(!nbRaw.includes('SRC_S3_ACCESS_KEY'), 'Colab notebook should use Service Role Key instead of separate S3 keys');
  for (const b of ['absensi-foto', 'fotoreholz', 'evidence', 'allowance-attachments']) {
    assert.ok(nbRaw.includes(b), `Colab notebook must migrate bucket ${b}`);
  }
  for (const fn of ['api', 'photo-retention-worker']) {
    assert.ok(nbRaw.includes(fn), `Colab notebook must deploy Edge Function ${fn}`);
  }

  const repoColabPath = path.join(ROOT, 'colab', 'ReHolz_Full_Supabase_Migration.ipynb');
  assert.ok(fs.existsSync(repoColabPath), 'Direct Colab notebook must exist at /colab/ReHolz_Full_Supabase_Migration.ipynb');
  const repoColabRaw = fs.readFileSync(repoColabPath, 'utf8');
  const repoColab = JSON.parse(repoColabRaw);
  assert.equal(repoColab.nbformat, 4);
  assert.ok(repoColabRaw.includes('RH_CONFIG_UNLOCKED'));
  assert.ok(repoColabRaw.includes('Masukkan Password Konfigurasi ReHolz'));

  const { validateSupabaseOrigin, isValidSessionPoolerUri, backupSupabaseJson, syncSupabaseDataAndStorage } = await import('../server.js');
  assert.equal(validateSupabaseOrigin('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateSupabaseOrigin('http://localhost:54321').ok, false);
  assert.equal(validateSupabaseOrigin('https://evil.com/supabase.co').ok, false);
  assert.equal(validateSupabaseOrigin('https://qfnlnaaamgbdfpapalvc.supabase.co').ok, true);
  assert.equal(isValidSessionPoolerUri('postgres://postgres.abc:pass@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres').isSessionPooler, true);
  assert.equal((await backupSupabaseJson({ url: 'http://127.0.0.1', serviceRoleKey: 'x' })).ok, false);
  assert.equal((await backupSupabaseJson({ url: 'https://qfnlnaaamgbdfpapalvc.supabase.co', serviceRoleKey: '' })).ok, false);
  assert.equal((await syncSupabaseDataAndStorage({ sourceUrl: 'http://127.0.0.1', targetUrl: 'https://newproj.supabase.co', sourceServiceKey: 'a', targetServiceKey: 'b' })).ok, false);
  assert.equal((await syncSupabaseDataAndStorage({ sourceUrl: 'https://qfnlnaaamgbdfpapalvc.supabase.co', targetUrl: 'https://qfnlnaaamgbdfpapalvc.supabase.co', sourceServiceKey: 'a', targetServiceKey: 'b' })).ok, false);
  assert.ok(serverJs.includes("app.post('/api/migration/probe'"));
});

test('19. Reimbursement mobile & desktop screens omit unnecessary instructional clutter', () => {
  assert.ok(!html.includes('id="rhReimbursementOverNote"'));
  assert.ok(!html.includes('fallbackHint'));
  assert.ok(!html.includes('Anda belum memiliki pengajuan yang bisa dibatalkan'));
});




