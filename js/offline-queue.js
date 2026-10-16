/**
 * offline-queue.js — Minimal localStorage safety net for session saves.
 *
 * Covers the hole left when Firestore persistent cache is unavailable
 * (fallback getFirestore) and the device is offline: setDoc rejects and
 * the save would otherwise be lost. Online behavior is untouched.
 *
 * Stored shape: [{ qId, kind: 'session-save', sessionId, input, userName, enqueuedAt }]
 * - Same sessionId + merge:true on replay => no duplicates by construction.
 * - Storage failures (private mode) degrade to in-memory only, never throw.
 */

const STORAGE_KEY = 'ascpt_offline_outbox_v1';

function getStore() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (_) {}
  return null;
}

const memoryFallback = [];

export function isOfflineNow() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return !navigator.onLine;
    }
  } catch (_) {}
  return false;
}

export const OFFLINE_STALL_MESSAGE = '__OFFLINE_STALL__';

export function isStallError(err) {
  return Boolean(err && err.message === OFFLINE_STALL_MESSAGE);
}

// Races a promise against an offline watchdog. Online => pass-through.
// Offline + stall beyond ms => reject with stall error so callers degrade
// to cache instead of hanging the UI (e.g. reception save flow).
export function withOfflineStallGuard(promise, ms = 8000) {
  if (!isOfflineNow()) return promise;
  let timer = null;
  const safe = Promise.resolve(promise);
  safe.catch(() => {});
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (isOfflineNow()) reject(new Error(OFFLINE_STALL_MESSAGE));
    }, ms);
  });
  const raced = Promise.race([safe, guard]);
  return raced.finally(() => { if (timer) clearTimeout(timer); });
}

function readQueue(store) {
  const target = store || getStore();
  if (!target) return [...memoryFallback];
  try {
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeQueue(store, list) {
  const target = store || getStore();
  if (!target) {
    memoryFallback.length = 0;
    list.forEach((op) => memoryFallback.push(op));
    return;
  }
  try {
    target.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch (_) {}
}

function makeQId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (_) {}
  return 'q_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e9).toString(36);
}

// Generic enqueue for any domain op.
// op: { kind, docId, input, userName }
// kinds: session-save|session-delete|session-settle|patient-save|patient-delete|
//        appointment-create|appointment-update|appointment-status|appointment-delete
// Same docId + merge semantics on replay => no duplicates by construction.
export function enqueueOp(store, op) {
  const list = readQueue(store);
  const docId = op && (op.docId || op.sessionId);
  const kind = op && op.kind;
  if (docId && !list.some((o) => o && (o.docId || o.sessionId) === docId && o.kind === kind)) {
    list.push({
      qId: makeQId(),
      kind,
      docId,
      sessionId: docId,
      input: (op && op.input) || {},
      userName: (op && op.userName) || '',
      enqueuedAt: new Date().toISOString()
    });
    writeQueue(store, list);
  }
  return readQueue(store).length;
}

export function enqueueOfflineSession(store, sessionId, input, userName) {
  return enqueueOp(store, { kind: 'session-save', docId: sessionId, input, userName });
}

export function peekOfflineQueue(store) {
  return readQueue(store);
}

export function getOfflineQueueCount(store) {
  return readQueue(store).length;
}

export function removeOfflineOp(store, qId) {
  const next = readQueue(store).filter((op) => op && op.qId !== qId);
  writeQueue(store, next);
  return next.length;
}

// Builds the replay payload: the originally generated docId always wins,
// so replay writes the SAME doc (merge) and can never create a duplicate.
// Back-compatible with phase-1 ops stored under sessionId.
export function buildReplayInput(op) {
  const input = { ...((op && op.input) || {}) };
  const id = (op && (op.docId || op.sessionId || (op.input && op.input.id))) || null;
  input.id = id;
  return input;
}

// Records a failed replay. Drops the op after maxAttempts so one poisoned
// entry can never block newer saves behind it. Returns 'dropped' | 'kept'.
export function noteOfflineReplayFailure(store, qId, maxAttempts = 5) {
  const list = readQueue(store);
  const op = list.find((o) => o && o.qId === qId);
  if (!op) return 'dropped';
  op.attempts = (op.attempts || 0) + 1;
  if (op.attempts >= maxAttempts) {
    try { console.warn('Dropping poisoned offline op after retries:', op.kind, op.sessionId); } catch (_) {}
    writeQueue(store, list.filter((o) => o && o.qId !== qId));
    return 'dropped';
  }
  writeQueue(store, list);
  return 'kept';
}

export function clearOfflineQueue(store) {
  writeQueue(store, []);
}
