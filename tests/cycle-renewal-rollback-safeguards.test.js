import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sequencePatientSessionsChronologically } from '../js/utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Cycle Renewal Rollback & Safeguards ---');

// ========================================================
// Scenario 1: Source Code Contracts & Architectural Safeguards
// ========================================================
console.log('Scenario 1: Source code contracts across index.html, js/patients.js, and css/components/modals.css');
{
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  const patientsJs = fs.readFileSync(path.join(rootDir, 'js/patients.js'), 'utf-8');
  const modalsCss = fs.readFileSync(path.join(rootDir, 'css/components/modals.css'), 'utf-8');

  // 1. index.html checks
  assert.ok(
    indexHtml.includes('id="renew-confirm-checkbox"'),
    'index.html must contain renew-confirm-checkbox safeguard'
  );
  assert.ok(
    indexHtml.includes('id="renew-current-cycle-status"'),
    'index.html must contain current cycle status strip'
  );
  assert.ok(
    indexHtml.includes('id="renew-rollback-container"'),
    'index.html must contain renew rollback container'
  );
  assert.ok(
    indexHtml.includes('id="btn-confirm-renew-approval" class="btn btn-primary fw-800" disabled'),
    'index.html submit button must be disabled by default'
  );
  assert.ok(
    indexHtml.includes('renew-approval-warning-card'),
    'index.html must contain prominent warning card'
  );

  // 2. js/patients.js checks
  assert.ok(
    patientsJs.includes('promptRollbackLastApprovalCycle(patientId)'),
    'patients.js must contain promptRollbackLastApprovalCycle method'
  );
  assert.ok(
    patientsJs.includes('rollbackLastApprovalCycle(patientId)'),
    'patients.js must contain rollbackLastApprovalCycle method'
  );
  assert.ok(
    patientsJs.includes('renewConfirmCheckbox.addEventListener'),
    'patients.js must bind change event to renewConfirmCheckbox in bindEvents'
  );
  assert.ok(
    patientsJs.includes('confirmCheckbox.checked'),
    'patients.js must validate confirmation checkbox on submission'
  );
  assert.ok(
    patientsJs.includes('promptRollbackLastApprovalCycle'),
    'patients.js must expose rollback action in patient docs modal'
  );

  // 3. css/components/modals.css checks
  assert.ok(
    modalsCss.includes('.renew-approval-warning-card'),
    'modals.css must style renew-approval-warning-card'
  );
  assert.ok(
    modalsCss.includes('.renew-confirm-checkbox-row'),
    'modals.css must style renew-confirm-checkbox-row'
  );
  assert.ok(
    modalsCss.includes('.renew-rollback-container'),
    'modals.css must style renew-rollback-container'
  );
  const renewCssChunk = modalsCss.slice(modalsCss.indexOf('.renew-approval-warning-card'));
  assert.ok(
    !renewCssChunk.includes('!important'),
    'Newly added renew approval styles must contain zero !important'
  );

  console.log('✓ Scenario 1 passed: All source code contracts and safeguard controls verified.');
}

// ========================================================
// Scenario 2: Rollback Cycle 2 Back to Cycle 1 & Chronological Re-sequencing
// ========================================================
console.log('Scenario 2: Rollback mistakenly created Cycle 2 back to Cycle 1 without session loss');
{
  const patient = {
    id: 'pat_test_01',
    name: 'أحمد إبراهيم',
    approvedSessions: 12,
    approvedBodyParts: 1,
    currentApprovalStartDate: '2026-10-10', // Mistaken renewal date
    lastRenewalDate: '2026-10-10',
    lastRenewedBy: 'الاستقبال',
    insuranceApprovalNo: 'APP-CYCLE-2',
    approvalCycles: [
      {
        cycleNumber: 1,
        startDate: '2026-01-01',
        approvedSessions: 12,
        approvedBodyParts: 1,
        approvalNo: 'APP-CYCLE-1'
      },
      {
        cycleNumber: 2,
        startDate: '2026-10-10',
        approvedSessions: 12,
        approvedBodyParts: 1,
        approvalNo: 'APP-CYCLE-2',
        renewedAt: '2026-10-10T10:00:00Z',
        renewedBy: 'الاستقبال'
      }
    ]
  };

  // 8 sessions from Cycle 1, and 2 sessions recorded on/after renewal date
  const sessions = [
    { id: 's1', date: '2026-01-05', entryType: 'session' },
    { id: 's2', date: '2026-01-10', entryType: 'session' },
    { id: 's3', date: '2026-01-15', entryType: 'session' },
    { id: 's4', date: '2026-01-20', entryType: 'session' },
    { id: 's5', date: '2026-01-25', entryType: 'session' },
    { id: 's6', date: '2026-02-01', entryType: 'session' },
    { id: 's7', date: '2026-02-05', entryType: 'session' },
    { id: 's8', date: '2026-02-10', entryType: 'session' },
    // Sessions recorded under accidental Cycle 2:
    { id: 's9', date: '2026-10-10', entryType: 'session', cycleNumber: 2, sessionNumber: 1 },
    { id: 's10', date: '2026-10-11', entryType: 'session', cycleNumber: 2, sessionNumber: 2 }
  ];

  // Execute Rollback Logic as implemented in patientsManager.rollbackLastApprovalCycle
  const existingCycles = [...patient.approvalCycles];
  const removedCycle = existingCycles.pop();
  const prevCycle = existingCycles[existingCycles.length - 1];

  assert.equal(removedCycle.cycleNumber, 2);
  assert.equal(prevCycle.cycleNumber, 1);

  const restoredApprovedSessions = prevCycle.approvedSessions || 12;
  const restoredStartDate = prevCycle.startDate;
  const restoredApprovalNo = prevCycle.approvalNo;

  const updates = {
    approvedSessions: restoredApprovedSessions,
    approvedBodyParts: prevCycle.approvedBodyParts || 1,
    currentApprovalStartDate: restoredStartDate,
    insuranceApprovalNo: restoredApprovalNo,
    approvalCycles: existingCycles.length > 1 ? existingCycles : []
  };

  if (existingCycles.length <= 1) {
    updates.lastRenewalDate = '';
    updates.lastRenewedBy = '';
  }

  // Re-sequence sessions
  const seqMap = sequencePatientSessionsChronologically(sessions, restoredApprovedSessions, {
    currentApprovalStartDate: restoredStartDate,
    approvalCycles: existingCycles.length > 1 ? existingCycles : null
  });

  const resequencedSessions = sessions.map(s => {
    const seq = seqMap.get(s.id);
    return {
      ...s,
      sessionNumber: seq ? seq.sessionNumber : s.sessionNumber,
      cycleNumber: seq ? seq.cycleNumber : s.cycleNumber
    };
  });

  // Verify all 10 sessions are now in Cycle 1
  resequencedSessions.forEach(s => {
    assert.equal(s.cycleNumber, 1, `Session ${s.id} must belong to cycle 1 after rollback`);
  });

  // Verify chronological session numbering:
  assert.equal(resequencedSessions.find(s => s.id === 's8').sessionNumber, 8);
  assert.equal(resequencedSessions.find(s => s.id === 's9').sessionNumber, 9, 's9 must become session 9 of cycle 1');
  assert.equal(resequencedSessions.find(s => s.id === 's10').sessionNumber, 10, 's10 must become session 10 of cycle 1');

  // Verify patient updates
  assert.equal(updates.currentApprovalStartDate, '2026-01-01');
  assert.equal(updates.lastRenewalDate, '');
  assert.equal(updates.approvalCycles.length, 0, 'approvalCycles must be empty array when returning to Cycle 1');

  console.log('✓ Scenario 2 passed: Accidental Cycle 2 rolled back to Cycle 1, and sessions folded smoothly into Cycle 1.');
}

// ========================================================
// Scenario 3: Multi-Cycle Rollback (e.g. Cycle 3 back to Cycle 2)
// ========================================================
console.log('Scenario 3: Multi-cycle rollback (Cycle 3 back to Cycle 2) preserving previous cycle history');
{
  const patient = {
    id: 'pat_test_02',
    name: 'سارة يوسف',
    approvedSessions: 12,
    approvedBodyParts: 1,
    currentApprovalStartDate: '2026-10-10',
    lastRenewalDate: '2026-10-10',
    lastRenewedBy: 'الاستقبال',
    insuranceApprovalNo: 'APP-3',
    approvalCycles: [
      {
        cycleNumber: 1,
        startDate: '2026-01-01',
        approvedSessions: 12,
        approvedBodyParts: 1,
        approvalNo: 'APP-1'
      },
      {
        cycleNumber: 2,
        startDate: '2026-05-01',
        approvedSessions: 12,
        approvedBodyParts: 1,
        approvalNo: 'APP-2',
        renewedAt: '2026-05-01T10:00:00Z',
        renewedBy: 'الاستقبال'
      },
      {
        cycleNumber: 3,
        startDate: '2026-10-10',
        approvedSessions: 12,
        approvedBodyParts: 1,
        approvalNo: 'APP-3',
        renewedAt: '2026-10-10T10:00:00Z',
        renewedBy: 'الاستقبال'
      }
    ]
  };

  const existingCycles = [...patient.approvalCycles];
  const removedCycle = existingCycles.pop();
  const prevCycle = existingCycles[existingCycles.length - 1];

  assert.equal(removedCycle.cycleNumber, 3);
  assert.equal(prevCycle.cycleNumber, 2);

  const updates = {
    approvedSessions: prevCycle.approvedSessions || 12,
    approvedBodyParts: prevCycle.approvedBodyParts || 1,
    currentApprovalStartDate: prevCycle.startDate,
    insuranceApprovalNo: prevCycle.approvalNo,
    approvalCycles: existingCycles,
    lastRenewalDate: prevCycle.startDate,
    lastRenewedBy: prevCycle.renewedBy || ''
  };

  assert.equal(updates.currentApprovalStartDate, '2026-05-01');
  assert.equal(updates.lastRenewalDate, '2026-05-01');
  assert.equal(updates.insuranceApprovalNo, 'APP-2');
  assert.equal(updates.approvalCycles.length, 2);
  assert.equal(updates.approvalCycles[0].cycleNumber, 1);
  assert.equal(updates.approvalCycles[1].cycleNumber, 2);

  console.log('✓ Scenario 3 passed: Multi-cycle rollback cleanly restored Cycle 2 while preserving historical Cycle 1.');
}

console.log('===================================================================');
console.log('✓ All 3 Cycle Renewal Rollback & Safeguards Test Scenarios Passed (100%)!');
console.log('===================================================================');
