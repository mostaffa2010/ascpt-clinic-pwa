/* global globalThis */
// =========================================================================
// ASCPT Clinic PWA — Runtime Firestore Instrumentation Guardrail Tests
// Verification of Zero-Overhead Disabled Mode, Event Capture, Document Counts,
// Listener Lifecycle (Attach, Initial Snapshot, Update, Unsubscribe),
// Role Resolution, and Export Serialization.
// =========================================================================

import assert from 'node:assert/strict';
import {
  isAuditEnabled,
  setAuditEnabled,
  clearLogs,
  getSummary,
  exportJSON,
  exportJSONL,
  exportCSV,
  copyAuditJSON,
  wrapGetDoc,
  wrapGetDocs,
  wrapOnSnapshot,
  createInstrumentedFirestore,
} from '../js/firestore-audit.js';

console.log('--- Running ASCPT Unit Tests: Firestore Runtime Instrumentation Guardrail ---');

// Mock Firestore references and queries
const mockDocRef = { path: 'patients/p_101', id: 'p_101' };
const mockColRef = { path: 'patients', id: 'patients' };
const mockQuery = {
  _query: {
    path: {
      canonicalString: () => 'sessions',
      segments: ['sessions']
    }
  }
};

// -------------------------------------------------------------------------
// Scenario 1: Instrumentation Disabled (Zero Functional Impact / Zero Events)
// -------------------------------------------------------------------------
setAuditEnabled(false);
assert.equal(isAuditEnabled(), false, 'Audit mode must be reported as disabled');
clearLogs();

let rawGetDocCalled = false;
const mockRawGetDoc = async (ref) => {
  rawGetDocCalled = true;
  return { exists: () => true, ref, data: () => ({ name: 'Test Patient' }) };
};

let rawOnSnapshotCalled = false;
let rawUnsubCalled = false;
const mockRawOnSnapshot = (_target, _onNext) => {
  rawOnSnapshotCalled = true;
  return () => { rawUnsubCalled = true; };
};

const disabledSuite = createInstrumentedFirestore({
  getDoc: mockRawGetDoc,
  onSnapshot: mockRawOnSnapshot
}, 'testModule');

const disabledDocSnap = await disabledSuite.getDoc(mockDocRef);
assert.equal(rawGetDocCalled, true, 'Original getDoc must be called when disabled');
assert.equal(disabledDocSnap.exists(), true, 'Result from original getDoc must be preserved');

const disabledUnsub = disabledSuite.onSnapshot(mockQuery, () => {});
assert.equal(rawOnSnapshotCalled, true, 'Original onSnapshot must be called when disabled');
disabledUnsub();
assert.equal(rawUnsubCalled, true, 'Original unsubscribe must be called when disabled');

const disabledSummary = getSummary();
assert.equal(disabledSummary.totalEvents, 0, 'Zero audit events must be recorded when audit is disabled');
console.log('✓ Scenario 1 passed: Instrumentation disabled maintains zero functional impact and records zero events.');

// -------------------------------------------------------------------------
// Scenario 2: Instrumentation Enabled (Event Capture Verification)
// -------------------------------------------------------------------------
setAuditEnabled(true);
assert.equal(isAuditEnabled(), true, 'Audit mode must be reported as enabled');
clearLogs();

globalThis.auth = {
  getCurrentUser: () => ({ uid: 'user_admin', role: 'admin' })
};
globalThis.app = {
  currentView: 'patients'
};

const docResult = await disabledSuite.getDoc(mockDocRef);
assert.ok(docResult, 'Result returned from instrumented getDoc');
const logsAfterGetDoc = JSON.parse(exportJSON());
assert.equal(logsAfterGetDoc.length, 1, 'Exactly 1 event recorded for getDoc');
const firstEvent = logsAfterGetDoc[0];
assert.equal(firstEvent.operation, 'READ', 'Event operation must be READ');
assert.equal(firstEvent.sdkMethod, 'getDoc', 'Event sdkMethod must be getDoc');
assert.equal(firstEvent.firestorePath, 'patients/p_101', 'Firestore path must match docRef');
assert.ok(firstEvent.caller.includes('testModule'), 'Caller must reflect module');
assert.equal(firstEvent.currentScreen, 'patients', 'Current screen must match app.currentView');
assert.equal(firstEvent.role, 'admin', 'Role must match auth.getCurrentUser().role');
console.log('✓ Scenario 2 passed: Instrumentation enabled captures full event schema.');

// -------------------------------------------------------------------------
// Scenario 3: getDoc — Distinguish Existing (1) vs Non-Existing (0)
// -------------------------------------------------------------------------
clearLogs();

const mockRawGetDocNonExisting = async (ref) => ({
  exists: () => false,
  ref,
  data: () => null
});
const getDocExistingSuite = wrapGetDoc(mockRawGetDoc, 'db.js');
const getDocMissingSuite = wrapGetDoc(mockRawGetDocNonExisting, 'db.js');

await getDocExistingSuite(mockDocRef);
await getDocMissingSuite({ path: 'sessions/missing_session' });

const getDocLogs = JSON.parse(exportJSON());
assert.equal(getDocLogs.length, 2, 'Two getDoc events recorded');
assert.equal(getDocLogs[0].documentCount, 1, 'Existing document must record documentCount = 1');
assert.equal(getDocLogs[0].firestorePath, 'patients/p_101');
assert.equal(getDocLogs[1].documentCount, 0, 'Missing document must record documentCount = 0');
assert.equal(getDocLogs[1].firestorePath, 'sessions/missing_session');
console.log('✓ Scenario 3 passed: getDoc accurately distinguishes existing (1) vs non-existing (0) documents.');

// -------------------------------------------------------------------------
// Scenario 4: getDocs — Document Counts and Queries
// -------------------------------------------------------------------------
clearLogs();

const mockRawGetDocs = async (q) => ({
  size: 5,
  docs: [{}, {}, {}, {}, {}],
  query: q
});
const mockRawGetDocsEmpty = async (q) => ({
  size: 0,
  docs: [],
  query: q
});

const wrappedGetDocs = wrapGetDocs(mockRawGetDocs, 'db.js');
const wrappedGetDocsEmpty = wrapGetDocs(mockRawGetDocsEmpty, 'db.js');

await wrappedGetDocs(mockQuery);
await wrappedGetDocsEmpty(mockColRef);

const getDocsLogs = JSON.parse(exportJSON());
assert.equal(getDocsLogs.length, 2, 'Two getDocs events recorded');
assert.equal(getDocsLogs[0].operation, 'READ');
assert.equal(getDocsLogs[0].sdkMethod, 'getDocs');
assert.equal(getDocsLogs[0].firestorePath, 'sessions', 'Query path extracted correctly');
assert.equal(getDocsLogs[0].documentCount, 5, 'Returned 5 documents accurately recorded');
assert.equal(getDocsLogs[1].firestorePath, 'patients', 'Collection path extracted correctly');
assert.equal(getDocsLogs[1].documentCount, 0, 'Empty getDocs accurately records documentCount = 0');
console.log('✓ Scenario 4 passed: getDocs records accurate query paths and returned document counts.');

// -------------------------------------------------------------------------
// Scenario 5: Listener Attach Lifecycle Event
// -------------------------------------------------------------------------
clearLogs();

let listenerCallback = null;
let rawUnsubscribeExecuted = false;
const mockRawListener = (target, onNext) => {
  listenerCallback = onNext;
  return () => { rawUnsubscribeExecuted = true; };
};

const wrappedOnSnapshot = wrapOnSnapshot(mockRawListener, 'db.js');
const unsub = wrappedOnSnapshot(mockQuery, (_snap) => {});

const attachLogs = JSON.parse(exportJSON());
assert.equal(attachLogs.length, 1, 'Attach event recorded upon onSnapshot invocation');
const attachEvent = attachLogs[0];
assert.equal(attachEvent.operation, 'LISTENER_ATTACH');
assert.equal(attachEvent.listenerEventType, 'ATTACH');
assert.equal(attachEvent.sdkMethod, 'onSnapshot');
assert.equal(attachEvent.firestorePath, 'sessions');
assert.equal(attachEvent.documentCount, null, 'Attach event has no document count');
assert.ok(attachEvent.listenerId, 'Listener ID must be assigned');
const activeListenerId = attachEvent.listenerId;
console.log('✓ Scenario 5 passed: Listener attach assigns unique listenerId and records LISTENER_ATTACH.');

// -------------------------------------------------------------------------
// Scenario 6: Initial Listener Snapshot
// -------------------------------------------------------------------------
// Simulate first snapshot from Firestore SDK
listenerCallback({
  size: 3,
  docs: [{ id: '1' }, { id: '2' }, { id: '3' }],
  query: mockQuery
});

const initialSnapLogs = JSON.parse(exportJSON());
assert.equal(initialSnapLogs.length, 2, 'Attach + Initial Snapshot events recorded');
const initEvent = initialSnapLogs[1];
assert.equal(initEvent.operation, 'LISTENER_INITIAL_SNAPSHOT');
assert.equal(initEvent.listenerEventType, 'INITIAL_SNAPSHOT');
assert.equal(initEvent.listenerId, activeListenerId, 'Initial snapshot must share listenerId with attach');
assert.equal(initEvent.documentCount, 3, 'Initial snapshot document count recorded');
console.log('✓ Scenario 6 passed: First snapshot correctly classified as LISTENER_INITIAL_SNAPSHOT.');

// -------------------------------------------------------------------------
// Scenario 7: Subsequent Listener Update
// -------------------------------------------------------------------------
// Simulate second snapshot (update) from Firestore SDK
listenerCallback({
  size: 4,
  docs: [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }],
  query: mockQuery
});

const updateLogs = JSON.parse(exportJSON());
assert.equal(updateLogs.length, 3, 'Attach + Initial Snapshot + Update recorded');
const updateEvent = updateLogs[2];
assert.equal(updateEvent.operation, 'LISTENER_UPDATE');
assert.equal(updateEvent.listenerEventType, 'UPDATE');
assert.equal(updateEvent.listenerId, activeListenerId, 'Update must share listenerId');
assert.equal(updateEvent.documentCount, 4, 'Updated document count recorded');
console.log('✓ Scenario 7 passed: Subsequent snapshot correctly classified as LISTENER_UPDATE.');

// -------------------------------------------------------------------------
// Scenario 8: Listener Unsubscribe
// -------------------------------------------------------------------------
unsub();
assert.equal(rawUnsubscribeExecuted, true, 'Underlying unsubscribe function must be executed');

const unsubLogs = JSON.parse(exportJSON());
assert.equal(unsubLogs.length, 4, 'Attach + Initial + Update + Unsubscribe recorded');
const unsubEvent = unsubLogs[3];
assert.equal(unsubEvent.operation, 'LISTENER_UNSUBSCRIBE');
assert.equal(unsubEvent.listenerEventType, 'UNSUBSCRIBE');
assert.equal(unsubEvent.listenerId, activeListenerId, 'Unsubscribe must share listenerId');
assert.equal(unsubEvent.documentCount, null, 'Unsubscribe has no document count');
console.log('✓ Scenario 8 passed: Unsubscribe observed without altering lifecycle semantics.');

// -------------------------------------------------------------------------
// Scenario 9: Role Capture (Admin, Reception, Doctor, Unauthenticated)
// -------------------------------------------------------------------------
clearLogs();

// Role 1: Receptionist
globalThis.auth.getCurrentUser = () => ({ uid: 'u_rec', role: 'receptionist' });
await wrappedGetDocs(mockColRef);

// Role 2: Doctor
globalThis.auth.getCurrentUser = () => ({ uid: 'u_doc', role: 'doctor' });
await wrappedGetDocs(mockColRef);

// Role 3: Admin
globalThis.auth.getCurrentUser = () => ({ uid: 'u_adm', role: 'admin' });
await wrappedGetDocs(mockColRef);

// Role 4: Unauthenticated / Null
globalThis.auth.getCurrentUser = () => null;
if (globalThis.localStorage) globalThis.localStorage.removeItem('ascpt_cached_user');
await wrappedGetDocs(mockColRef);

const roleLogs = JSON.parse(exportJSON());
assert.equal(roleLogs.length, 4);
assert.equal(roleLogs[0].role, 'receptionist', 'Role 1 captured as receptionist');
assert.equal(roleLogs[1].role, 'doctor', 'Role 2 captured as doctor');
assert.equal(roleLogs[2].role, 'admin', 'Role 3 captured as admin');
assert.equal(roleLogs[3].role, null, 'Unauthenticated captured as null');
console.log('✓ Scenario 9 passed: Authority role resolution accurately captures admin, receptionist, doctor, and null.');

// -------------------------------------------------------------------------
// Scenario 10: Event Export, CSV Formatting & Summary Statistics
// -------------------------------------------------------------------------
const summary = getSummary();
assert.equal(summary.totalEvents, 4, 'Summary totalEvents matches');
assert.equal(summary.readCount, 4, 'Summary readCount matches');
assert.equal(summary.totalDocumentsObserved, 20, 'Summary totalDocumentsObserved matches (4 * 5 = 20)');
assert.equal(summary.byRole['receptionist'], 1);
assert.equal(summary.byRole['doctor'], 1);
assert.equal(summary.byRole['admin'], 1);
assert.equal(summary.byRole['unauthenticated'], 1);

const csv = exportCSV();
assert.ok(csv.startsWith('timestamp,eventId,sessionId,role,operation,sdkMethod,firestorePath,documentCount,caller,currentScreen,listenerId,listenerEventType'), 'CSV header integrity');
const csvLines = csv.trim().split('\n');
assert.equal(csvLines.length, 5, 'CSV has header + 4 rows');

const jsonl = exportJSONL();
const jsonlLines = jsonl.trim().split('\n');
assert.equal(jsonlLines.length, 4, 'JSONL has 4 rows');
assert.equal(JSON.parse(jsonlLines[0]).role, 'receptionist');

console.log('✓ Scenario 10 passed: Export mechanisms (JSON, JSONL, CSV, Summary) serialized reliably.');

console.log('===================================================================');
console.log('✓ All 10 Firestore Runtime Instrumentation Test Scenarios Passed (100%)!');
console.log('===================================================================');

// -------------------------------------------------------------------------
// Scenario 11: Mobile Audit Activation & UI Access Controls
// -------------------------------------------------------------------------
// 1. Activation via query parameter (?audit=1)
globalThis.location = { search: '?audit=1', hash: '' };
globalThis.localStorage = {
  _store: {},
  getItem(k) { return this._store[k] || null; },
  setItem(k, v) { this._store[k] = String(v); },
  removeItem(k) { delete this._store[k]; }
};
delete globalThis.FIRESTORE_RUNTIME_AUDIT;
setAuditEnabled(null); // Clear override to evaluate location
assert.equal(isAuditEnabled(), true, 'isAuditEnabled must evaluate to true when URL query ?audit=1 is present');
assert.equal(globalThis.localStorage.getItem('FIRESTORE_RUNTIME_AUDIT'), 'true', 'Must persist audit flag to localStorage on mobile load');

// 2. Clipboard copy mechanism for phone users
Object.defineProperty(globalThis, 'navigator', {
  value: {
    clipboard: {
      writeText: async (text) => {
        assert.ok(text.includes('timestamp'), 'Clipboard text must include audit logs');
        return true;
      }
    }
  },
  configurable: true,
  writable: true
});
const copySuccess = await copyAuditJSON();
assert.equal(copySuccess, true, 'copyAuditJSON must succeed when clipboard API is available');

// 3. Disable audit mode resets state
setAuditEnabled(false);
assert.equal(isAuditEnabled(), false, 'Audit mode must report false when disabled');
assert.equal(globalThis.localStorage.getItem('FIRESTORE_RUNTIME_AUDIT'), null, 'Audit flag must be removed from localStorage');

console.log('✓ Scenario 11 passed: Mobile access activation (?audit=1), clipboard copy, and disable cycle verified.');
