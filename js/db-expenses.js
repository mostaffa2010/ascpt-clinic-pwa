// ========================================================
// ASCPT - Database Expenses Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { withOfflineStallGuard, shouldQueueOffline, enqueueOp } from './offline-queue.js';
import { getLocalTodayDateStr, idbCache } from './db.js';
import { toISODate } from './utils.js';

export class DbExpensesManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get CACHE_TTL() {
    return this.db.CACHE_TTL;
  }

  get MONTH_CACHE_TTL() {
    return this.db.MONTH_CACHE_TTL;
  }

  get isCloud() {
    return this.db.isCloud;
  }

  ensureConnected() {
    this.db.ensureConnected();
  }

  _runInflight(key, fn) {
    return this.db._runInflight(key, fn);
  }

  _ensureSyncBusStarted() {
    return this.db._ensureSyncBusStarted();
  }

  _maybeStopSyncBus() {
    return this.db._maybeStopSyncBus();
  }

  get _expensesCache() {
    return this.db._expensesCache;
  }
  set _expensesCache(val) {
    this.db._expensesCache = val;
  }

  get _expensesLastFetch() {
    return this.db._expensesLastFetch;
  }
  set _expensesLastFetch(val) {
    this.db._expensesLastFetch = val;
  }

  get _expensesByDateCache() {
    return this.db._expensesByDateCache;
  }
  set _expensesByDateCache(val) {
    this.db._expensesByDateCache = val;
  }

  get _expensesListeners() {
    return this.db._expensesListeners;
  }
  set _expensesListeners(val) {
    this.db._expensesListeners = val;
  }

  get _expensesPulseInitialized() {
    return this.db._expensesPulseInitialized;
  }
  set _expensesPulseInitialized(val) {
    this.db._expensesPulseInitialized = val;
  }

  get _lastSeenExpensesVersion() {
    return this.db._lastSeenExpensesVersion;
  }
  set _lastSeenExpensesVersion(val) {
    this.db._lastSeenExpensesVersion = val;
  }

  get _suppressNextOwnExpensesVersionEvent() {
    return this.db._suppressNextOwnExpensesVersionEvent;
  }
  set _suppressNextOwnExpensesVersionEvent(val) {
    this.db._suppressNextOwnExpensesVersionEvent = val;
  }

  // ================= 3. Expenses Management (Zero-Cost Scoped, IndexedDB-First & Real-Time Delta Sync) =================
  async getExpenses(filterDate = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();
    const todayStr = getLocalTodayDateStr();

    if (filterDate && typeof filterDate === 'string') {
      filterDate = toISODate(filterDate) || filterDate.trim();
      const mm = filterDate.match(/^(\d{4})-(\d{1,2})$/);
      if (mm) filterDate = mm[1] + '-' + mm[2].padStart(2, '0');
    }

    // 1. Scoped Single Day Query (YYYY-MM-DD)
    if (filterDate && filterDate.length === 10) {
      const cached = this._expensesByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      // Check persistent IndexedDB cache first (0 reads!)
      if (!forceRefresh) {
        try {
          const idbDay = await idbCache.get('ascpt_cached_expenses_' + filterDate);
          if (Array.isArray(idbDay) && idbDay.length > 0) {
            this._expensesByDateCache.set(filterDate, { data: idbDay, time: now });
            return [...idbDay];
          }
        } catch (_) {}
      }

      // Zero-Cost Extraction: If parent month is already in memory, slice day from month (0 reads!)
      const parentMonth = filterDate.substring(0, 7);
      const monthCached = this._expensesByDateCache.get(parentMonth);
      if (!forceRefresh && monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
        const dayList = this._filterExpenses(monthCached.data, filterDate);
        this._expensesByDateCache.set(filterDate, { data: dayList, time: now });
        try { await idbCache.set('ascpt_cached_expenses_' + filterDate, dayList); } catch (_) {}
        return dayList;
      }

      return this._runInflight('getExpenses_day_' + filterDate + '_' + Boolean(forceRefresh), async () => {
        try {
          const q = query(
            collection(firestoreDb, 'expenses'),
            where('date', '==', filterDate)
          );
          const snap = await getDocs(q);
          const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          const sorted = this._filterExpenses(list, null);
          this._expensesByDateCache.set(filterDate, { data: sorted, time: Date.now() });
          try { await idbCache.set('ascpt_cached_expenses_' + filterDate, sorted); } catch (_) {}
          return sorted;
        } catch (err) {
          if (cached) return [...cached.data];
          console.error('Firestore getExpenses day error:', err);
          return [];
        }
      });
    }

    // 2. Scoped Month Prefix Query (YYYY-MM) with Persistent IndexedDB Cache
    if (filterDate && filterDate.length === 7) {
      const isCurrentMonth = (filterDate === todayStr.substring(0, 7));
      const cached = this._expensesByDateCache.get(filterDate);
      const ttl = isCurrentMonth ? this.MONTH_CACHE_TTL : (this.MONTH_CACHE_TTL * 4);
      if (!forceRefresh && cached && (now - cached.time < ttl)) {
        return [...cached.data];
      }

      // Check IndexedDB persistent cache (0 reads across reloads!)
      if (!forceRefresh) {
        try {
          const idbMonth = await idbCache.get('ascpt_cached_expenses_' + filterDate);
          if (Array.isArray(idbMonth) && idbMonth.length > 0) {
            this._expensesByDateCache.set(filterDate, { data: idbMonth, time: now });
            return [...idbMonth];
          }
        } catch (_) {}
      }

      return this._runInflight('getExpenses_month_' + filterDate + '_' + Boolean(forceRefresh), async () => {
        try {
          const startOfMonth = `${filterDate}-01`;
          const endOfMonth = `${filterDate}-31`;
          const q = query(
            collection(firestoreDb, 'expenses'),
            where('date', '>=', startOfMonth),
            where('date', '<=', endOfMonth)
          );
          const snap = await getDocs(q);
          const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          const sorted = this._filterExpenses(list, null);
          this._expensesByDateCache.set(filterDate, { data: sorted, time: Date.now() });

          try {
            await idbCache.set('ascpt_cached_expenses_' + filterDate, sorted);
          } catch (_) {}

          return sorted;
        } catch (err) {
          if (cached) return [...cached.data];
          console.error('Firestore getExpenses month error:', err);
          return [];
        }
      });
    }

    // 3. Fallback Full Query (e.g. for Backup) with 500 safety cap
    if (!forceRefresh && this._expensesCache && (now - this._expensesLastFetch < this.CACHE_TTL)) {
      return this._filterExpenses(this._expensesCache, filterDate);
    }

    try {
      const q = query(collection(firestoreDb, 'expenses'), orderBy('date', 'desc'), limit(500));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));

      this._expensesCache = list;
      this._expensesLastFetch = now;
      return this._filterExpenses(list, filterDate);
    } catch (err) {
      if (this._expensesCache) return this._filterExpenses(this._expensesCache, filterDate);
      console.error('Firestore getExpenses error:', err);
      return [];
    }
  }

  _filterExpenses(list, filterDate) {
    let result = [...list];
    if (filterDate) {
      if (filterDate.length === 7) {
        result = result.filter((e) => e.date && e.date.startsWith(filterDate));
      } else {
        result = result.filter((e) => e.date === filterDate);
      }
    }
    return result.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  // Local cache bookkeeping for a saved expense (memory + IndexedDB).
  // Shared by online save and offline-queue paths so reports update instantly.
  async _applySavedExpenseToCaches(expenseId, dataToSave) {
    const expDate = dataToSave.date;
    const monthStr = expDate ? expDate.substring(0, 7) : null;
    const now = Date.now();
    if (expDate && this._expensesByDateCache.has(expDate)) {
      const dayEntry = this._expensesByDateCache.get(expDate);
      const dayList = [...(dayEntry.data || [])];
      const idx = dayList.findIndex(e => e.id === expenseId);
      if (idx !== -1) dayList[idx] = { ...dayList[idx], ...dataToSave };
      else dayList.unshift(dataToSave);
      this._expensesByDateCache.set(expDate, { data: dayList, time: now });
      try { idbCache.set('ascpt_cached_expenses_' + expDate, dayList); } catch (_) {}
    } else if (expDate) {
      try {
        const idbDay = await idbCache.get('ascpt_cached_expenses_' + expDate);
        if (Array.isArray(idbDay)) {
          const idx = idbDay.findIndex(e => e.id === expenseId);
          if (idx !== -1) idbDay[idx] = { ...idbDay[idx], ...dataToSave };
          else idbDay.unshift(dataToSave);
          idbCache.set('ascpt_cached_expenses_' + expDate, idbDay);
        }
      } catch (_) {}
    }

    if (monthStr && this._expensesByDateCache.has(monthStr)) {
      const monthEntry = this._expensesByDateCache.get(monthStr);
      const monthList = [...(monthEntry.data || [])];
      const idx = monthList.findIndex(e => e.id === expenseId);
      if (idx !== -1) monthList[idx] = { ...monthList[idx], ...dataToSave };
      else monthList.unshift(dataToSave);
      this._expensesByDateCache.set(monthStr, { data: monthList, time: now });
      try {
        idbCache.set('ascpt_cached_expenses_' + monthStr, monthList);
      } catch (_) {}
    } else if (monthStr) {
      try {
        const idbMonth = await idbCache.get('ascpt_cached_expenses_' + monthStr);
        if (Array.isArray(idbMonth)) {
          const idx = idbMonth.findIndex(e => e.id === expenseId);
          if (idx !== -1) idbMonth[idx] = { ...idbMonth[idx], ...dataToSave };
          else idbMonth.unshift(dataToSave);
          idbCache.set('ascpt_cached_expenses_' + monthStr, idbMonth);
        }
      } catch (_) {}
    }

    if (this._expensesCache) {
      const idx = this._expensesCache.findIndex(e => e.id === expenseId);
      if (idx !== -1) {
        this._expensesCache[idx] = { ...this._expensesCache[idx], ...dataToSave };
      } else {
        this._expensesCache.unshift(dataToSave);
      }
      this._expensesLastFetch = now;
    }
  }

  async saveExpense(expenseData, currentUser) {
    this.ensureConnected();
    const isEdit = !!expenseData.id;
    const expenseId = expenseData.id || doc(collection(firestoreDb, 'expenses')).id;
    const dataToSave = {
      ...expenseData,
      id: expenseId,
      time: expenseData.time || new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      recordedBy: currentUser?.name || expenseData.recordedBy || 'مدير المركز',
      createdAt: expenseData.createdAt || new Date().toISOString()
    };

    try {
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'expenses', expenseId), dataToSave, { merge: true }), 4500);
      const expDate = dataToSave.date;
      const monthStr = expDate ? expDate.substring(0, 7) : null;

      // Bump meta/syncVersion for real-time synchronization across all devices & roles
      try {
        this._suppressNextOwnExpensesVersionEvent = true;
        const syncPayload = {
          expensesVersion: increment(1),
          lastChangedExpenseId: expenseId,
          lastChangedExpenseAction: isEdit ? 'updated' : 'created',
          lastChangedExpenseDate: expDate || '',
          lastChangedExpenseMonth: monthStr || '',
          recentChangedExpenses: arrayUnion({
            id: expenseId,
            action: isEdit ? 'updated' : 'created',
            date: expDate || '',
            month: monthStr || '',
            ts: Date.now()
          })
        };
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true }), 4500);
        if (typeof this._lastSeenExpensesVersion === 'number') {
          this._lastSeenExpensesVersion++;
          try { idbCache.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment expensesVersion:', verErr);
      }

      // In-place patch for day/month caches (0 reads)
      await this._applySavedExpenseToCaches(expenseId, dataToSave);
      return dataToSave;
    } catch (err) {
      // Offline safety net (phase 3: money): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'expense-save', docId: expenseId, input: expenseData, userName: currentUser?.name || '' });
          await this._applySavedExpenseToCaches(expenseId, dataToSave);
          return { ...dataToSave, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore saveExpense error:', err);
      throw new Error('فشل حفظ المصروف في قاعدة البيانات.');
    }
  }

  // Removes an expense doc from every local cache layer (memory + IndexedDB).
  // Shared by online delete and offline-queue paths so reports update instantly.
  async _removeExpenseFromCaches(expenseId, meta = {}) {
    const expDate = meta.expDate || null;
    const monthStr = meta.monthStr || (expDate ? expDate.substring(0, 7) : null);
    const now = Date.now();
    if (expDate && this._expensesByDateCache.has(expDate)) {
      const dayEntry = this._expensesByDateCache.get(expDate);
      const dayList = (dayEntry.data || []).filter(e => e.id !== expenseId);
      this._expensesByDateCache.set(expDate, { data: dayList, time: now });
      try { idbCache.set('ascpt_cached_expenses_' + expDate, dayList); } catch (_) {}
    } else if (expDate) {
      try {
        const idbDay = await idbCache.get('ascpt_cached_expenses_' + expDate);
        if (Array.isArray(idbDay)) {
          const filtered = idbDay.filter(e => e.id !== expenseId);
          idbCache.set('ascpt_cached_expenses_' + expDate, filtered);
        }
      } catch (_) {}
    }

    if (monthStr && this._expensesByDateCache.has(monthStr)) {
      const monthEntry = this._expensesByDateCache.get(monthStr);
      const monthList = (monthEntry.data || []).filter(e => e.id !== expenseId);
      this._expensesByDateCache.set(monthStr, { data: monthList, time: now });
      try {
        idbCache.set('ascpt_cached_expenses_' + monthStr, monthList);
      } catch (_) {}
    } else if (monthStr) {
      try {
        const idbMonth = await idbCache.get('ascpt_cached_expenses_' + monthStr);
        if (Array.isArray(idbMonth)) {
          const filtered = idbMonth.filter(e => e.id !== expenseId);
          idbCache.set('ascpt_cached_expenses_' + monthStr, filtered);
        }
      } catch (_) {}
    } else {
      for (const [key, entry] of this._expensesByDateCache.entries()) {
        const filtered = (entry.data || []).filter(e => e.id !== expenseId);
        this._expensesByDateCache.set(key, { data: filtered, time: now });
        if (key.length === 7 || key.length === 10) {
          try { idbCache.set('ascpt_cached_expenses_' + key, filtered); } catch (_) {}
        }
      }
    }

    if (this._expensesCache) {
      this._expensesCache = this._expensesCache.filter(e => e.id !== expenseId);
      this._expensesLastFetch = now;
    }
  }

  async deleteExpense(expenseId) {
    this.ensureConnected();
    try {
      let targetExpense = null;
      if (this._expensesCache) {
        targetExpense = this._expensesCache.find(e => e.id === expenseId);
      }
      if (!targetExpense) {
        for (const [key, entry] of this._expensesByDateCache.entries()) {
          const found = (entry.data || []).find(e => e.id === expenseId);
          if (found) { targetExpense = found; break; }
        }
      }

      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'expenses', expenseId)), 4500);

      const expDate = targetExpense?.date;
      const monthStr = expDate ? expDate.substring(0, 7) : null;

      // Bump meta/syncVersion for real-time synchronization across all devices & roles
      try {
        this._suppressNextOwnExpensesVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          expensesVersion: increment(1),
          lastChangedExpenseId: expenseId,
          lastChangedExpenseAction: 'deleted',
          lastChangedExpenseDate: expDate || '',
          lastChangedExpenseMonth: monthStr || '',
          recentChangedExpenses: arrayUnion({
            id: expenseId,
            action: 'deleted',
            date: expDate || '',
            month: monthStr || '',
            ts: Date.now()
          })
        }, { merge: true }), 4500);
        if (typeof this._lastSeenExpensesVersion === 'number') {
          this._lastSeenExpensesVersion++;
          try { idbCache.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment expensesVersion:', verErr);
      }

      await this._removeExpenseFromCaches(expenseId, { expDate, monthStr });
      return true;
    } catch (err) {
      // Offline safety net (phase 3: money): queue the delete, hide locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'expense-delete', docId: expenseId, input: {}, userName: '' });
          const offDate = (targetExpense && targetExpense.date) || null;
          await this._removeExpenseFromCaches(expenseId, { expDate: offDate, monthStr: offDate ? offDate.substring(0, 7) : null });
          return { deleted: true, id: expenseId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore deleteExpense error:', err);
      throw new Error('فشل حذف المصروف.');
    }
  }


  // ================= Expenses Real-Time Delta Sync =================
  async _handleExpensesSyncPulse(data) {
    const currentVersion = (data && typeof data.expensesVersion === 'number') ? data.expensesVersion : 0;

    // 1. Skip the writer's own echo (already patched synchronously in-memory)
    if (this._suppressNextOwnExpensesVersionEvent) {
      this._suppressNextOwnExpensesVersionEvent = false;
      this._lastSeenExpensesVersion = currentVersion;
      try { idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}
      return;
    }

    if (!this._expensesPulseInitialized) {
      this._expensesPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_expenses_cached_version');
      } catch (_) {}

      this._lastSeenExpensesVersion = currentVersion;

      // If local version matches current remote version, we are already synchronized! (0 reads)
      if (localVersion === currentVersion && currentVersion > 0) {
        return;
      }

      // If sequential version difference (+1) while asleep, do single doc delta-fetch (1 read)!
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1) {
        const action = data ? data.lastChangedExpenseAction : null;
        const targetId = data ? data.lastChangedExpenseId : null;
        const targetDate = data ? data.lastChangedExpenseDate : null;
        const targetMonth = data ? data.lastChangedExpenseMonth : null;
        if (targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
          await this._applyExpenseDelta(action, targetId, targetDate, targetMonth, currentVersion);
          return;
        }
      }

      // Missed small batch (2 to 10 expenses while app was asleep)?
      if (Array.isArray(data?.recentChangedExpenses) && typeof localVersion === 'number' && currentVersion > localVersion && currentVersion <= localVersion + 10) {
        const versionJump = currentVersion - localVersion;
        const recentList = data.recentChangedExpenses.slice(-Math.max(versionJump, 10));
        for (const item of recentList) {
          if (item && item.id) {
            await this._applyExpenseDelta(item.action, item.id, item.date, item.month, currentVersion, null, false);
          }
        }
        try { await idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}
        this._dispatchExpensesChange({ action: 'batch', version: currentVersion });
        return;
      }

      // Gap > 10 or missing localVersion: purge stale IndexedDB & memory caches so fresh expenses load cleanly!
      if (localVersion !== currentVersion) {
        this._expensesByDateCache.clear();
        this._expensesCache = null;
        try {
          await idbCache.removeByPrefix('ascpt_cached_expenses_');
          await idbCache.set('ascpt_expenses_cached_version', currentVersion);
        } catch (_) {}
        this._dispatchExpensesChange({ action: 'reload', version: currentVersion });
      }
      return;
    }

    // Subsequent Live Version Events:
    if (typeof this._lastSeenExpensesVersion === 'number' && currentVersion <= this._lastSeenExpensesVersion) {
      return;
    }

    const prevVersion = this._lastSeenExpensesVersion;
    const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);
    const versionJump = (typeof prevVersion === 'number' && currentVersion > prevVersion) ? (currentVersion - prevVersion) : 0;

    const action = data ? data.lastChangedExpenseAction : null;
    const targetId = data ? data.lastChangedExpenseId : null;
    const targetDate = data ? data.lastChangedExpenseDate : null;
    const targetMonth = data ? data.lastChangedExpenseMonth : null;

    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
      await this._applyExpenseDelta(action, targetId, targetDate, targetMonth, currentVersion);
      return;
    }

    if (Array.isArray(data?.recentChangedExpenses) && versionJump > 1 && versionJump <= 10) {
      const recentList = data.recentChangedExpenses.slice(-Math.max(versionJump, 10));
      for (const item of recentList) {
        if (item && item.id) {
          await this._applyExpenseDelta(item.action, item.id, item.date, item.month, currentVersion, null, false);
        }
      }
      this._lastSeenExpensesVersion = currentVersion;
      try { await idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}
      this._dispatchExpensesChange({ action: 'batch', version: currentVersion });
      return;
    }

    // Gap / unknown: Invalidate both in-memory and IndexedDB caches to allow on-demand fresh queries
    this._expensesByDateCache.clear();
    this._expensesCache = null;
    this._lastSeenExpensesVersion = currentVersion;
    try {
      await idbCache.removeByPrefix('ascpt_cached_expenses_');
      await idbCache.set('ascpt_expenses_cached_version', currentVersion);
    } catch (_) {}
    this._dispatchExpensesChange({ action: 'reload', version: currentVersion });
  }

  subscribeToExpensesSync(callback) {
    if (!this.isCloud) return () => {};
    if (!this._expensesListeners) {
      this._expensesListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._expensesListeners.add(callback);
    }

    this._ensureSyncBusStarted();

    return () => {
      if (this._expensesListeners) {
        this._expensesListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  async _applyExpenseDelta(action, targetId, targetDate, targetMonth, currentVersion, fullDoc = null, notify = true) {
    const now = Date.now();
    this._lastSeenExpensesVersion = currentVersion;
    try { idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}

    if (action === 'deleted') {
      // 0 READS: Remove from caches & IDB
      if (targetDate && this._expensesByDateCache.has(targetDate)) {
        const dayEntry = this._expensesByDateCache.get(targetDate);
        const dayList = (dayEntry.data || []).filter(e => e.id !== targetId);
        this._expensesByDateCache.set(targetDate, { data: dayList, time: now });
        try { idbCache.set('ascpt_cached_expenses_' + targetDate, dayList); } catch (_) {}
      } else if (targetDate) {
        try {
          const idbDay = await idbCache.get('ascpt_cached_expenses_' + targetDate);
          if (Array.isArray(idbDay)) {
            const filtered = idbDay.filter(e => e.id !== targetId);
            idbCache.set('ascpt_cached_expenses_' + targetDate, filtered);
          }
        } catch (_) {}
      }

      if (targetMonth && this._expensesByDateCache.has(targetMonth)) {
        const monthEntry = this._expensesByDateCache.get(targetMonth);
        const monthList = (monthEntry.data || []).filter(e => e.id !== targetId);
        this._expensesByDateCache.set(targetMonth, { data: monthList, time: now });
        try { idbCache.set('ascpt_cached_expenses_' + targetMonth, monthList); } catch (_) {}
      } else if (targetMonth) {
        try {
          const idbMonth = await idbCache.get('ascpt_cached_expenses_' + targetMonth);
          if (Array.isArray(idbMonth)) {
            const filtered = idbMonth.filter(e => e.id !== targetId);
            idbCache.set('ascpt_cached_expenses_' + targetMonth, filtered);
          }
        } catch (_) {}
      } else {
        for (const [key, entry] of this._expensesByDateCache.entries()) {
          const filtered = (entry.data || []).filter(e => e.id !== targetId);
          this._expensesByDateCache.set(key, { data: filtered, time: now });
        }
      }

      if (this._expensesCache) {
        this._expensesCache = this._expensesCache.filter(e => e.id !== targetId);
      }

      if (notify) {
        this._dispatchExpensesChange({ action: 'deleted', id: targetId, date: targetDate, month: targetMonth, version: currentVersion });
      }
      return;
    }

    // Created or Updated:
    let docData = fullDoc;
    if (!docData) {
      try {
        const snap = await getDoc(doc(firestoreDb, 'expenses', targetId));
        if (snap.exists()) {
          docData = { id: snap.id, ...snap.data() };
        } else {
          return this._applyExpenseDelta('deleted', targetId, targetDate, targetMonth, currentVersion, null, notify);
        }
      } catch (err) {
        console.warn('subscribeToExpensesSync delta-fetch notice:', err);
        return;
      }
    }

    const expDate = docData.date || targetDate;
    const expMonth = expDate ? expDate.substring(0, 7) : targetMonth;

    // Patch day cache
    if (expDate && this._expensesByDateCache.has(expDate)) {
      const dayEntry = this._expensesByDateCache.get(expDate);
      const dayList = [...(dayEntry.data || [])];
      const idx = dayList.findIndex(e => e.id === targetId);
      if (idx !== -1) dayList[idx] = { ...dayList[idx], ...docData };
      else dayList.unshift(docData);
      this._expensesByDateCache.set(expDate, { data: dayList, time: now });
      try { idbCache.set('ascpt_cached_expenses_' + expDate, dayList); } catch (_) {}
    } else if (expDate) {
      try {
        const idbDay = await idbCache.get('ascpt_cached_expenses_' + expDate);
        if (Array.isArray(idbDay)) {
          const idx = idbDay.findIndex(e => e.id === targetId);
          if (idx !== -1) idbDay[idx] = { ...idbDay[idx], ...docData };
          else idbDay.unshift(docData);
          idbCache.set('ascpt_cached_expenses_' + expDate, idbDay);
        }
      } catch (_) {}
    }

    // Patch month cache
    if (expMonth && this._expensesByDateCache.has(expMonth)) {
      const monthEntry = this._expensesByDateCache.get(expMonth);
      const monthList = [...(monthEntry.data || [])];
      const idx = monthList.findIndex(e => e.id === targetId);
      if (idx !== -1) monthList[idx] = { ...monthList[idx], ...docData };
      else monthList.unshift(docData);
      this._expensesByDateCache.set(expMonth, { data: monthList, time: now });
      try { idbCache.set('ascpt_cached_expenses_' + expMonth, monthList); } catch (_) {}
    } else if (expMonth) {
      try {
        const idbMonth = await idbCache.get('ascpt_cached_expenses_' + expMonth);
        if (Array.isArray(idbMonth)) {
          const idx = idbMonth.findIndex(e => e.id === targetId);
          if (idx !== -1) idbMonth[idx] = { ...idbMonth[idx], ...docData };
          else idbMonth.unshift(docData);
          idbCache.set('ascpt_cached_expenses_' + expMonth, idbMonth);
        }
      } catch (_) {}
    }

    if (this._expensesCache) {
      const idx = this._expensesCache.findIndex(e => e.id === targetId);
      if (idx !== -1) this._expensesCache[idx] = { ...this._expensesCache[idx], ...docData };
      else this._expensesCache.unshift(docData);
    }

    if (notify) {
      this._dispatchExpensesChange({ action, expense: docData, id: targetId, date: expDate, month: expMonth, version: currentVersion });
    }
  }

  _dispatchExpensesChange(payload) {
    if (this._expensesListeners) {
      this._expensesListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(payload);
        } catch (cbErr) {
          console.warn('Expenses sync callback notice:', cbErr);
        }
      });
    }
  }

}
