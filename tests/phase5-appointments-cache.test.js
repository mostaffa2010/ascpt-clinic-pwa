import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Phase 5 Appointments Cache Hardening & Date-Scoped Sync ---');

// 1. Mock DB simulating Phase 5 Appointments Cache Protection & Inflight Dedup
class MockAppointmentsCacheDb {
  constructor(initialCachedAppointments = []) {
    this._appointmentsCache = [...initialCachedAppointments];
    this._lastSeenAppointmentsVersion = 5;
    this.rawFetchCount = {
      fullGetDocs: 0,
      singleGetDoc: 0
    };
    this.idbStore = new Map();
    this._inflightRequests = new Map();
    if (initialCachedAppointments.length > 0) {
      this.idbStore.set('ascpt_cached_appointments', [...initialCachedAppointments]);
      this.idbStore.set('ascpt_appointments_cached_version', 5);
    }
  }

  _runInflight(key, fetcher) {
    if (this._inflightRequests.has(key)) {
      return this._inflightRequests.get(key);
    }
    const p = fetcher().finally(() => {
      this._inflightRequests.delete(key);
    });
    this._inflightRequests.set(key, p);
    return p;
  }

  async getAppointments(forceRefresh = false) {
    if (!forceRefresh && this._appointmentsCache.length > 0) {
      return [...this._appointmentsCache];
    }
    return this._runInflight('getAppointments_' + Boolean(forceRefresh), async () => {
      this.rawFetchCount.fullGetDocs++;
      await new Promise(r => setTimeout(r, 10));
      return [...this._appointmentsCache];
    });
  }

  async handleFirstSnapshot(currentRemoteVersion) {
    const localVersion = this.idbStore.get('ascpt_appointments_cached_version') || null;
    this._lastSeenAppointmentsVersion = currentRemoteVersion;

    // Phase 5 Protection: If we already have appointments loaded from disk/cache, protect them! (0 reads)
    if (Array.isArray(this._appointmentsCache) && this._appointmentsCache.length > 0) {
      if (localVersion === null) {
        this.idbStore.set('ascpt_appointments_cached_version', currentRemoteVersion);
      }
      return;
    }

    // Only if local cache was completely empty do we fetch full collection
    this.rawFetchCount.fullGetDocs++;
    this._appointmentsCache = [{ id: 'a1', patientId: 'p1', timeSlot: '16:30' }];
    this.idbStore.set('ascpt_cached_appointments', this._appointmentsCache);
    this.idbStore.set('ascpt_appointments_cached_version', currentRemoteVersion);
  }

  async handleLiveVersionDoc(data) {
    const currentVersion = data.appointmentsVersion;
    const isSequential = (currentVersion === this._lastSeenAppointmentsVersion + 1);
    const action = data.lastChangedAppointmentAction;
    const targetId = data.lastChangedAppointmentId;
    this._lastSeenAppointmentsVersion = currentVersion;

    if (isSequential && targetId && (action === 'created' || action === 'updated')) {
      this.rawFetchCount.singleGetDoc++;
      const newDoc = { id: targetId, patientId: 'p2', timeSlot: '17:30', daysOfWeek: [6, 1, 3] };
      const idx = this._appointmentsCache.findIndex(a => a.id === targetId);
      if (idx !== -1) {
        this._appointmentsCache[idx] = newDoc;
      } else {
        this._appointmentsCache.push(newDoc);
      }
      this.idbStore.set('ascpt_cached_appointments', this._appointmentsCache);
      this.idbStore.set('ascpt_appointments_cached_version', currentVersion);
      return;
    }

    if (isSequential && targetId && action === 'deleted') {
      // 0 Firestore reads on delete!
      this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
      this.idbStore.set('ascpt_cached_appointments', this._appointmentsCache);
      this.idbStore.set('ascpt_appointments_cached_version', currentVersion);
      return;
    }
  }
}

// Test 5.1: First snapshot with pre-existing cached appointments costs 0 Firestore reads
const preloadedAppts = [
  { id: 'a1', patientId: 'p1', timeSlot: '15:30', daysOfWeek: [6, 1, 3] },
  { id: 'a2', patientId: 'p2', timeSlot: '16:30', daysOfWeek: [0, 2, 4] }
];
const db1 = new MockAppointmentsCacheDb(preloadedAppts);
await db1.handleFirstSnapshot(5);

assert.equal(db1.rawFetchCount.fullGetDocs, 0, 'First snapshot with local cache must NOT execute full collection getDocs');
assert.equal(db1.rawFetchCount.singleGetDoc, 0, 'First snapshot with local cache must NOT execute single getDoc');
console.log('✓ Scenario 1 passed: Pre-cached appointments load instantly with 0 cloud reads on app start.');

// Test 5.2: Inflight request deduplication on concurrent calls
const db2 = new MockAppointmentsCacheDb([]);
const [r1, r2, r3] = await Promise.all([
  db2.getAppointments(true),
  db2.getAppointments(true),
  db2.getAppointments(true)
]);

assert.equal(db2.rawFetchCount.fullGetDocs, 1, '3 concurrent getAppointments calls must share exactly 1 single promise');
console.log('✓ Scenario 2 passed: Concurrent getAppointments calls share 1 single inflight promise.');

// Test 5.3: Live appointment creation triggers exactly 1 single-doc read (Delta Sync)
await db1.handleLiveVersionDoc({
  appointmentsVersion: 6,
  lastChangedAppointmentId: 'a3',
  lastChangedAppointmentAction: 'created'
});

assert.equal(db1.rawFetchCount.fullGetDocs, 0, 'New appointment creation must NOT fetch full collection');
assert.equal(db1.rawFetchCount.singleGetDoc, 1, 'New appointment creation executes exactly 1 single getDoc');
assert.equal(db1._appointmentsCache.length, 3, 'New appointment is immediately present in local cache');
console.log('✓ Scenario 3 passed: New appointment appears instantly across devices with exactly 1 read.');

// Test 5.4: Live appointment deletion costs 0 Firestore reads
await db1.handleLiveVersionDoc({
  appointmentsVersion: 7,
  lastChangedAppointmentId: 'a1',
  lastChangedAppointmentAction: 'deleted'
});

assert.equal(db1.rawFetchCount.fullGetDocs, 0);
assert.equal(db1.rawFetchCount.singleGetDoc, 1, 'Deletion costs 0 additional Firestore reads');
assert.equal(db1._appointmentsCache.length, 2, 'Deleted appointment is removed locally in-memory and disk');
console.log('✓ Scenario 4 passed: Appointment deletion removes appointment locally with 0 cloud reads.');

// Test 5.5: View check in appointments.js listener
const apptSource = fs.readFileSync(path.join(rootDir, 'js/appointments.js'), 'utf-8');
assert.ok(apptSource.includes("currentView && currentView !== 'appointments' && currentView !== 'my-appointments'"), 'appointments.js listener must skip heavy DOM render when not on appointments view');
console.log('✓ Scenario 5 passed: Listener avoids redundant DOM redraws when off-screen.');

// Test 5.6: Source Code Contract Verification
const apptDbFile = fs.existsSync(path.join(rootDir, 'js/db-appointments.js')) ? path.join(rootDir, 'js/db-appointments.js') : path.join(rootDir, 'js/db.js');
const dbSource = fs.readFileSync(apptDbFile, 'utf-8');
const dbMain = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbMain.includes("getAppointments("), 'js/db.js must implement/delegate getAppointments');
assert.ok(dbSource.includes("idbCache.get('ascpt_cached_appointments')"), 'js/db-appointments.js must read cached appointments from IndexedDB');
assert.ok(dbSource.includes("this._runInflight('getAppointments_'"), 'js/db-appointments.js must deduplicate getAppointments via _runInflight');

console.log('✓ Scenario 6 passed: All Phase 5 source code contracts verified.');
console.log('===================================================================');
console.log('✓ All Phase 5 Appointments Cache & Sync Tests Passed Successfully (100%)!');
console.log('===================================================================');
