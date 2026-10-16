// =========================================================================
// ASCPT — Offline Session Queue (safety net) unit tests
// js/offline-queue.js must: keep FIFO order, survive reload via storage,
// tolerate corrupt storage, dedupe by sessionId, and never throw.
// =========================================================================

import assert from 'node:assert/strict';
import {
  isOfflineNow,
  enqueueOfflineSession,
  peekOfflineQueue,
  getOfflineQueueCount,
  removeOfflineOp,
  clearOfflineQueue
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
