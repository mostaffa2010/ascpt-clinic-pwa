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

export function enqueueOfflineSession(store, sessionId, input, userName) {
  const list = readQueue(store);
  if (!list.some((op) => op && op.sessionId === sessionId)) {
    list.push({
      qId: makeQId(),
      kind: 'session-save',
      sessionId,
      input: input || {},
      userName: userName || '',
      enqueuedAt: new Date().toISOString()
    });
    writeQueue(store, list);
  }
  return readQueue(store).length;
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

export function clearOfflineQueue(store) {
  writeQueue(store, []);
}
