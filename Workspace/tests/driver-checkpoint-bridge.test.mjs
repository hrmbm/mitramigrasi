import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPS_SETTINGS,
  normalizeOpsSettings
} from '../assets/js/ops-settings-logic.js';
import {
  convertDriverCheckpointsToSegments,
  normalizeHrisDriverOrders,
  reconcileDriverSchedulesAndAttendance,
  buildDriverTimeChecksheetData,
  calculateDriverPayrollPeriod
} from '../assets/js/driver-logic.js';

test('Checkpoint Driver retroactive slicing maps 07:00 absen + 10:00 Indoor checkpoint to 07:00-10:00 Indoor and subsequent checkpoints cleanly', () => {
  const settings = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  assert.equal(settings.driver.checkpointAllocationMode, 'retroactive_from_prev');
  assert.equal(settings.driver.checkpointRequireApproved, true);
  assert.equal(settings.driver.checkpointTailFallback, 'last_checkpoint');

  const cps = [
    {
      id: 'cp-1',
      employee_no: 'KT 190403',
      checkpoint_date: '2026-11-02',
      checkpoint_time: '10:00',
      department: 'Indoor',
      keterangan: 'Bantu bongkar muat Indoor',
      status: 'DISETUJUI',
      seq_no: 1
    },
    {
      id: 'cp-2',
      employee_no: 'KT 190403',
      checkpoint_date: '2026-11-02',
      checkpoint_time: '14:00',
      department: 'Outdoor',
      keterangan: 'Kirim barang Outdoor',
      status: 'DISETUJUI',
      seq_no: 2
    },
    {
      id: 'cp-pending',
      employee_no: 'KT 190403',
      checkpoint_date: '2026-11-02',
      checkpoint_time: '16:00',
      department: 'Radin',
      keterangan: 'Belum disetujui HR',
      status: 'PENDING_HR',
      seq_no: 3
    }
  ];

  // Retroactive mode: 07:00..10:00 Indoor, 10:00..14:00 Outdoor, 14:00..17:00 tail Outdoor
  const retroSegs = convertDriverCheckpointsToSegments({
    checkpoints: cps,
    effStartMin: 7 * 60,
    effEndMin: 17 * 60,
    workDate: '2026-11-02',
    settings
  });
  assert.equal(retroSegs.length, 3);
  assert.equal(retroSegs[0].section, 'Indoor');
  assert.equal(retroSegs[0].startMin, 420);
  assert.equal(retroSegs[0].endMin, 600);
  assert.equal(retroSegs[1].section, 'Outdoor');
  assert.equal(retroSegs[1].startMin, 600);
  assert.equal(retroSegs[1].endMin, 840);
  assert.equal(retroSegs[2].section, 'Outdoor');
  assert.equal(retroSegs[2].startMin, 840);
  assert.equal(retroSegs[2].endMin, 1020);

  // Forward mode: 07:00..10:00 Support lead, 10:00..14:00 Indoor, 14:00..17:00 Outdoor
  const forwardSettings = normalizeOpsSettings({
    driver: { checkpointAllocationMode: 'forward_from_checkpoint', checkpointRequireApproved: false }
  });
  const fwdSegs = convertDriverCheckpointsToSegments({
    checkpoints: cps.slice(0, 2),
    effStartMin: 7 * 60,
    effEndMin: 17 * 60,
    workDate: '2026-11-02',
    settings: forwardSettings
  });
  assert.equal(fwdSegs[0].section, 'Support');
  assert.equal(fwdSegs[0].endMin, 600);
  assert.equal(fwdSegs[1].section, 'Indoor');
  assert.equal(fwdSegs[1].startMin, 600);
  assert.equal(fwdSegs[1].endMin, 840);
  assert.equal(fwdSegs[2].section, 'Outdoor');
  assert.equal(fwdSegs[2].startMin, 840);
  assert.equal(fwdSegs[2].endMin, 1020);

  // Manual-only mode ignores checkpoints
  const manualSettings = normalizeOpsSettings({ driver: { checkpointAllocationMode: 'manual_schedule_only' } });
  assert.equal(
    convertDriverCheckpointsToSegments({
      checkpoints: cps,
      effStartMin: 420,
      effEndMin: 1020,
      workDate: '2026-11-02',
      settings: manualSettings
    }).length,
    0
  );

  // End-to-end payroll & checksheet integration (no manual schedule needed when checkpoints cover the day)
  const drivers = [
    { employee_no: 'KT 190403', full_name: 'ACHMAD FAUZI', position: 'SOPIR', department: 'DRIVER' }
  ];
  const rawEvents = [
    { id: 'att-1', employee_no: 'KT 190403', work_date: '2026-11-02', check_in: '07:00:00', check_out: '17:00:00' }
  ];
  const rec = reconcileDriverSchedulesAndAttendance({
    monthKey: '2026-11',
    halfPeriod: 'P1',
    drivers,
    schedules: [],
    rawEvents,
    driverCheckpoints: cps,
    settings
  });
  assert.equal(rec.anomalies.filter(a => a.anomalyType === 'NO_SCHEDULE').length, 0);
  assert.equal(rec.rows[0].checkpoints.length, 3);
  assert.equal(rec.rows[0].cpSegments.length, 3);
  assert.equal(rec.rows[0].sourceUsed, 'driver_checkpoint');

  const payroll = calculateDriverPayrollPeriod({
    monthKey: '2026-11',
    halfPeriod: 'P1',
    drivers,
    schedules: [],
    rawEvents,
    driverCheckpoints: cps,
    settings
  });
  const indoorRow = payroll.deptTables.Indoor[0];
  const outdoorRow = payroll.deptTables.Outdoor[0];
  // 07:00..10:00 = 3h of 8h normal (0.375 -> 0.38) in Indoor; 10:00..15:00 = 5h of 8h normal (0.625 -> 0.63) + 15:00..17:00 = 2h OT in Outdoor
  assert.equal(indoorRow.presentDays, 0.38);
  assert.equal(outdoorRow.presentDays, 0.63);
  assert.equal(outdoorRow.overtimeHours, 2);
  assert.equal(Math.round(indoorRow.normalPay + outdoorRow.normalPay), 147000);

  const cs = payroll.checksheets[0];
  const nov2Idx = cs.periodWindow.dates.indexOf('2026-11-02');
  const slot08 = cs.timeRows.find(r => r.startMin === 8 * 60);
  const slot11 = cs.timeRows.find(r => r.startMin === 11 * 60);
  assert.equal(slot08.cells[nov2Idx], 'I');
  assert.equal(slot11.cells[nov2Idx], 'O');
});

test('normalizeHrisDriverOrders normalizes and sorts Order Driver queue properly', () => {
  const list = normalizeHrisDriverOrders([
    { id: '1', request_no: 'OD-01', employee_nik: 'ST 1001', requester_name: 'Budi', rencana_kebutuhan: '2026-11-10', keperluan: 'Antar tamu', estimasi_start: '08:00:00', estimasi_selesai: '11:00:00', status: 'pending_hr' },
    { id: '2', request_no: 'OD-02', employee_no: 'ST 1002', employee_name: 'Sari', rencana_kebutuhan: '2026-11-12', keperluan: 'Kirim dokumen', estimasi_start: '09:00', estimasi_selesai: '12:00', status: 'disetujui' }
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].request_no, 'OD-02');
  assert.equal(list[0].status, 'DISETUJUI');
  assert.equal(list[1].estimasi_start, '08:00');
});
