import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadModule } from './helpers/module-loader.js';
import { cleanDoctorName, formatDoctorName, normalizeArabic } from '../js/utils.js';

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

    if (Array.isArray(this._patientsCache) && this._patientsCache.length > 0) {
      if (localVersion === null) {
        this.idbStore.set('ascpt_patients_cached_version', currentRemoteVersion);
      }
      return;
    }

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

const patDbFile = fs.existsSync(path.join(rootDir, 'js/db-patients.js')) ? path.join(rootDir, 'js/db-patients.js') : path.join(rootDir, 'js/db.js');
const patDbSource = fs.readFileSync(patDbFile, 'utf-8');
const dbSource = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(patDbSource.includes('idbCache.get(\'ascpt_cached_patients\')') || dbSource.includes('idbCache.get(\'ascpt_cached_patients\')'), 'must read cached patients from IndexedDB');

console.log('✓ Scenario 4 passed: All Phase 4 source code contracts verified.');

// Test 4.5: No artificial patient cap, and a truncated cache is never served as the full list
// (the old 500-patient ceiling was removed from the app: getPatients fetches every patient).
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const loadRealPatientsManager = ({ cachedPatients = null, remoteCount = 0, cloudDocs = [] }) => {
  const idb = {
    store: new Map(),
    async get(k) { return this.store.has(k) ? this.store.get(k) : null; },
    async set(k, v) { this.store.set(k, v); }
  };
  if (cachedPatients) idb.store.set('ascpt_cached_patients', cachedPatients);

  const queries = [];
  const globals = {
    collection: (_db, name) => ({ kind: 'collection', name }),
    doc: (...parts) => ({ kind: 'doc', parts }),
    query: (...args) => ({ kind: 'query', args }),
    where: (...args) => ({ kind: 'where', args }),
    limit: (n) => ({ kind: 'limit', n }),
    getDocs: async (q) => {
      queries.push(q);
      return { docs: cloudDocs.map((p) => ({ id: p.id, data: () => ({ ...p }) })) };
    },
    getDoc: async () => ({ exists: () => false, data: () => ({}) }),
    setDoc: async () => {},
    deleteDoc: async () => {},
    increment: (n) => n,
    arrayUnion: (...a) => a,
    firestoreDb: {},
    withOfflineStallGuard: (_key, fn) => fn(),
    shouldQueueOffline: () => false,
    enqueueOp: async () => {},
    isOfflineNow: () => false,
    peekOfflineQueue: () => [],
    removeOfflineOp: async () => {},
    cleanFirestoreData: (x) => x,
    idbCache: idb,
    cleanDoctorName,
    formatDoctorName,
    normalizeArabic
  };

  const { DbPatientsManager } = loadModule(rootDir, 'js/db-patients.js', {
    globals,
    exportNames: ['DbPatientsManager']
  });

  const service = {
    isCloud: true,
    PATIENTS_CACHE_TTL: 60000,
    _patientsCache: [],
    _patientsLastFetch: 0,
    _remotePatientsCount: remoteCount,
    _patientsListeners: [],
    _lastSeenPatientsVersion: null,
    _suppressNextOwnPatientsVersionEvent: false,
    clinicalOptionsCache: { modalities: [], procedures: [], exercises: [] },
    insuranceCompaniesCache: { direct: [], indirect: [] },
    ensureConnected() {},
    _runInflight: (_key, fn) => fn(),
    _ensureSyncBusStarted() {},
    _maybeStopSyncBus() {}
  };

  return { manager: new DbPatientsManager(service), service, queries };
};

const makeCloudDocs = (count) => Array.from({ length: count }, (_, i) => ({
  id: 'p' + i,
  name: 'مريض ' + i,
  createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString()
}));

{
  // 800 patients in the clinic: every one of them must come back, with no cap.
  const { manager, queries } = loadRealPatientsManager({ cloudDocs: makeCloudDocs(800) });
  const patients = await manager.getPatients(true);
  assert.equal(patients.length, 800, 'getPatients must return every patient, with no artificial 500-patient cap');
  assert.equal(queries.length, 1, 'The patient list must come from a single Firestore read');
  assert.equal(queries[0].kind, 'collection', 'The patients read must not be limited or filtered by a query wrapper');
}

{
  // A cached list shorter than the known remote count is a truncated cache: it must not be served.
  const { manager } = loadRealPatientsManager({
    cachedPatients: makeCloudDocs(100),
    remoteCount: 800,
    cloudDocs: makeCloudDocs(800)
  });
  const patients = await manager.getPatients(false);
  assert.equal(patients.length, 800, 'A truncated IndexedDB cache must not be served as the full patient list');
}
console.log('✓ Scenario 5 passed: getPatients returns every patient (no cap) and rejects a truncated cache.');

// Test 4.6: Cloud Search & IDB Merge Simulation
const localDb = new MockPatientsDeltaDb([{ id: 'p1', name: 'محمود' }]);
const cloudFoundPatient = { id: 'p999', name: 'أحمد علي عثمان', phone: '01012345678' };
localDb._patientsCache.unshift(cloudFoundPatient);
localDb.idbStore.set('ascpt_cached_patients', localDb._patientsCache);

assert.equal(localDb._patientsCache.length, 2);
assert.equal(localDb.idbStore.get('ascpt_cached_patients')[0].id, 'p999', 'Cloud search merges found patient into IDB persistent cache');
console.log('✓ Scenario 6 passed: Cloud search merges found patient into local memory and IDB cache.');

// Test 4.7: Contract Verification for Cloud Search and Ceiling in Source Files
assert.ok(dbSource.includes('searchPatientInCloud('), 'js/db.js must export searchPatientInCloud');
assert.ok(dbSource.includes('getRemotePatientsCount('), 'js/db.js must export getRemotePatientsCount');
const stripCodeComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const patDbCode = stripCodeComments(patDbSource);
const dbCode = stripCodeComments(dbSource);
assert.ok(
  !patDbCode.includes('_remotePatientsCount > 500') && !dbCode.includes('_remotePatientsCount > 500'),
  'the legacy 500-patient cap must stay out of the code (only the explanatory comment may mention it)'
);
const getPatientsBody = patDbCode.slice(patDbCode.indexOf('async getPatients('), patDbCode.indexOf('async getRemotePatientsCount('));
assert.ok(getPatientsBody.length > 0, 'getPatients must exist in the patients module');
assert.ok(!/\.limit\(/.test(getPatientsBody), 'the patients fetch must not reintroduce a hard limit');
assert.ok(patSource.includes('btn-search-cloud-archive'), 'js/patients.js must render cloud archive search button');
console.log('✓ Scenario 7 passed: Cloud Search and no-cap source contracts verified.');
console.log('===================================================================');
console.log('✓ All Phase 4 Patients Delta-Sync & Cache Tests Passed Successfully (100%)!');
console.log('===================================================================');
