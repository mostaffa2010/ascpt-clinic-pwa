import assert from 'node:assert/strict';
import fs from 'node:fs';

const db = fs.readFileSync('js/db.js', 'utf8');
const finance = fs.readFileSync('js/finance.js', 'utf8');
const claims = fs.readFileSync('js/claims.js', 'utf8');

assert.ok(db.includes('insuranceSettlementsVersion: increment(1)'), 'Insurance settlement writes must bump the sync version');
assert.ok(db.includes('lastChangedInsuranceSettlementId'), 'Sync pulse must identify the changed settlement');
assert.ok(db.includes('_handleInsuranceSettlementsSyncPulse'), 'DB must handle insurance settlement sync pulses');
assert.ok(db.includes('subscribeToInsuranceSettlementsSync(callback)'), 'DB must expose an insurance settlement sync subscription');
assert.ok(db.includes('ascpt_insurance_settlements_cached_version'), 'Insurance settlement sync version must be persisted locally');
assert.ok(db.includes('ascpt_insurance_settlements_date_'), 'Daily insurance settlement cache must use IndexedDB');
assert.ok(db.includes('ascpt_insurance_settlements_month_'), 'Monthly insurance settlement cache must use IndexedDB');
assert.ok(db.includes('this._patchInsuranceSettlementCaches'), 'Remote changes must patch local settlement caches');
assert.ok(db.includes('insuranceClaimsVersion: increment(1)'), 'Insurance claim writes must bump the sync version');
assert.ok(db.includes('subscribeToInsuranceClaimsSync(callback)'), 'DB must expose an insurance claim sync subscription');
assert.ok(db.includes('_handleInsuranceClaimsSyncPulse'), 'DB must handle insurance claim sync pulses');
assert.equal((db.match(/async deleteInsuranceSettlement\(/g) || []).length, 1, 'Insurance settlement delete method must have a single implementation');
assert.ok(db.includes("lastChangedInsuranceSettlementAction: 'deleted'"), 'Settlement deletes must publish a deleted action');
assert.ok(finance.includes('initInsuranceSettlementsSyncSubscription'), 'Finance must subscribe to settlement changes');
assert.ok(finance.includes('handleInsuranceSettlementsSyncChange'), 'Finance must react to settlement changes');
assert.ok(claims.includes('initInsuranceClaimsSyncSubscription'), 'Claims manager must subscribe to claim changes');
assert.ok(claims.includes('handleInsuranceClaimsSyncChange'), 'Claims manager must react to claim changes');
assert.ok(finance.includes('this.loadDailyReport().catch(() => {});'), 'Daily report must refresh after relevant settlement changes');
assert.ok(finance.includes('this.loadMonthlyReport().catch(() => {});'), 'Monthly report must refresh after relevant settlement changes');
assert.ok(finance.includes("claimsManager.loadClaims().catch(() => {});"), 'Finance claims mode must refresh after relevant settlement changes');
assert.ok(!finance.includes('this.deleteSettlement('), 'Mobile settlement delete must use the real settlement delete handler');


console.log('insurance-settlements-realtime-sync.test.js: all checks passed');
