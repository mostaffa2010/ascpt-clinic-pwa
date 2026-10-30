import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Centralized Sync Bus & Single Pulse Architecture ---');

/**
 * Mock Firestore database service simulating Centralized Sync Bus Engine
 */
class MockCentralizedSyncBusDb {
  constructor() {
    this.isCloud = true;
    this.firestoreSnapshotsCount = 0;
    this.firestoreActiveListeners = 0;

    // Bus internals
    this._syncBusUnsubscribe = null;
    this._syncBusSubscribers = new Set();
    this._patientsListeners = new Set();
    this._appointmentsListeners = new Set();
    this._expensesListeners = new Set();
    this._sessionsListeners = new Set();

    this._patientsPulseInitialized = false;
    this._sessionsPulseInitialized = false;
    this._expensesPulseInitialized = false;
    this._appointmentsPulseInitialized = false;

    this._sessionsUnsubscribe = null;
    this._expensesUnsubscribe = null;

    // Domain caches
    this._patientsCache = [{ id: 'p1', name: 'أحمد' }];
    this._sessionsCache = [{ id: 's1', sessionName: 'جلسة أولى' }];
    this._expensesCache = [{ id: 'e1', amount: 150 }];
    this._appointmentsCache = [{ id: 'a1', timeSlot: '14:00' }];

    // Tracking events received
    this.eventsReceived = {
      patients: [],
      sessions: [],
      expenses: [],
      appointments: [],
      generic: []
    };

    this.fullCollectionFetches = {
      patients: 0,
      appointments: 0
    };
  }

  _ensureSyncBusStarted() {
    if (!this.isCloud) return;
    if (this._syncBusUnsubscribe) return;

    this.firestoreSnapshotsCount++;
    this.firestoreActiveListeners++;

    // Simulated Firestore onSnapshot listener
    const unsubscribeFn = () => {
      this.firestoreActiveListeners--;
    };

    this._syncBusUnsubscribe = unsubscribeFn;
    this._sessionsUnsubscribe = unsubscribeFn;
    this._expensesUnsubscribe = unsubscribeFn;
  }

  _maybeStopSyncBus() {
    const hasPatients = this._patientsListeners && this._patientsListeners.size > 0;
    const hasAppointments = this._appointmentsListeners && this._appointmentsListeners.size > 0;
    const hasExpenses = this._expensesListeners && this._expensesListeners.size > 0;
    const hasSessions = this._sessionsListeners && this._sessionsListeners.size > 0;
    const hasGeneric = this._syncBusSubscribers && this._syncBusSubscribers.size > 0;

    if (!hasPatients && !hasAppointments && !hasExpenses && !hasSessions && !hasGeneric) {
      if (typeof this._syncBusUnsubscribe === 'function') {
        try { this._syncBusUnsubscribe(); } catch (_) {}
      }
      this._syncBusUnsubscribe = null;
      this._expensesUnsubscribe = null;
      this._sessionsUnsubscribe = null;
      this._patientsPulseInitialized = false;
      this._sessionsPulseInitialized = false;
      this._expensesPulseInitialized = false;
      this._appointmentsPulseInitialized = false;
    }
  }

  // Domain Subscription methods
  subscribeToPatients(callback) {
    if (!this._patientsListeners) this._patientsListeners = new Set();
    if (typeof callback === 'function') this._patientsListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._patientsListeners.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  subscribeToSessionsSync(callback) {
    if (!this._sessionsListeners) this._sessionsListeners = new Set();
    if (typeof callback === 'function') this._sessionsListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._sessionsListeners.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  subscribeToExpensesSync(callback) {
    if (!this._expensesListeners) this._expensesListeners = new Set();
    if (typeof callback === 'function') this._expensesListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._expensesListeners.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  subscribeToAppointments(callback) {
    if (!this._appointmentsListeners) this._appointmentsListeners = new Set();
    if (typeof callback === 'function') this._appointmentsListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._appointmentsListeners.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  subscribeToSyncBus(callback) {
    if (!this._syncBusSubscribers) this._syncBusSubscribers = new Set();
    if (typeof callback === 'function') this._syncBusSubscribers.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._syncBusSubscribers.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  // Simulated pulse delivery from Firestore meta/syncVersion snapshot
  async dispatchSimulatedPulse(pulseData) {
    if (!this._syncBusUnsubscribe) return; // Bus not running

    // 1. Patients pulse
    await this._handlePatientsSyncPulse(pulseData);
    // 2. Sessions pulse
    await this._handleSessionsSyncPulse(pulseData);
    // 3. Expenses pulse
    await this._handleExpensesSyncPulse(pulseData);
    // 4. Appointments pulse
    await this._handleAppointmentsSyncPulse(pulseData);
    // 5. Generic subscribers
    if (this._syncBusSubscribers && this._syncBusSubscribers.size > 0) {
      this._syncBusSubscribers.forEach(cb => {
        try { cb(pulseData); } catch (_) {}
      });
    }
  }

  async _handlePatientsSyncPulse(data) {
    if (data.patientsVersion) {
      if ((!this._patientsCache || this._patientsCache.length === 0) && this._patientsListeners && this._patientsListeners.size > 0) {
        this.fullCollectionFetches.patients++;
      } else if (this._patientsListeners && this._patientsListeners.size > 0) {
        this._patientsListeners.forEach(cb => cb(this._patientsCache));
      }
    }
  }

  async _handleSessionsSyncPulse(data) {
    if (data.sessionsVersion) {
      const payload = {
        action: data.lastChangedSessionAction || 'updated',
        sessionId: data.lastChangedSessionId,
        version: data.sessionsVersion
      };
      if (this._sessionsListeners) {
        this._sessionsListeners.forEach(cb => cb(payload));
      }
    }
  }

  async _handleExpensesSyncPulse(data) {
    if (data.expensesVersion) {
      const payload = {
        action: data.lastChangedExpenseAction || 'updated',
        id: data.lastChangedExpenseId,
        version: data.expensesVersion
      };
      if (this._expensesListeners) {
        this._expensesListeners.forEach(cb => cb(payload));
      }
    }
  }

  async _handleAppointmentsSyncPulse(data) {
    if (data.appointmentsVersion) {
      if ((!this._appointmentsCache || this._appointmentsCache.length === 0) && this._appointmentsListeners && this._appointmentsListeners.size > 0) {
        this.fullCollectionFetches.appointments++;
      } else if (this._appointmentsListeners && this._appointmentsListeners.size > 0) {
        this._appointmentsListeners.forEach(cb => cb(this._appointmentsCache));
      }
    }
  }
}

// -------------------------------------------------------------------
// Scenario 1: Zero Redundancy Single Listener
// -------------------------------------------------------------------
const db = new MockCentralizedSyncBusDb();

const unsubPatients = db.subscribeToPatients((list) => { db.eventsReceived.patients.push(list); });
const unsubSessions = db.subscribeToSessionsSync((change) => { db.eventsReceived.sessions.push(change); });
const unsubExpenses = db.subscribeToExpensesSync((change) => { db.eventsReceived.expenses.push(change); });
const unsubAppts = db.subscribeToAppointments((list) => { db.eventsReceived.appointments.push(list); });
const unsubGeneric = db.subscribeToSyncBus((pulse) => { db.eventsReceived.generic.push(pulse); });

assert.equal(db.firestoreSnapshotsCount, 1, 'Only 1 onSnapshot listener must be registered across all 5 domain subscribers');
assert.equal(db.firestoreActiveListeners, 1, 'Exactly 1 active Firestore listener active');
assert.ok(db._syncBusUnsubscribe !== null, 'Sync bus unsubscribe function is active');
console.log('✓ Scenario 1 passed: Exactly 1 onSnapshot registered despite 5 simultaneous domain subscriptions.');

// -------------------------------------------------------------------
// Scenario 2: Multi-Domain Demultiplexing on Single Pulse
// -------------------------------------------------------------------
await db.dispatchSimulatedPulse({
  sessionsVersion: 101,
  lastChangedSessionId: 's99',
  lastChangedSessionAction: 'created',
  expensesVersion: 55,
  lastChangedExpenseId: 'e88',
  lastChangedExpenseAction: 'deleted',
  patientsVersion: 12,
  appointmentsVersion: 30
});

assert.equal(db.eventsReceived.sessions.length, 1, 'Sessions listener received event');
assert.equal(db.eventsReceived.sessions[0].sessionId, 's99');
assert.equal(db.eventsReceived.expenses.length, 1, 'Expenses listener received event');
assert.equal(db.eventsReceived.expenses[0].id, 'e88');
assert.equal(db.eventsReceived.patients.length, 1, 'Patients listener received event');
assert.equal(db.eventsReceived.appointments.length, 1, 'Appointments listener received event');
assert.equal(db.eventsReceived.generic.length, 1, 'Generic bus subscriber received event');
console.log('✓ Scenario 2 passed: Multi-domain pulse demultiplexes concurrently without duplicate listeners.');

// -------------------------------------------------------------------
// Scenario 3: Late Subscribing Domains
// -------------------------------------------------------------------
let lateSubCalls = 0;
const unsubLateSessions = db.subscribeToSessionsSync(() => { lateSubCalls++; });

assert.equal(db.firestoreSnapshotsCount, 1, 'Adding a new subscriber must NOT register an extra Firestore onSnapshot');
assert.equal(db.firestoreActiveListeners, 1, 'Active listener count remains 1');

await db.dispatchSimulatedPulse({ sessionsVersion: 102, lastChangedSessionId: 's100' });
assert.equal(lateSubCalls, 1, 'Late subscriber receives subsequent pulse events immediately');
console.log('✓ Scenario 3 passed: Late subscriber seamlessly attaches to existing bus with 0 extra onSnapshot.');

// -------------------------------------------------------------------
// Scenario 4: Graceful Shutdown & Auto-Disconnect
// -------------------------------------------------------------------
unsubPatients();
assert.equal(db.firestoreActiveListeners, 1, 'Bus remains active while other domains are subscribed');

unsubExpenses();
unsubAppts();
unsubGeneric();
unsubSessions();
assert.equal(db.firestoreActiveListeners, 1, 'Bus remains active because late session subscriber is still active');

unsubLateSessions(); // Last subscriber leaves!
assert.equal(db.firestoreActiveListeners, 0, 'Firestore listener terminated cleanly when last subscriber leaves');
assert.equal(db._syncBusUnsubscribe, null, 'Sync bus unsubscribe reference cleared');
assert.equal(db._sessionsUnsubscribe, null, 'Sessions alias cleared');
assert.equal(db._expensesUnsubscribe, null, 'Expenses alias cleared');
console.log('✓ Scenario 4 passed: Auto-disconnect terminates Firestore onSnapshot cleanly when all listeners unregister.');

// -------------------------------------------------------------------
// Scenario 5: Re-attachment after Full Shutdown
// -------------------------------------------------------------------
const unsubNew = db.subscribeToPatients(() => {});
assert.equal(db.firestoreSnapshotsCount, 2, 'New subscription restarts bus as needed');
assert.equal(db.firestoreActiveListeners, 1, '1 active listener on re-attachment');
unsubNew();
assert.equal(db.firestoreActiveListeners, 0, 'Clean shutdown again');
console.log('✓ Scenario 5 passed: Bus can re-attach cleanly and auto-disconnect again.');

// -------------------------------------------------------------------
// Scenario 6: Guard against Unnecessary Full Collection Reads
// -------------------------------------------------------------------
const dbGuard = new MockCentralizedSyncBusDb();
dbGuard._patientsCache = null; // No in-memory cache
dbGuard._appointmentsCache = null;

// Only sessions subscribed
const unsubOnlySessions = dbGuard.subscribeToSessionsSync(() => {});

// Pulse arrives with patient and appointment version changes
await dbGuard.dispatchSimulatedPulse({
  patientsVersion: 99,
  appointmentsVersion: 77,
  sessionsVersion: 400
});

assert.equal(dbGuard.fullCollectionFetches.patients, 0, 'Background pulse must NOT trigger full patients collection fetch when no listeners active');
assert.equal(dbGuard.fullCollectionFetches.appointments, 0, 'Background pulse must NOT trigger full appointments collection fetch when no listeners active');
unsubOnlySessions();
console.log('✓ Scenario 6 passed: Background sync pulse protects Firestore reads when domain listeners are inactive.');

// -------------------------------------------------------------------
// Scenario 7: Full Source Code Contract Verification in js/db.js
// -------------------------------------------------------------------
const dbCode = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');

assert.ok(dbCode.includes('_ensureSyncBusStarted()'), 'db.js must implement _ensureSyncBusStarted()');
assert.ok(dbCode.includes('_maybeStopSyncBus()'), 'db.js must implement _maybeStopSyncBus()');
assert.ok(dbCode.includes('subscribeToSyncBus(callback)'), 'db.js must implement subscribeToSyncBus');
assert.ok(dbCode.includes('_handlePatientsSyncPulse(data)'), 'db.js must implement _handlePatientsSyncPulse');
assert.ok(dbCode.includes('_handleSessionsSyncPulse(data)'), 'db.js must implement _handleSessionsSyncPulse');
assert.ok(dbCode.includes('_handleExpensesSyncPulse(data)'), 'db.js must implement _handleExpensesSyncPulse');
assert.ok(dbCode.includes('_handleAppointmentsSyncPulse(data)'), 'db.js must implement _handleAppointmentsSyncPulse');

// Check that subscribeToPatients, subscribeToSessionsSync, subscribeToExpensesSync, subscribeToAppointments all use _ensureSyncBusStarted
assert.ok(dbCode.includes('this._ensureSyncBusStarted()'), 'db.js methods must call _ensureSyncBusStarted');
assert.ok(dbCode.includes('this._maybeStopSyncBus()'), 'db.js methods must call _maybeStopSyncBus');

// Verify that in js/db.js onSnapshot is ONLY called for syncVersion once
const onSnapshotMatches = dbCode.match(/onSnapshot\s*\(/g) || [];
assert.equal(onSnapshotMatches.length, 1, 'js/db.js must contain exactly 1 onSnapshot call (Centralized Sync Bus)');

console.log('✓ Scenario 7 passed: All Centralized Sync Bus source code contracts and single onSnapshot verified.');


// -------------------------------------------------------------------
// Scenario 8: Hero Welcome Card Sync Now Button & All-Domain syncAllDataNow()
// -------------------------------------------------------------------
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const cardsCss = fs.readFileSync(path.join(rootDir, 'css/components/cards.css'), 'utf-8');
const appCode = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');

assert.ok(indexHtml.includes('id="btn-hero-sync-admin"'), 'index.html must include #btn-hero-sync-admin in admin/reception hero card');
assert.ok(indexHtml.includes('id="btn-hero-sync-doctor"'), 'index.html must include #btn-hero-sync-doctor in doctor hero card');
assert.ok(indexHtml.includes('data-action="hero-sync-now"'), 'Hero sync buttons must have data-action="hero-sync-now"');
assert.ok(cardsCss.includes('.hero-sync-btn {'), 'cards.css must define .hero-sync-btn');
assert.ok(cardsCss.includes('[data-theme="dark"] .hero-sync-btn {'), 'cards.css must define dark mode styles for .hero-sync-btn');
assert.ok(dbCode.includes('async syncAllDataNow()'), 'db.js must implement syncAllDataNow()');
assert.ok(dbCode.includes('this.replayOfflineSessionQueue()'), 'syncAllDataNow must flush offline queue first');
assert.ok(dbCode.includes('this.getPatients(true)'), 'syncAllDataNow must refresh patients');
assert.ok(dbCode.includes('this.getSessions(todayStr, true)'), 'syncAllDataNow must refresh today sessions');
assert.ok(dbCode.includes('this.getExpenses(todayStr, true)'), 'syncAllDataNow must refresh today expenses');
assert.ok(dbCode.includes('this.getInsuranceSettlements(todayStr, monthStr, true)'), 'syncAllDataNow must refresh insurance settlements');
assert.ok(appCode.includes('async syncAllNow()'), 'app.js must implement syncAllNow()');
assert.ok(appCode.includes('db.syncAllDataNow()'), 'app.syncAllNow() must invoke db.syncAllDataNow()');

console.log('✓ Scenario 8 passed: Hero Welcome Card Sync button & comprehensive all-domain syncAllDataNow() verified.');

console.log('===================================================================');
console.log('✓ All 8 Centralized Sync Bus Architecture Test Scenarios Passed (100%)!');
console.log('===================================================================');
