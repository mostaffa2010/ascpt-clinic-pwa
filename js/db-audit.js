// ========================================================
// ASCPT - Database Audit Trail Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  doc,
  getDocs,
  setDoc,
  query,
  where,
  orderBy,
  limit,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { withOfflineStallGuard } from './offline-queue.js';

export class DbAuditManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get CACHE_TTL() {
    return this.db.CACHE_TTL;
  }

  get isCloud() {
    return this.db.isCloud;
  }

  get _auditCache() {
    return this.db._auditCache;
  }
  set _auditCache(val) {
    this.db._auditCache = val;
  }

  get _auditLastFetch() {
    return this.db._auditLastFetch;
  }
  set _auditLastFetch(val) {
    this.db._auditLastFetch = val;
  }

  ensureConnected() {
    this.db.ensureConnected();
  }

  async getAuditLogs(options = 10, forceRefresh = false) {
    this.ensureConnected();
    let limitCount = 10;
    let beforeTimestamp = null;
    let targetDate = null;
    let isRefresh = forceRefresh;

    if (typeof options === 'number') {
      limitCount = options;
    } else if (typeof options === 'object' && options !== null) {
      limitCount = options.limitCount || 10;
      beforeTimestamp = options.beforeTimestamp || null;
      targetDate = options.targetDate || null;
      if (options.forceRefresh !== undefined) isRefresh = options.forceRefresh;
    }

    const isDefaultQuery = !beforeTimestamp && !targetDate;
    const now = Date.now();
    if (isDefaultQuery && !isRefresh && this._auditCache && (now - this._auditLastFetch < this.CACHE_TTL)) {
      return [...this._auditCache].slice(0, limitCount);
    }
    try {
      const queryConstraints = [];
      const colRef = collection(firestoreDb, 'audit_logs');

      if (targetDate) {
        const parts = String(targetDate).split('-').map(Number);
        if (parts.length === 3) {
          const startOfDay = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
          const endOfDay = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();

          queryConstraints.push(where('timestampRaw', '>=', startOfDay));
          if (beforeTimestamp) {
            queryConstraints.push(where('timestampRaw', '<', beforeTimestamp));
          } else {
            queryConstraints.push(where('timestampRaw', '<=', endOfDay));
          }
        }
      } else if (beforeTimestamp) {
        queryConstraints.push(where('timestampRaw', '<', beforeTimestamp));
      }

      queryConstraints.push(orderBy('timestampRaw', 'desc'));
      queryConstraints.push(limit(limitCount));

      const q = query(colRef, ...queryConstraints);
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));

      if (isDefaultQuery && !beforeTimestamp) {
        this._auditCache = list;
        this._auditLastFetch = now;
      }
      return list;
    } catch (err) {
      if (isDefaultQuery && this._auditCache) return [...this._auditCache].slice(0, limitCount);
      console.warn('Firestore getAuditLogs error:', err.message);
      return [];
    }
  }

  async purgeOldAuditLogs() {
    if (!this.isCloud) return;
    const lastPurge = parseInt(localStorage.getItem('ascpt_last_audit_purge') || '0', 10);
    // Only run once every 24 hours to eliminate repeated background read/delete calls
    if (Date.now() - lastPurge < 86400000) return;

    try {
      localStorage.setItem('ascpt_last_audit_purge', String(Date.now()));
      const sixtyDaysAgo = Date.now() - (60 * 24 * 60 * 60 * 1000);
      const q = query(
        collection(firestoreDb, 'audit_logs'),
        where('timestampRaw', '<', sixtyDaysAgo),
        limit(100)
      );
      const snap = await getDocs(q);
      if (snap.empty) return;

      const batch = writeBatch(firestoreDb);
      snap.docs.forEach(d => {
        batch.delete(d.ref);
      });
      await batch.commit();
      console.log(`ASCPT Audit: Automatically purged ${snap.docs.length} audit logs older than 60 days.`);
    } catch (e) {
      console.warn('Audit purge notice:', e.message);
    }
  }

  async logAudit(actionType, description, user) {
    if (!this.isCloud) return;
    const logId = 'log-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
    const currentUser = (typeof window !== 'undefined' && window.auth?.getCurrentUser) ? window.auth.getCurrentUser() : null;
    const uid = user?.uid || user?.id || currentUser?.uid;
    const name = user?.name || currentUser?.name || 'مستخدم المركز';
    const role = user?.role || currentUser?.role || 'staff';

    if (!uid) return;

    const logData = {
      id: logId,
      actionType: String(actionType || 'إجراء'),
      description: String(description || ''),
      userId: uid,
      userName: name,
      userRole: role,
      timestamp: new Date().toLocaleString('ar-EG-u-nu-latn'),
      timestampRaw: Date.now()
    };

    try {
      // Best-effort diagnostic write: never hang the caller (offline => skip fast).
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'audit_logs', logId), logData), 800);
      if (this._auditCache) {
        this._auditCache.unshift(logData);
        if (this._auditCache.length > 100) this._auditCache.pop();
        this._auditLastFetch = Date.now();
      }
    } catch (err) {
      console.warn('Audit logging notice:', err.message);
    }
  }
}
