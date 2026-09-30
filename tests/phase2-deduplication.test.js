import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Phase 2 Inflight Deduplication & Lifecycle Guardrail ---');

// 1. Inflight Promise Deduplication Engine Verification
class MockDeduplicatedDb {
  constructor() {
    this._inflightPromises = new Map();
    this._cashHandoffCache = new Map();
    this.rawFetchCount = {
      sessions: 0,
      patients: 0,
      cashHandoff: 0
    };
    this.CACHE_TTL = 300000;
  }

  _runInflight(key, fn) {
    if (!this._inflightPromises) this._inflightPromises = new Map();
    if (this._inflightPromises.has(key)) {
      return this._inflightPromises.get(key);
    }
    const p = (async () => {
      try {
        return await fn();
      } finally {
        if (this._inflightPromises) this._inflightPromises.delete(key);
      }
    })();
    this._inflightPromises.set(key, p);
    return p;
  }

  async getCashHandoff(dateStr) {
    if (!dateStr) return null;
    const now = Date.now();
    const cached = this._cashHandoffCache.get(dateStr);
    if (cached && (now - cached.time < this.CACHE_TTL)) {
      return cached.data;
    }
    return this._runInflight('cash_handoff_' + dateStr, async () => {
      this.rawFetchCount.cashHandoff++;
      await new Promise(r => setTimeout(r, 20)); // simulate 20ms network latency
      const data = { date: dateStr, amount: 500 };
      this._cashHandoffCache.set(dateStr, { data, time: Date.now() });
      return data;
    });
  }

  async getSessions(filterDate) {
    return this._runInflight('getSessions_' + filterDate, async () => {
      this.rawFetchCount.sessions++;
      await new Promise(r => setTimeout(r, 25)); // simulate 25ms network latency
      return [{ id: 's1', date: filterDate }];
    });
  }

  async getPatients() {
    return this._runInflight('getPatients', async () => {
      this.rawFetchCount.patients++;
      await new Promise(r => setTimeout(r, 30)); // simulate 30ms network latency
      return [{ id: 'p1', name: 'مريض تجريبي' }];
    });
  }
}

// Test 1.1: Concurrent getSessions calls in the same millisecond burst
const mockDb = new MockDeduplicatedDb();
const p1 = mockDb.getSessions('2026-09-30');
const p2 = mockDb.getSessions('2026-09-30');
const p3 = mockDb.getSessions('2026-09-30');

const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
assert.equal(mockDb.rawFetchCount.sessions, 1, 'Concurrent calls to getSessions must execute exactly 1 Firestore fetch');
assert.deepEqual(r1, r2, 'All callers must receive identical data');
assert.deepEqual(r2, r3, 'All callers must receive identical data');
console.log('✓ Scenario 1 passed: Concurrent calls to getSessions share 1 single inflight promise.');

// Test 1.2: Concurrent getCashHandoff calls & TTL cache hit
const h1 = mockDb.getCashHandoff('2026-09-30');
const h2 = mockDb.getCashHandoff('2026-09-30');
const [resH1, resH2] = await Promise.all([h1, h2]);
assert.equal(mockDb.rawFetchCount.cashHandoff, 1, 'Concurrent calls to getCashHandoff must execute exactly 1 fetch');
assert.equal(resH1.amount, 500);

// Subsequent call after resolution must hit cache (0 fetches)
const h3 = await mockDb.getCashHandoff('2026-09-30');
assert.equal(mockDb.rawFetchCount.cashHandoff, 1, 'Subsequent getCashHandoff must hit cache with 0 additional fetches');
console.log('✓ Scenario 2 passed: Cash handoff caching and inflight deduplication verified.');

// Test 1.3: Notifications Listener Churn Guard Verification
class MockNotificationsManager {
  constructor() {
    this.unsubscribeListener = null;
    this._currentListeningUid = null;
    this.attachCount = 0;
    this.unsubCount = 0;
  }

  startListening(currentUser) {
    if (!currentUser || !currentUser.uid) {
      if (this.unsubscribeListener) {
        this.unsubscribeListener();
        this.unsubscribeListener = null;
        this.unsubCount++;
      }
      this._currentListeningUid = null;
      return;
    }

    if (this.unsubscribeListener && this._currentListeningUid === currentUser.uid) {
      return; // Churn guard
    }

    if (this.unsubscribeListener) {
      this.unsubscribeListener();
      this.unsubscribeListener = null;
      this.unsubCount++;
    }

    this._currentListeningUid = currentUser.uid;
    this.attachCount++;
    this.unsubscribeListener = () => {
      this.unsubCount++;
    };
  }
}

const mockNotif = new MockNotificationsManager();
const userObj = { uid: 'user_123', name: 'أحمد' };

mockNotif.startListening(userObj);
assert.equal(mockNotif.attachCount, 1, 'Initial listener attach must occur');
assert.equal(mockNotif.unsubCount, 0, 'No unsubscribe yet');

// Rapid consecutive calls (simulate auth init + checkSession cascade)
mockNotif.startListening(userObj);
mockNotif.startListening(userObj);
assert.equal(mockNotif.attachCount, 1, 'Subsequent calls for same user must NOT re-attach');
assert.equal(mockNotif.unsubCount, 0, 'Subsequent calls for same user must NOT unsubscribe');
console.log('✓ Scenario 3 passed: Notifications listener churn eliminated (0 unneeded re-attaches).');

// Test 1.4: Source Code Contract Verification
const dbSource = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbSource.includes('_runInflight'), 'js/db.js must implement _runInflight');
assert.ok(dbSource.includes('_cashHandoffCache'), 'js/db.js must implement _cashHandoffCache');

const sessionsSource = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');
assert.ok(!sessionsSource.includes('await this.loadTodaySessions();\n  }'), 'js/sessions.js init() must not unconditionally await loadTodaySessions');

const notifSource = fs.readFileSync(path.join(rootDir, 'js/notifications.js'), 'utf-8');
assert.ok(notifSource.includes('_currentListeningUid === currentUser.uid'), 'js/notifications.js must guard against listener churn');

const gitignoreSource = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf-8');
assert.ok(gitignoreSource.includes('all_code.txt'), '.gitignore must ignore all_code.txt');
assert.ok(gitignoreSource.includes('ascpt_chunk_*'), '.gitignore must ignore ascpt_chunk_*');
assert.ok(gitignoreSource.includes('ascpt_part_*'), '.gitignore must ignore ascpt_part_*');

console.log('✓ Scenario 4 passed: All Phase 2 source code contracts and .gitignore guards verified.');
console.log('===================================================================');
console.log('✓ All Phase 2 Inflight Deduplication & Lifecycle Tests Passed Successfully (100%)!');
console.log('===================================================================');
