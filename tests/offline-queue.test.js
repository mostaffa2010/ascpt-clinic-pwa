// =========================================================================
// ASCPT — Offline Session Queue (safety net) unit tests
// js/offline-queue.js must: keep FIFO order, survive reload via storage,
// tolerate corrupt storage, dedupe by sessionId, and never throw.
// =========================================================================

import assert from 'node:assert/strict';
import {
  isOfflineNow,
  enqueueOfflineSession,
  enqueueOp,
  peekOfflineQueue,
  getOfflineQueueCount,
  removeOfflineOp,
  clearOfflineQueue,
  noteOfflineReplayFailure,
  withOfflineStallGuard,
  isStallError,
  isNetworkError,
  shouldQueueOffline,
  buildReplayInput,
  OFFLINE_STALL_MESSAGE
} from '../js/offline-queue.js';

console.log('--- Running ASCPT Unit Tests: Offline Session Queue ---');

function makeStore(seed) {
  let data = seed === undefined ? null : seed;
  return {
    getItem: () => data,
    setItem: (_k, v) => { data = String(v); },
    _peek: () => data
  };
}

// 1. FIFO order + count
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOfflineSession(store, 's1', { id: null, patientId: 'p1' }, 'Amal');
  enqueueOfflineSession(store, 's2', { id: null, patientId: 'p2' }, 'Amal');
  assert.equal(getOfflineQueueCount(store), 2, 'Queue must hold 2 ops');
  const ops = peekOfflineQueue(store);
  assert.equal(ops[0].sessionId, 's1', 'First op must be s1 (FIFO)');
  assert.equal(ops[1].sessionId, 's2', 'Second op must be s2 (FIFO)');
  assert.equal(ops[0].kind, 'session-save', 'Op kind must be session-save');
  assert.ok(ops[0].qId && ops[0].enqueuedAt, 'Op must carry qId + timestamp');
  console.log('✓ Scenario 1 passed: FIFO order and count verified.');
}

// 2. Dedupe by sessionId (replay-safe, no double send)
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOfflineSession(store, 's1', { id: null }, 'Amal');
  enqueueOfflineSession(store, 's1', { id: null }, 'Amal');
  assert.equal(getOfflineQueueCount(store), 1, 'Same sessionId must not enqueue twice');
  console.log('✓ Scenario 2 passed: sessionId dedupe verified.');
}

// 3. Persistence round-trip through storage
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOfflineSession(store, 's9', { id: null, amountPaid: 50 }, 'Karim');
  const raw = store._peek();
  assert.ok(raw.includes('s9'), 'Queue must persist to storage');
  const reloaded = peekOfflineQueue(store);
  assert.equal(reloaded.length, 1, 'Queue must survive reload');
  assert.equal(reloaded[0].input.amountPaid, 50, 'Payload must round-trip intact');
  console.log('✓ Scenario 3 passed: storage persistence verified.');
}

// 4. Corrupt storage must not throw, starts empty
{
  const store = makeStore('###not-json###');
  assert.equal(getOfflineQueueCount(store), 0, 'Corrupt storage must read as empty');
  enqueueOfflineSession(store, 's1', {}, '');
  assert.equal(getOfflineQueueCount(store), 1, 'Queue must recover after corruption');
  console.log('✓ Scenario 4 passed: corrupt storage tolerance verified.');
}

// 5. Remove + clear
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOfflineSession(store, 's1', {}, '');
  enqueueOfflineSession(store, 's2', {}, '');
  const qId = peekOfflineQueue(store)[0].qId;
  removeOfflineOp(store, qId);
  assert.equal(getOfflineQueueCount(store), 1, 'Remove must drop one op');
  assert.equal(peekOfflineQueue(store)[0].sessionId, 's2', 'Remaining op must be s2');
  clearOfflineQueue(store);
  assert.equal(getOfflineQueueCount(store), 0, 'Clear must empty the queue');
  console.log('✓ Scenario 5 passed: remove and clear verified.');
}

// 6. Node has no navigator/localStorage: memory fallback, never throws
{
  assert.equal(isOfflineNow(), false, 'isOfflineNow must be false without navigator');
  clearOfflineQueue(null);
  enqueueOfflineSession(null, 'mem1', { id: null }, '');
  assert.equal(getOfflineQueueCount(null), 1, 'Memory fallback must hold ops');
  clearOfflineQueue(null);
  console.log('✓ Scenario 6 passed: memory fallback verified.');
}

console.log('✓ All 6 Offline Session Queue assertions passed successfully!');

// 7. Stall guard: fast promises pass through untouched
{
  const val = await withOfflineStallGuard(Promise.resolve(42), 50);
  assert.equal(val, 42, 'Fast promise must pass through the guard');
  console.log('✓ Scenario 7 passed: fast pass-through verified.');
}

// 8. Stall guard: offline hang rejects with stall error (never hangs the UI)
{
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  try {
    assert.equal(isOfflineNow(), true, 'Stubbed navigator must read as offline');
    const hanging = new Promise(() => {});
    await assert.rejects(
      withOfflineStallGuard(hanging, 30),
      (err) => isStallError(err) && err.message === OFFLINE_STALL_MESSAGE,
      'Offline hang must reject with stall error'
    );
  } finally {
    if (origDesc) Object.defineProperty(globalThis, 'navigator', origDesc);
    else delete globalThis.navigator;
  }
  assert.equal(isOfflineNow(), false, 'Guard cleanup must restore online detection');
  console.log('✓ Scenario 8 passed: offline stall rejection verified.');
}

// 9. Stall guard: online slow promises are NOT cut before onlineMs
{
  const slow = new Promise((resolve) => setTimeout(() => resolve('late'), 80));
  const val = await withOfflineStallGuard(slow, 10, 5000);
  assert.equal(val, 'late', 'Online slow promise must not be cut before onlineMs');
  console.log('✓ Scenario 9 passed: online pass-through verified.');
}

// 9b. Stall guard: default timeout applies to both modes (fast everywhere)
{
  const hanging = new Promise(() => {});
  const started = Date.now();
  await assert.rejects(withOfflineStallGuard(hanging, 60), isStallError);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `Default timeout must apply online too (took ${elapsed}ms)`);
  console.log('✓ Scenario 9c passed: unified timeout verified.');
}

// 9b. Stall guard: custom timeout is honored (fast offline fallback)
{
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  try {
    const hanging = new Promise(() => {});
    const started = Date.now();
    await assert.rejects(withOfflineStallGuard(hanging, 100), isStallError);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, `Custom timeout must fire fast (took ${elapsed}ms)`);
  } finally {
    if (origDesc) Object.defineProperty(globalThis, 'navigator', origDesc);
    else delete globalThis.navigator;
  }
  console.log('✓ Scenario 9b passed: custom timeout verified.');
}

// 10. Poisoned entries are dropped after retries, never block the queue
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOfflineSession(store, 'bad1', {}, '');
  const qId = peekOfflineQueue(store)[0].qId;
  for (let i = 0; i < 4; i++) {
    assert.equal(noteOfflineReplayFailure(store, qId), 'kept', 'Early failures must keep the op');
  }
  assert.equal(noteOfflineReplayFailure(store, qId), 'dropped', 'Op must drop after max attempts');
  assert.equal(getOfflineQueueCount(store), 0, 'Dropped op must leave the queue');
  console.log('✓ Scenario 10 passed: poisoned-entry protection verified.');
}

console.log('✓ All 10 Offline Session Queue assertions passed successfully!');

// 11. Replay must reuse the original sessionId (regression: no duplicate docs)
{
  const rebuilt = buildReplayInput({ qId: 'q1', kind: 'session-save', sessionId: 'abc123', input: { id: null, patientId: 'p1' }, userName: 'Amal' });
  assert.equal(rebuilt.id, 'abc123', 'Replay input must carry the original sessionId');
  assert.equal(rebuilt.patientId, 'p1', 'Replay input must preserve payload fields');
  const noId = buildReplayInput(null);
  assert.equal(noId.id, null, 'Empty op must yield null id (fresh save path)');
  console.log('✓ Scenario 11 passed: replay identity verified.');
}

console.log('✓ All 11 Offline Session Queue assertions passed successfully!');

// 12. Generic kinds: reception domains enqueue with stable docIds
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOp(store, { kind: 'patient-save', docId: 'p1', input: { name: 'Ali' }, userName: 'Amal' });
  enqueueOp(store, { kind: 'appointment-create', docId: 'a1', input: { status: 'scheduled' }, userName: '' });
  enqueueOp(store, { kind: 'appointment-status', docId: 'a1', input: { status: 'waiting' }, userName: '' });
  enqueueOp(store, { kind: 'patient-delete', docId: 'p2', input: {}, userName: '' });
  enqueueOp(store, { kind: 'session-delete', docId: 's1', input: {}, userName: '' });
  enqueueOp(store, { kind: 'session-settle', docId: 's2,s3', input: { ids: ['s2', 's3'] }, userName: 'Amal' });
  assert.equal(getOfflineQueueCount(store), 6, 'All reception kinds must enqueue');
  const kinds = peekOfflineQueue(store).map((o) => o.kind);
  assert.deepEqual(kinds, ['patient-save', 'appointment-create', 'appointment-status', 'patient-delete', 'session-delete', 'session-settle'], 'FIFO order must hold across kinds');
  // Same doc, different kind => separate ops (e.g. create then status change)
  enqueueOp(store, { kind: 'appointment-create', docId: 'a1', input: {}, userName: '' });
  assert.equal(getOfflineQueueCount(store), 6, 'Same docId+kind must dedupe');
  console.log('✓ Scenario 12 passed: generic kinds verified.');
}

// 13. buildReplayInput prefers docId (phase-2 shape), falls back to sessionId
{
  const rebuilt = buildReplayInput({ kind: 'appointment-create', docId: 'a9', input: { status: 'scheduled' } });
  assert.equal(rebuilt.id, 'a9', 'Replay input must carry docId');
  const legacy = buildReplayInput({ kind: 'session-save', sessionId: 's9', input: { id: null } });
  assert.equal(legacy.id, 's9', 'Legacy sessionId ops must still resolve');
  console.log('✓ Scenario 13 passed: replay identity across kinds verified.');
}

// 14. Network-error queue trigger (navigator-independent safety)
const netErr14 = Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
{
  assert.equal(isNetworkError(netErr14), true, 'Firestore offline error must count as network error');
  assert.equal(isNetworkError(new Error('permission-denied')), false, 'Permission errors must NOT queue');
  assert.equal(shouldQueueOffline(netErr14), true, 'Network errors must trigger queueing even if navigator lies');
  console.log('✓ Scenario 14 passed: network-error trigger verified.');
}

console.log('✓ All 14 Offline Session Queue assertions passed successfully!');

console.log('✓ Offline Session Queue suite complete: 14 scenarios green.');

// 15. Money kinds: expenses, settlements, handoffs, claims, letters
{
  const store = makeStore();
  clearOfflineQueue(store);
  enqueueOp(store, { kind: 'expense-save', docId: 'e1', input: { amount: 200 }, userName: 'Admin' });
  enqueueOp(store, { kind: 'expense-delete', docId: 'e2', input: {}, userName: '' });
  enqueueOp(store, { kind: 'settlement-save', docId: 'st1', input: { netAmount: 900 }, userName: 'Admin' });
  enqueueOp(store, { kind: 'settlement-delete', docId: 'st2', input: {}, userName: '' });
  enqueueOp(store, { kind: 'handoff-save', docId: '2026-10-16', input: { date: '2026-10-16', netCash: '100' }, userName: 'Amal' });
  enqueueOp(store, { kind: 'claim-save', docId: 'c1', input: { companyName: 'X' }, userName: 'Admin' });
  enqueueOp(store, { kind: 'claim-update', docId: 'c1', input: { status: 'settled' }, userName: '' });
  enqueueOp(store, { kind: 'claim-delete', docId: 'c2', input: {}, userName: '' });
  enqueueOp(store, { kind: 'letter-add', docId: 'l1', input: { patientId: 'p1' }, userName: '' });
  assert.equal(getOfflineQueueCount(store), 9, 'All money kinds must enqueue');
  const rebuilt = buildReplayInput({ kind: 'expense-save', docId: 'e1', input: { amount: 200 } });
  assert.equal(rebuilt.id, 'e1', 'Money replay must reuse docId');
  console.log('✓ Scenario 15 passed: money kinds verified.');
}

console.log('✓ Offline Money Queue suite complete: 15 scenarios green.');
