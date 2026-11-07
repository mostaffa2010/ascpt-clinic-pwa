import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const sessDbFile = fs.existsSync(path.join(__dirname, '..', 'js', 'db-sessions.js')) ? path.join(__dirname, '..', 'js', 'db-sessions.js') : path.join(__dirname, '..', 'js', 'db.js');
const dbCode = fs.readFileSync(sessDbFile, 'utf-8');
const dbMain = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf-8');
const docDashSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'doctor-dashboard.js'), 'utf-8');

console.log('--- Running ASCPT Test: IndexedDB cache invalidation & Doctor KPI Sync API contract ---');

assert.ok(dbMain.includes('async remove(key)') || dbCode.includes('async remove(key)'), 'AsyncIdbCache must expose remove(key)');
assert.ok(dbMain.includes('async removeByPrefix(prefix)'), 'AsyncIdbCache must expose removeByPrefix(prefix)');
assert.equal(
  ((dbMain + dbCode).match(/idbCache\.delete\s*\(/g) || []).length,
  0,
  'db.js must not call unsupported idbCache.delete()'
);
assert.ok(
  dbCode.includes('idbCache.remove("ascpt_doc_sessions_doc_"'),
  'Doctor-session cache invalidation must use idbCache.remove()'
);
assert.ok(
  dbCode.includes('idbCache.removeByPrefix("ascpt_doc_sessions_")'),
  'Doctor-session cache invalidation must purge prefix on broad reset'
);
assert.ok(
  dbCode.includes("idbCache.remove('ascpt_sessions_date_'"),
  'Session date cache invalidation must use idbCache.remove()'
);
assert.ok(
  dbCode.includes("idbCache.remove('ascpt_sessions_month_'"),
  'Session month cache invalidation must use idbCache.remove()'
);

// Doctor Dashboard Real-Time Sync Subscriptions
assert.ok(
  docDashSrc.includes('initPatientsSyncSubscription()'),
  'DoctorDashboardManager must implement initPatientsSyncSubscription for Cards 3 and 4'
);
assert.ok(
  docDashSrc.includes('initProgramsSyncSubscription()'),
  'DoctorDashboardManager must implement initProgramsSyncSubscription for Card 5'
);
assert.ok(
  docDashSrc.includes("programStats.get('examination')"),
  'DoctorDashboardManager must account for examination fees in monthly earnings for examining doctors'
);

console.log('✓ IndexedDB cache invalidation & Doctor KPI Sync API contract passed.');

// Regression Guardrails: Doctor Missing Full-Day Sessions Fixes
assert.ok(
  dbCode.includes("const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);"),
  "_handleSessionsSyncPulse must check isSequential to detect multi-session version gaps"
);
assert.ok(
  dbCode.includes("if (!forceRefresh && monthStr && this._sessionsByDateCache && this._sessionsByDateCache.has(monthStr))"),
  "getSessionsForDoctor must honor !forceRefresh before reading parent month memory cache"
);
assert.ok(
  dbCode.includes("typeof localVersion === 'number' && currentVersion > localVersion && (currentVersion - localVersion) <= 10"),
  "_handleSessionsSyncPulse must use delta sync instead of full retroactive_refresh when startup version jump is <= 10"
);
assert.ok(
  dbCode.includes("if (opResult && (opResult._queuedOffline"),
  "replayOfflineSessionQueue must never remove an operation from the offline queue if the inner save returned _queuedOffline: true"
);
assert.ok(
  docDashSrc.includes("this._pendingRender = true;"),
  "DoctorDashboardManager.render must queue concurrent render requests instead of dropping them silently"
);
console.log("✓ Doctor Missing Full-Day Sessions regression guardrails passed.");
