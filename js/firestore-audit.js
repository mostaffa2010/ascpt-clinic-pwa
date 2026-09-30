/* global globalThis */
// =========================================================================
// ASCPT Clinic PWA — Runtime Firestore Instrumentation & Mobile Audit Engine
// Alexandria Specialized Center for Physical Therapy
// Phase 1: Runtime Firestore Instrumentation (Audit-Only & Mobile-Operable)
// =========================================================================

let _auditEnabledOverride = null;
let _events = [];
let _nextEventId = 1;
let _nextListenerId = 1;
const _sessionId = 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);

/**
 * Checks if runtime Firestore audit is enabled.
 * Evaluates:
 * 1. Programmatic override (setAuditEnabled)
 * 2. Window/global flag: window.FIRESTORE_RUNTIME_AUDIT === true
 * 3. LocalStorage persistence: localStorage.getItem('FIRESTORE_RUNTIME_AUDIT') === 'true'
 * 4. URL query parameter: ?audit=firestore, ?audit=1, ?firestore_audit=true, or ?view=audit
 * 5. URL hash: #audit
 */
export function isAuditEnabled() {
  if (_auditEnabledOverride !== null) {
    return _auditEnabledOverride;
  }
  const g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  if (!g) return false;
  if (g.FIRESTORE_RUNTIME_AUDIT === true) return true;
  try {
    if (g.localStorage && g.localStorage.getItem('FIRESTORE_RUNTIME_AUDIT') === 'true') {
      return true;
    }
    if (g.location) {
      if (typeof g.location.search === 'string') {
        const params = new URLSearchParams(g.location.search);
        if (
          params.get('audit') === 'firestore' ||
          params.get('audit') === '1' ||
          params.get('firestore_audit') === 'true' ||
          params.get('view') === 'audit'
        ) {
          try {
            g.localStorage?.setItem('FIRESTORE_RUNTIME_AUDIT', 'true');
          } catch (_) {}
          return true;
        }
      }
      if (g.location.hash === '#audit') {
        try {
          g.localStorage?.setItem('FIRESTORE_RUNTIME_AUDIT', 'true');
        } catch (_) {}
        return true;
      }
    }
  } catch (_) {}
  return false;
}

/**
 * Programmatically enables or disables audit mode.
 */
export function setAuditEnabled(enabled) {
  _auditEnabledOverride = enabled === null ? null : Boolean(enabled);
  const g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  if (g && enabled !== null) {
    g.FIRESTORE_RUNTIME_AUDIT = Boolean(enabled);
    try {
      if (enabled) {
        g.localStorage?.setItem('FIRESTORE_RUNTIME_AUDIT', 'true');
      } else {
        g.localStorage?.removeItem('FIRESTORE_RUNTIME_AUDIT');
      }
    } catch (_) {}
  }
  if (enabled) {
    initMobileAuditUI();
  } else {
    removeMobileAuditUI();
  }
}

/**
 * Resolves current user role from authoritative auth state or cache.
 * Internal identifiers:
 * - 'admin' (Administration)
 * - 'receptionist' (Reception)
 * - 'doctor' (Treating Doctor)
 * Returns null if unauthenticated.
 */
export function getResolvedRole() {
  try {
    const g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!g) return null;
    if (g.auth && typeof g.auth.getCurrentUser === 'function') {
      const u = g.auth.getCurrentUser();
      if (u && u.role) return u.role;
    }
    if (g.localStorage) {
      const raw = g.localStorage.getItem('ascpt_cached_user');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.role) return parsed.role;
      }
    }
  } catch (_) {}
  return null;
}

/**
 * Resolves currently active screen/view from ASCPT app state.
 * Returns 'unknown' if not determinable without guessing.
 */
export function getCurrentScreen() {
  try {
    const g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!g) return 'unknown';
    if (g.app && typeof g.app.currentView === 'string') {
      return g.app.currentView;
    }
    if (typeof document !== 'undefined') {
      const activeNav = document.querySelector('.nav-link.active, .b-nav-item.active');
      if (activeNav) {
        const view = activeNav.getAttribute('data-view');
        if (view) return view;
      }
    }
  } catch (_) {}
  return 'unknown';
}

/**
 * Safely extracts Firestore collection or document path from references or queries.
 */
export function extractFirestorePath(target) {
  if (!target) return 'unknown';
  if (typeof target === 'string') return target;
  if (typeof target.path === 'string') return target.path;

  // Firestore modular SDK Query / CollectionReference
  if (target._query?.path) {
    const p = target._query.path;
    if (typeof p.canonicalString === 'function') return p.canonicalString();
    if (Array.isArray(p.segments)) return p.segments.join('/');
  }

  if (target._path) {
    const p = target._path;
    if (typeof p.canonicalString === 'function') return p.canonicalString();
    if (Array.isArray(p.segments)) return p.segments.join('/');
  }

  if (target.converter?._query?.path) {
    const p = target.converter._query.path;
    if (typeof p.canonicalString === 'function') return p.canonicalString();
    if (Array.isArray(p.segments)) return p.segments.join('/');
  }

  if (target.id && typeof target.id === 'string') {
    return target.id;
  }

  return 'unknown';
}

/**
 * Extracts caller information from call stack.
 */
export function extractCaller(defaultModule = 'unknown') {
  try {
    const stack = new Error().stack;
    if (!stack) return defaultModule;
    const lines = stack.split('\n');
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (
        !line.includes('firestore-audit') &&
        !line.includes('extractCaller') &&
        !line.includes('instrumented') &&
        !line.includes('wrapGet') &&
        !line.includes('wrapOnSnapshot')
      ) {
        const match = line.match(/^at\s+([^\s(]+)\s*\((.*?)\)/);
        if (match && match[1] && !match[1].startsWith('http') && !match[1].startsWith('/')) {
          return `${defaultModule}:${match[1]}`;
        }
        return defaultModule;
      }
    }
  } catch (_) {}
  return defaultModule;
}

/**
 * Core event recording function.
 * Stores audit events in memory only. Zero Firestore writes, zero network calls.
 */
export function recordEvent({
  operation,
  sdkMethod = null,
  firestorePath = 'unknown',
  documentCount = null,
  caller = 'unknown',
  currentScreen = null,
  role = null,
  listenerId = null,
  listenerEventType = null
}) {
  if (!isAuditEnabled()) return null;

  const resolvedRole = role !== undefined && role !== null ? role : getResolvedRole();
  const resolvedScreen = currentScreen || getCurrentScreen();

  const event = {
    timestamp: new Date().toISOString(),
    eventId: 'evt_' + (_nextEventId++),
    role: resolvedRole,
    operation,
    sdkMethod,
    firestorePath: firestorePath || 'unknown',
    documentCount,
    caller: caller || 'unknown',
    currentScreen: resolvedScreen,
    listenerId: listenerId || null,
    listenerEventType: listenerEventType || null,
    sessionId: _sessionId
  };

  _events.push(event);

  updatePillCount();

  return event;
}

/**
 * Wraps getDoc for runtime read auditing.
 */
export function wrapGetDoc(rawGetDoc, defaultModule = 'db.js') {
  if (typeof rawGetDoc !== 'function') return rawGetDoc;
  return async function instrumentedGetDoc(ref, ...rest) {
    if (!isAuditEnabled()) {
      return rawGetDoc(ref, ...rest);
    }
    const caller = extractCaller(defaultModule);
    let path = extractFirestorePath(ref);
    const snap = await rawGetDoc(ref, ...rest);
    if (path === 'unknown' && snap?.ref?.path) {
      path = snap.ref.path;
    }
    const docCount = snap?.exists?.() ? 1 : 0;
    recordEvent({
      operation: 'READ',
      sdkMethod: 'getDoc',
      firestorePath: path,
      documentCount: docCount,
      caller,
      listenerId: null,
      listenerEventType: null
    });
    return snap;
  };
}

/**
 * Wraps getDocs for runtime read auditing.
 */
export function wrapGetDocs(rawGetDocs, defaultModule = 'db.js') {
  if (typeof rawGetDocs !== 'function') return rawGetDocs;
  return async function instrumentedGetDocs(queryOrCol, ...rest) {
    if (!isAuditEnabled()) {
      return rawGetDocs(queryOrCol, ...rest);
    }
    const caller = extractCaller(defaultModule);
    let path = extractFirestorePath(queryOrCol);
    const snap = await rawGetDocs(queryOrCol, ...rest);
    if (path === 'unknown') {
      if (snap?.query?._query?.path) {
        path = extractFirestorePath(snap.query);
      } else if (snap?.docs?.[0]?.ref?.parent?.path) {
        path = snap.docs[0].ref.parent.path;
      }
    }
    const docCount = typeof snap?.size === 'number' ? snap.size : (snap?.docs ? snap.docs.length : 0);
    recordEvent({
      operation: 'READ',
      sdkMethod: 'getDocs',
      firestorePath: path,
      documentCount: docCount,
      caller,
      listenerId: null,
      listenerEventType: null
    });
    return snap;
  };
}

/**
 * Wraps onSnapshot for realtime listener lifecycle auditing.
 */
export function wrapOnSnapshot(rawOnSnapshot, defaultModule = 'db.js') {
  if (typeof rawOnSnapshot !== 'function') return rawOnSnapshot;
  return function instrumentedOnSnapshot(target, ...args) {
    if (!isAuditEnabled()) {
      return rawOnSnapshot(target, ...args);
    }
    const listenerId = 'lis_' + (_nextListenerId++);
    const caller = extractCaller(defaultModule);
    let path = extractFirestorePath(target);

    // 1. Record ATTACH
    recordEvent({
      operation: 'LISTENER_ATTACH',
      sdkMethod: 'onSnapshot',
      firestorePath: path,
      documentCount: null,
      caller,
      listenerId,
      listenerEventType: 'ATTACH'
    });

    let onNextIdx = -1;
    for (let i = 0; i < args.length; i++) {
      if (typeof args[i] === 'function') {
        onNextIdx = i;
        break;
      }
    }

    let isFirstSnapshot = true;
    const originalOnNext = onNextIdx >= 0 ? args[onNextIdx] : null;

    if (originalOnNext) {
      args[onNextIdx] = function instrumentedOnNext(snapshot) {
        const isInitial = isFirstSnapshot;
        isFirstSnapshot = false;

        if (path === 'unknown') {
          if (snapshot?.ref?.path) {
            path = snapshot.ref.path;
          } else if (snapshot?.query?._query?.path) {
            path = extractFirestorePath(snapshot.query);
          } else if (snapshot?.docs?.[0]?.ref?.parent?.path) {
            path = snapshot.docs[0].ref.parent.path;
          }
        }

        let docCount = 0;
        if (typeof snapshot?.size === 'number') {
          docCount = snapshot.size;
        } else if (Array.isArray(snapshot?.docs)) {
          docCount = snapshot.docs.length;
        } else if (typeof snapshot?.exists === 'function') {
          docCount = snapshot.exists() ? 1 : 0;
        }

        // 2 & 3. Record INITIAL SNAPSHOT or UPDATE
        recordEvent({
          operation: isInitial ? 'LISTENER_INITIAL_SNAPSHOT' : 'LISTENER_UPDATE',
          sdkMethod: 'onSnapshot',
          firestorePath: path,
          documentCount: docCount,
          caller,
          listenerId,
          listenerEventType: isInitial ? 'INITIAL_SNAPSHOT' : 'UPDATE'
        });

        return originalOnNext(snapshot);
      };
    }

    const rawUnsubscribe = rawOnSnapshot(target, ...args);

    // 4. Return observed unsubscribe function preserving original semantics
    return function instrumentedUnsubscribe() {
      recordEvent({
        operation: 'LISTENER_UNSUBSCRIBE',
        sdkMethod: 'onSnapshot',
        firestorePath: path,
        documentCount: null,
        caller,
        listenerId,
        listenerEventType: 'UNSUBSCRIBE'
      });
      if (typeof rawUnsubscribe === 'function') {
        return rawUnsubscribe();
      }
    };
  };
}

/**
 * Creates an instrumented suite of Firestore functions.
 */
export function createInstrumentedFirestore(sdk = {}, defaultModule = 'db.js') {
  return {
    getDoc: wrapGetDoc(sdk.getDoc, defaultModule),
    getDocs: wrapGetDocs(sdk.getDocs, defaultModule),
    onSnapshot: wrapOnSnapshot(sdk.onSnapshot, defaultModule)
  };
}

/**
 * Returns summary statistics of the recorded audit session.
 */
export function getSummary() {
  const summary = {
    sessionId: _sessionId,
    totalEvents: _events.length,
    readCount: 0,
    totalDocumentsObserved: 0,
    attachCount: 0,
    initialSnapshotCount: 0,
    updateCount: 0,
    unsubscribeCount: 0,
    activeListeners: 0,
    byRole: {},
    byOperation: {},
    byPath: {},
    byCaller: {},
    byScreen: {}
  };

  for (const e of _events) {
    summary.byOperation[e.operation] = (summary.byOperation[e.operation] || 0) + 1;
    const roleKey = e.role || 'unauthenticated';
    summary.byRole[roleKey] = (summary.byRole[roleKey] || 0) + 1;
    summary.byPath[e.firestorePath] = (summary.byPath[e.firestorePath] || 0) + 1;
    summary.byCaller[e.caller] = (summary.byCaller[e.caller] || 0) + 1;
    summary.byScreen[e.currentScreen] = (summary.byScreen[e.currentScreen] || 0) + 1;

    if (e.operation === 'READ') {
      summary.readCount++;
      if (typeof e.documentCount === 'number') {
        summary.totalDocumentsObserved += e.documentCount;
      }
    } else if (e.operation === 'LISTENER_ATTACH') {
      summary.attachCount++;
    } else if (e.operation === 'LISTENER_INITIAL_SNAPSHOT') {
      summary.initialSnapshotCount++;
      if (typeof e.documentCount === 'number') {
        summary.totalDocumentsObserved += e.documentCount;
      }
    } else if (e.operation === 'LISTENER_UPDATE') {
      summary.updateCount++;
      if (typeof e.documentCount === 'number') {
        summary.totalDocumentsObserved += e.documentCount;
      }
    } else if (e.operation === 'LISTENER_UNSUBSCRIBE') {
      summary.unsubscribeCount++;
    }
  }

  summary.activeListeners = Math.max(0, summary.attachCount - summary.unsubscribeCount);
  return summary;
}

/**
 * Exports logs as formatted CSV string.
 */
export function exportCSV() {
  const headers = [
    'timestamp',
    'eventId',
    'sessionId',
    'role',
    'operation',
    'sdkMethod',
    'firestorePath',
    'documentCount',
    'caller',
    'currentScreen',
    'listenerId',
    'listenerEventType'
  ];

  const escapeCSV = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = _events.map((e) => headers.map((h) => escapeCSV(e[h])).join(','));
  return [headers.join(','), ...rows].join('\n');
}

/**
 * Exports logs as JSON string.
 */
export function exportJSON() {
  return JSON.stringify(_events, null, 2);
}

/**
 * Exports logs as JSONL (newline-delimited JSON).
 */
export function exportJSONL() {
  return _events.map((e) => JSON.stringify(e)).join('\n');
}

/**
 * Copies the current audit JSON to clipboard.
 */
export async function copyAuditJSON() {
  const jsonStr = exportJSON();
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(jsonStr);
      return true;
    }
  } catch (_) {}
  try {
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = jsonStr;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    }
  } catch (_) {}
  return false;
}

/**
 * Triggers a browser file download of the audit log in the specified format ('json' | 'jsonl' | 'csv').
 */
export function downloadExport(format = 'json') {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('downloadExport is only supported in browser environments');
  }

  let content = '';
  let mimeType = 'text/plain';
  let ext = 'txt';

  const fmt = (format || 'json').toLowerCase();
  if (fmt === 'json') {
    content = exportJSON();
    mimeType = 'application/json';
    ext = 'json';
  } else if (fmt === 'jsonl') {
    content = exportJSONL();
    mimeType = 'application/x-ndjson';
    ext = 'jsonl';
  } else if (fmt === 'csv') {
    content = exportCSV();
    mimeType = 'text/csv';
    ext = 'csv';
  } else {
    throw new Error(`Unsupported export format: ${format}`);
  }

  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
  link.download = `ascpt-firestore-audit-${dateStr}.${ext}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Resets recorded audit events and counters for a fresh session.
 */
export function clearLogs() {
  _events = [];
  _nextEventId = 1;
  _nextListenerId = 1;
  updatePillCount();
}

/**
 * Updates the floating pill counter on mobile.
 */
export function updatePillCount() {
  if (typeof document === 'undefined') return;
  const countEl = document.getElementById('ascpt-audit-pill-count');
  if (countEl) {
    const s = getSummary();
    countEl.textContent = String(s.readCount + s.initialSnapshotCount + s.updateCount);
  }
}

/**
 * Renders the body content of the mobile diagnostic bottom-sheet.
 */
export function renderAuditModalContent() {
  if (typeof document === 'undefined') return;
  const contentEl = document.getElementById('ascpt-audit-modal-body');
  if (!contentEl) return;

  const summary = getSummary();
  const roleNameMap = {
    admin: 'إدارة المركز (Admin)',
    doctor: 'طبيب معالج (Doctor)',
    receptionist: 'الاستقبال (Reception)',
    unauthenticated: 'غير مسجل (Unauthenticated)'
  };
  const currentRole = getResolvedRole();
  const roleDisplay = roleNameMap[currentRole] || (currentRole || 'غير مسجل');
  const currentScreen = getCurrentScreen();

  contentEl.innerHTML = `
    <div style="background:#1e293b;border-radius:12px;padding:14px;margin-bottom:14px;font-size:13px;line-height:1.7;">
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;border-bottom:1px solid #334155;padding-bottom:4px;">
        <span style="color:#94a3b8;">الدور الفعلي (Role):</span>
        <strong style="color:#38bdf8;">${roleDisplay}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;border-bottom:1px solid #334155;padding-bottom:4px;">
        <span style="color:#94a3b8;">الشاشة النشطة (Screen):</span>
        <strong style="color:#f8fafc;">${currentScreen}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
        <span style="color:#94a3b8;">استعلامات القراءة (getDoc/getDocs):</span>
        <strong style="color:#4ade80;">${summary.readCount}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
        <span style="color:#94a3b8;">إجمالي الوثائق المقروءة:</span>
        <strong style="color:#facc15;">${summary.totalDocumentsObserved}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
        <span style="color:#94a3b8;">المستمعات اللحظية النشطة:</span>
        <strong style="color:#c084fc;">${summary.activeListeners}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;">
        <span style="color:#94a3b8;">إجمالي أحداث الفحص:</span>
        <strong style="color:#38bdf8;">${summary.totalEvents}</strong>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px;">
      <button id="ascpt-audit-btn-download" type="button" style="background:#0284c7;color:#fff;border:none;border-radius:10px;padding:12px;font-size:14px;font-weight:bold;cursor:pointer;">
        📥 تنزيل تقرير الفحص (ملف JSON)
      </button>
      <button id="ascpt-audit-btn-copy" type="button" style="background:#334155;color:#f8fafc;border:1px solid #475569;border-radius:10px;padding:12px;font-size:14px;font-weight:bold;cursor:pointer;">
        📋 نسخ بيانات JSON للحافظة
      </button>
      <button id="ascpt-audit-btn-clear" type="button" style="background:#334155;color:#fb7185;border:1px solid #475569;border-radius:10px;padding:10px;font-size:13px;font-weight:600;cursor:pointer;">
        🧹 مسح السجل والبدء من جديد
      </button>
      <button id="ascpt-audit-btn-disable" type="button" style="background:#dc2626;color:#fff;border:none;border-radius:10px;padding:10px;font-size:13px;font-weight:bold;cursor:pointer;margin-top:6px;">
        ⏹️ إيقاف وضع الفحص بالكامل (Disable)
      </button>
    </div>
    <div id="ascpt-audit-feedback" style="margin-top:10px;text-align:center;font-size:12px;color:#4ade80;min-height:16px;"></div>
  `;

  document.getElementById('ascpt-audit-btn-download')?.addEventListener('click', () => {
    try {
      downloadExport('json');
      const fb = document.getElementById('ascpt-audit-feedback');
      if (fb) {
        fb.style.color = '#4ade80';
        fb.textContent = '✓ بدأ تنزيل ملف JSON على هاتفك!';
      }
    } catch (_) {
      const fb = document.getElementById('ascpt-audit-feedback');
      if (fb) {
        fb.style.color = '#fb7185';
        fb.textContent = 'تعذر التنزيل، استخدم زر النسخ للحافظة.';
      }
    }
  });

  document.getElementById('ascpt-audit-btn-copy')?.addEventListener('click', async () => {
    const success = await copyAuditJSON();
    const fb = document.getElementById('ascpt-audit-feedback');
    if (fb) {
      if (success) {
        fb.style.color = '#4ade80';
        fb.textContent = '✓ تم نسخ تقرير JSON للحافظة بنجاح!';
      } else {
        fb.style.color = '#fb7185';
        fb.textContent = 'تعذر النسخ للحافظة.';
      }
    }
  });

  document.getElementById('ascpt-audit-btn-clear')?.addEventListener('click', () => {
    clearLogs();
    renderAuditModalContent();
    const fb = document.getElementById('ascpt-audit-feedback');
    if (fb) fb.textContent = '✓ تم مسح السجل وتصفير العداد.';
  });

  document.getElementById('ascpt-audit-btn-disable')?.addEventListener('click', () => {
    setAuditEnabled(false);
    if (typeof window !== 'undefined') {
      window.location.href = window.location.pathname;
    }
  });
}

/**
 * Opens the mobile audit bottom-sheet modal.
 */
export function openAuditModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('ascpt-audit-modal');
  if (modal) {
    renderAuditModalContent();
    modal.style.display = 'flex';
  }
}

/**
 * Closes the mobile audit bottom-sheet modal.
 */
export function closeAuditModal() {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('ascpt-audit-modal');
  if (modal) {
    modal.style.display = 'none';
  }
}

/**
 * Removes the mobile diagnostic UI elements from DOM when disabled.
 */
export function removeMobileAuditUI() {
  if (typeof document === 'undefined') return;
  document.getElementById('ascpt-audit-floating-btn')?.remove();
  document.getElementById('ascpt-audit-modal')?.remove();
}

/**
 * Mounts the mobile-friendly floating diagnostic pill and modal if audit is enabled.
 */
export function initMobileAuditUI() {
  if (typeof document === 'undefined' || !isAuditEnabled()) return;
  if (document.getElementById('ascpt-audit-floating-btn')) return;

  // 1. Floating Pill Trigger
  const pill = document.createElement('div');
  pill.id = 'ascpt-audit-floating-btn';
  pill.style.cssText = 'position:fixed;bottom:78px;left:14px;z-index:999999;background:#0f172a;color:#38bdf8;border:1px solid #0284c7;border-radius:9999px;padding:8px 14px;font-size:12px;font-weight:700;box-shadow:0 4px 16px rgba(0,0,0,0.5);display:flex;align-items:center;gap:6px;cursor:pointer;direction:rtl;user-select:none;font-family:system-ui,-apple-system,sans-serif;';
  pill.innerHTML = '⚡ فحص Firestore (<span id="ascpt-audit-pill-count">0</span>)';
  pill.addEventListener('click', openAuditModal);
  document.body.appendChild(pill);

  // 2. Mobile Bottom-Sheet Diagnostic Modal
  const modal = document.createElement('div');
  modal.id = 'ascpt-audit-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:1000000;display:none;align-items:flex-end;justify-content:center;direction:rtl;font-family:system-ui,-apple-system,sans-serif;backdrop-filter:blur(3px);';

  modal.innerHTML = `
    <div style="background:#0f172a;color:#f8fafc;width:100%;max-width:500px;max-height:85vh;border-radius:20px 20px 0 0;padding:20px;box-sizing:border-box;overflow-y:auto;box-shadow:0 -8px 24px rgba(0,0,0,0.5);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:18px;">📊</span>
          <strong style="font-size:16px;">فحص استعلامات Firestore</strong>
          <span style="background:#16a34a;color:#fff;font-size:10px;padding:2px 8px;border-radius:9999px;font-weight:bold;">نشط</span>
        </div>
        <button id="ascpt-audit-modal-close" type="button" style="background:#334155;color:#94a3b8;border:none;border-radius:9999px;width:32px;height:32px;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;">✕</button>
      </div>
      <div id="ascpt-audit-modal-body"></div>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById('ascpt-audit-modal-close')?.addEventListener('click', closeAuditModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeAuditModal();
  });

  updatePillCount();
}

// Global browser registration for testing and mobile operation
if (typeof window !== 'undefined') {
  window.firestoreAudit = {
    getLogs: () => [..._events],
    clear: clearLogs,
    getSummary,
    exportJSON,
    exportJSONL,
    exportCSV,
    copyAuditJSON,
    downloadExport,
    openUI: openAuditModal,
    closeUI: closeAuditModal,
    enable: () => setAuditEnabled(true),
    disable: () => setAuditEnabled(false),
    isEnabled: isAuditEnabled
  };

  if (isAuditEnabled()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initMobileAuditUI);
    } else {
      initMobileAuditUI();
    }
  }
}
