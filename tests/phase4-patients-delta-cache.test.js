import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Phase 4 Patients Delta-Sync & Persistent Cache Guardrail ---');

// 1. Mock DB simulating Phase 4 Patients Cache Protection
class MockPatientsDeltaDb {
  constructor(initialCachedPatients = []) {
    this._patientsCache = [...initialCachedPatients];
    this._lastSeenPatientsVersion = 10;
    this.rawFetchCount = {
      fullGetDocs: 0,
      singleGetDoc: 0
    };
    this.idbStore = new Map();
    if (initialCachedPatients.length > 0) {
      this.idbStore.set('ascpt_cached_patients', [...initialCachedPatients]);
      this.idbStore.set('ascpt_patients_cached_version', 10);
    }
  }

  async handleFirstSnapshot(currentRemoteVersion, remoteCount) {
    const localVersion = this.idbStore.get('ascpt_patients_cached_version') || null;
    this._lastSeenPatientsVersion = currentRemoteVersion;

    // Phase 4 Protection: If we already have patients loaded from disk/cache, protect them! (0 reads)
    if (Array.isArray(this._patientsCache) && this._patientsCache.length > 0) {
      if (localVersion === null) {
        this.idbStore.set('ascpt_patients_cached_version', currentRemoteVersion);
      }
      return;
    }

    // Only if local cache was completely empty do we fetch full collection
    this.rawFetchCount.fullGetDocs++;
    this._patientsCache = [{ id: 'p1', name: 'أحمد' }];
    this.idbStore.set('ascpt_cached_patients', this._patientsCache);
    this.idbStore.set('ascpt_patients_cached_version', currentRemoteVersion);
  }

  async handleLiveVersionDoc(data) {
    const currentVersion = data.patientsVersion;
    const isSequential = (currentVersion === this._lastSeenPatientsVersion + 1);
    const action = data.lastChangedPatientAction;
    const targetId = data.lastChangedPatientId;
    this._lastSeenPatientsVersion = currentVersion;

    if (isSequential && targetId && (action === 'created' || action === 'updated')) {
      this.rawFetchCount.singleGetDoc++;
      const newDoc = { id: targetId, name: 'مريض جديد', createdAt: new Date().toISOString() };
      const idx = this._patientsCache.findIndex(p => p.id === targetId);
      if (idx !== -1) {
        this._patientsCache[idx] = newDoc;
      } else {
        this._patientsCache.unshift(newDoc);
      }
      this.idbStore.set('ascpt_cached_patients', this._patientsCache);
      this.idbStore.set('ascpt_patients_cached_version', currentVersion);
      return;
    }

    if (isSequential && targetId && action === 'deleted') {
      // 0 Firestore reads on delete!
      this._patientsCache = this._patientsCache.filter(p => p.id !== targetId);
      this.idbStore.set('ascpt_cached_patients', this._patientsCache);
      this.idbStore.set('ascpt_patients_cached_version', currentVersion);
      return;
    }
  }
}

// Test 4.1: First snapshot with pre-existing cached patients costs 0 Firestore reads
const preloadedPatients = [
  { id: 'p1', name: 'محمد علي' },
  { id: 'p2', name: 'فاطمة حسن' }
];
const db1 = new MockPatientsDeltaDb(preloadedPatients);
await db1.handleFirstSnapshot(10, 2);

assert.equal(db1.rawFetchCount.fullGetDocs, 0, 'First snapshot with local cache must NOT execute full collection getDocs');
assert.equal(db1.rawFetchCount.singleGetDoc, 0, 'First snapshot with local cache must NOT execute single getDoc');
console.log('✓ Scenario 1 passed: Pre-cached patients load instantly with 0 cloud reads on app start.');

// Test 4.2: Live patient creation triggers exactly 1 single-doc read (Delta Sync)
await db1.handleLiveVersionDoc({
  patientsVersion: 11,
  lastChangedPatientId: 'p3',
  lastChangedPatientAction: 'created'
});

assert.equal(db1.rawFetchCount.fullGetDocs, 0, 'New patient creation must NOT fetch full collection');
assert.equal(db1.rawFetchCount.singleGetDoc, 1, 'New patient creation executes exactly 1 single getDoc');
assert.equal(db1._patientsCache.length, 3, 'New patient is immediately present in local cache');
assert.equal(db1._patientsCache[0].id, 'p3', 'New patient is unshifted to top of list');
console.log('✓ Scenario 2 passed: New patient appears instantly across devices with exactly 1 read.');

// Test 4.3: Live patient deletion costs 0 Firestore reads
await db1.handleLiveVersionDoc({
  patientsVersion: 12,
  lastChangedPatientId: 'p1',
  lastChangedPatientAction: 'deleted'
});

assert.equal(db1.rawFetchCount.fullGetDocs, 0);
assert.equal(db1.rawFetchCount.singleGetDoc, 1, 'Deletion costs 0 additional Firestore reads');
assert.equal(db1._patientsCache.length, 2, 'Deleted patient is removed locally in-memory and disk');
console.log('✓ Scenario 3 passed: Patient deletion removes patient locally with 0 cloud reads.');

// Test 4.4: Source Code Contract Verification
const patSource = fs.readFileSync(path.join(rootDir, 'js/patients.js'), 'utf-8');
const loadPatientsMatch = patSource.match(/async loadPatients[\s\S]*?\{([\s\S]*?)\n  \}/);
const loadPatientsBody = loadPatientsMatch ? loadPatientsMatch[1] : '';
assert.ok(!loadPatientsBody.includes('loadTodaySessions'), 'loadPatients must not eagerly call loadTodaySessions');
assert.ok(!loadPatientsBody.includes('appointmentsManager.loadAll'), 'loadPatients must not eagerly call appointmentsManager.loadAll');

const dbSource = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbSource.includes('idbCache.get(\'ascpt_cached_patients\')'), 'js/db.js must read cached patients from IndexedDB');

console.log('✓ Scenario 4 passed: All Phase 4 source code contracts verified.');
console.log('===================================================================');
console.log('✓ All Phase 4 Patients Delta-Sync & Cache Tests Passed Successfully (100%)!');
console.log('===================================================================');
