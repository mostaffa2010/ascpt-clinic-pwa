import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const read = (name) => fs.readFileSync(path.join(rootDir, name), 'utf-8');

const db = read('js/db.js');
const rules = read('firestore.rules');
const adminApi = read('api/admin/users.js');
const audit = read('js/audit.js');
const appointments = read('js/appointments.js');
const finance = read('js/finance.js');

console.log('--- Complete Realtime Sync Guardrails ---');

// Users
assert.ok(db.includes('usersVersion:') || db.includes('usersVersion'), 'db.js must support usersVersion');
assert.ok(db.includes('async _handleUsersSyncPulse(data)'), 'db.js must handle users sync pulses');
assert.ok(db.includes('subscribeToUsers(callback)'), 'db.js must expose a users realtime subscription');
assert.ok(db.includes('ascpt_users_cached_version'), 'Users cache must persist its sync version');
assert.ok(adminApi.includes('usersVersion: FieldValue.increment(1)'), 'Admin users API must bump usersVersion');
assert.ok(adminApi.includes('lastChangedUserUid'), 'Admin users API must publish the changed user UID');
assert.ok(audit.includes('db.subscribeToUsers'), 'Admin UI must subscribe to realtime user changes');

// Shift overrides
assert.ok(db.includes('shiftOverridesVersion: increment(1)'), 'db.js must bump shiftOverridesVersion');
assert.ok(db.includes('async _handleShiftOverridesSyncPulse(data)'), 'db.js must handle shift override sync pulses');
assert.ok(db.includes('subscribeToShiftOverrides(callback)'), 'db.js must expose shift override realtime subscription');
assert.ok(db.includes('ascpt_cached_shift_overrides'), 'Shift overrides must use IndexedDB persistence');
assert.ok(db.includes('ascpt_shift_overrides_date_'), 'Shift overrides date cache must persist in IndexedDB');
assert.ok(appointments.includes('db.subscribeToShiftOverrides'), 'Appointments UI must react to realtime shift coverage changes');

// Cash handoffs
assert.ok(db.includes('cashHandoffsVersion: increment(1)'), 'db.js must bump cashHandoffsVersion');
assert.ok(db.includes('async _handleCashHandoffsSyncPulse(data)'), 'db.js must handle cash handoff sync pulses');
assert.ok(db.includes('subscribeToCashHandoffs(callback)'), 'db.js must expose cash handoff realtime subscription');
assert.ok(db.includes('ascpt_cash_handoff_'), 'Cash handoffs must persist in IndexedDB');
assert.ok(db.includes('ascpt_cash_handoffs_cached_version'), 'Cash handoffs must persist their sync version');
assert.ok(finance.includes('db.subscribeToCashHandoffs'), 'Finance UI must react to realtime cash handoff changes');

// Firestore syncVersion rules
for (const field of [
  'usersVersion',
  'lastChangedUserUid',
  'lastChangedUserAction',
  'shiftOverridesVersion',
  'lastChangedShiftOverrideId',
  'lastChangedShiftOverrideAction',
  'lastChangedShiftOverrideDate',
  'cashHandoffsVersion',
  'lastChangedCashHandoffDate',
  'lastChangedCashHandoffAction'
]) {
  assert.ok(rules.includes(`'${field}'`), `firestore.rules must allow sync field: ${field}`);
}

assert.ok(
  rules.includes("request.resource.data.usersVersion == resource.data.usersVersion + 1"),
  'usersVersion must increase by exactly one'
);
assert.ok(
  rules.includes("request.resource.data.shiftOverridesVersion == resource.data.shiftOverridesVersion + 1"),
  'shiftOverridesVersion must increase by exactly one'
);
assert.ok(
  rules.includes("request.resource.data.cashHandoffsVersion == resource.data.cashHandoffsVersion + 1"),
  'cashHandoffsVersion must increase by exactly one'
);

console.log('✓ Users, Shift Overrides, and Cash Handoffs are wired into IndexedDB + syncVersion + centralized realtime sync.');
