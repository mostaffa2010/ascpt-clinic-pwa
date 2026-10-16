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

// True for Firestore/network failures that mean "not really connected",
// even when navigator.onLine lies (Wi-Fi with no upstream, captive portals).
export function isNetworkError(err) {
  if (!err) return false;
  if (err.code === 'unavailable' || err.code === 'deadline-exceeded' || err.code === 'cancelled') return true;
  const msg = String((err && err.message) || err);
  return /client is offline|network error|failed to fetch|load failed|network request failed|internet|offline/i.test(msg);
}

// Queue when offline OR the error proves the network is unusable OR we stalled.
// Over-queueing is safe: replay reuses the same docId with merge (no duplicates).
export function shouldQueueOffline(err) {
  return isOfflineNow() || isStallError(err) || isNetworkError(err);
}

// Races a promise against a watchdog. Same timeout online and offline unless
// onlineMs is given: over-queueing is data-safe (replay reuses docId + merge),
// while hanging the UI is not. Callers queue on stall via shouldQueueOffline().
export function withOfflineStallGuard(promise, ms = 1500, onlineMs = null) {
  const offline = isOfflineNow();
  const timeout = offline ? ms : (onlineMs === null || onlineMs === undefined ? ms : onlineMs);
  let timer = null;
  const safe = Promise.resolve(promise);
  safe.catch(() => {});
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(OFFLINE_STALL_MESSAGE));
    }, timeout);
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
    // If the browser claims to be online, this was likely a slow network rather
    // than a real outage: retry the replay soon so the op doesn't wait for the
    // periodic timer. Replay is idempotent (same docId + merge).
    try {
      if (!isOfflineNow() && typeof window !== 'undefined' && window && window.db
        && typeof window.db.replayOfflineSessionQueue === 'function') {
        const t = setTimeout(() => {
          try { window.db.replayOfflineSessionQueue().catch(() => {}); } catch (_) {}
        }, 5000);
        if (t && typeof t.unref === 'function') t.unref();
      }
    } catch (_) {}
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

// Last replay outcome for on-device diagnostics (survives reload).
export function recordReplayResult(sent, pending) {
  try {
    const store = getStore();
    if (!store) return;
    store.setItem('ascpt_offline_last_replay', JSON.stringify({ sent, pending, at: new Date().toISOString() }));
  } catch (_) {}
}

export function readReplayResult() {
  try {
    const store = getStore();
    if (!store) return null;
    const raw = store.getItem('ascpt_offline_last_replay');
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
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
