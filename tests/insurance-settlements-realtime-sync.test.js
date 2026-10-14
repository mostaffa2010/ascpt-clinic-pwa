import assert from 'node:assert/strict';
import fs from 'node:fs';

const db = fs.readFileSync('js/db.js', 'utf8');
const finance = fs.readFileSync('js/finance.js', 'utf8');

assert.ok(db.includes('insuranceSettlementsVersion: increment(1)'), 'Insurance settlement writes must bump the sync version');
assert.ok(db.includes('lastChangedInsuranceSettlementId'), 'Sync pulse must identify the changed settlement');
assert.ok(db.includes('_handleInsuranceSettlementsSyncPulse'), 'DB must handle insurance settlement sync pulses');
assert.ok(db.includes('subscribeToInsuranceSettlementsSync(callback)'), 'DB must expose an insurance settlement sync subscription');
assert.ok(db.includes('ascpt_insurance_settlements_cached_version'), 'Insurance settlement sync version must be persisted locally');
assert.ok(db.includes('ascpt_insurance_settlements_date_'), 'Daily insurance settlement cache must use IndexedDB');
assert.ok(db.includes('ascpt_insurance_settlements_month_'), 'Monthly insurance settlement cache must use IndexedDB');
assert.ok(db.includes('this._patchInsuranceSettlementCaches'), 'Remote changes must patch local settlement caches');
assert.ok(finance.includes('initInsuranceSettlementsSyncSubscription'), 'Finance must subscribe to settlement changes');
assert.ok(finance.includes('handleInsuranceSettlementsSyncChange'), 'Finance must react to settlement changes');
assert.ok(finance.includes('this.loadDailyReport().catch(() => {});'), 'Daily report must refresh after relevant settlement changes');
assert.ok(finance.includes('this.loadMonthlyReport().catch(() => {});'), 'Monthly report must refresh after relevant settlement changes');

console.log('insurance-settlements-realtime-sync.test.js: all checks passed');
