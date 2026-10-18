import assert from 'assert';
import fs from 'fs';

const backupFile = fs.existsSync('js/db-backup.js') ? 'js/db-backup.js' : 'js/db.js';
const db = fs.readFileSync(backupFile, 'utf8');
const dbMain = fs.readFileSync('js/db.js', 'utf8');

console.log('--- Running ASCPT Test: Full backup/restore completeness ---');

// Verify delegation in main db.js
assert.ok(dbMain.includes('createFullBackup()'), 'db.js must implement/delegate createFullBackup');
assert.ok(dbMain.includes('restoreFromBackup(data)'), 'db.js must implement/delegate restoreFromBackup');

const backupStart = db.indexOf('  async createFullBackup() {');
assert.ok(backupStart >= 0, 'createFullBackup must exist');

const restoreStart = db.indexOf('  async restoreFromBackup(data) {', backupStart);
assert.ok(restoreStart > backupStart, 'restoreFromBackup must exist after createFullBackup');

const backupCode = db.slice(backupStart, restoreStart);
const restoreEnd = db.indexOf('  // ================= 11.', restoreStart);
assert.ok(restoreEnd > restoreStart, 'restoreFromBackup boundary must be detectable');

const restoreCode = db.slice(restoreStart, restoreEnd);

// Backup schema/version.
assert.ok(backupCode.includes('backupVersion: 2'), 'Full backup schema must be version 2');

// Insurance collections must be read directly so the backup is not capped at 100 records.
assert.ok(
  backupCode.includes("getDocs(collection(firestoreDb, 'insurance_claims'))"),
  'Full backup must export all insurance claims'
);
assert.ok(
  backupCode.includes("getDocs(collection(firestoreDb, 'insurance_settlements'))"),
  'Full backup must export all insurance settlements'
);
assert.ok(
  !backupCode.includes('this.getInsuranceClaims()'),
  'Full backup must not use the UI-scoped capped insurance claims getter'
);
assert.ok(
  !backupCode.includes('this.getInsuranceSettlements('),
  'Full backup must not use the UI-scoped capped insurance settlements getter'
);

// Backup payload and counts.
for (const key of ['insuranceClaims', 'insuranceSettlements']) {
  assert.ok(backupCode.includes(key + ':'), `Backup payload/counts must include ${key}`);
}
assert.ok(
  backupCode.includes('insuranceSettlements: insuranceSettlements.length'),
  'Backup counts must include insurance settlements'
);

// Restore must restore both insurance collections.
assert.ok(
  restoreCode.includes("await restoreCollection('insurance_claims', data.insuranceClaims);"),
  'Restore must write insurance claims'
);
assert.ok(
  restoreCode.includes("await restoreCollection('insurance_settlements', data.insuranceSettlements);"),
  'Restore must write insurance settlements'
);

console.log('✓ Full backup/restore completeness contract passed.');
