// ========================================================
// ASCPT - Database Sessions Management & Sync Module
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
  orderBy,
  where,
  writeBatch,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import {
  isOfflineNow,
  enqueueOfflineSession,
  enqueueOp,
  peekOfflineQueue,
  removeOfflineOp,
  getOfflineQueueCount,
  noteOfflineReplayFailure,
  withOfflineStallGuard,
  buildReplayInput,
  shouldQueueOffline,
  recordReplayResult
} from './offline-queue.js';
import { idbCache, cleanFirestoreData, getLocalTodayDateStr } from './db.js';
import {
  cleanDoctorName,
  formatDoctorName,
  getLocalDateStr,
  isDoctorMatch,
  toArabicDigits,
  toISODate
} from './utils.js';

export class DbSessionsManager {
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

  logAudit(action, desc, user) {
    return this.db.logAudit(action, desc, user);
  }

  getDoctorsList(forceRefresh) {
    return this.db.getDoctorsList(forceRefresh);
  }

  getPatients(forceRefresh) {
    return this.db.getPatients(forceRefresh);
  }

  get _patientsCache() {
    return this.db._patientsCache;
  }

  get _sessionsCache() {
    return this.db._sessionsCache;
  }
  set _sessionsCache(val) {
    this.db._sessionsCache = val;
  }

  get _sessionsLastFetch() {
    return this.db._sessionsLastFetch;
  }
  set _sessionsLastFetch(val) {
    this.db._sessionsLastFetch = val;
  }

  get _sessionsByDateCache() {
    return this.db._sessionsByDateCache;
  }
  set _sessionsByDateCache(val) {
    this.db._sessionsByDateCache = val;
  }

  get _sessionsByPatientCache() {
    return this.db._sessionsByPatientCache;
  }
  set _sessionsByPatientCache(val) {
    this.db._sessionsByPatientCache = val;
  }

  get _sessionsByDoctorCache() {
    return this.db._sessionsByDoctorCache;
  }
  set _sessionsByDoctorCache(val) {
    this.db._sessionsByDoctorCache = val;
  }

  get _sessionsListeners() {
    return this.db._sessionsListeners;
  }
  set _sessionsListeners(val) {
    this.db._sessionsListeners = val;
  }

  get _sessionsPulseInitialized() {
    return this.db._sessionsPulseInitialized;
  }
  set _sessionsPulseInitialized(val) {
    this.db._sessionsPulseInitialized = val;
  }

  get _sessionsUnsubscribe() {
    return this.db._sessionsUnsubscribe;
  }
  set _sessionsUnsubscribe(val) {
    this.db._sessionsUnsubscribe = val;
  }

  get _sessionDocCache() {
    return this.db._sessionDocCache;
  }
  set _sessionDocCache(val) {
    this.db._sessionDocCache = val;
  }

  get _homeVisitsCache() {
    return this.db._homeVisitsCache;
  }
  set _homeVisitsCache(val) {
    this.db._homeVisitsCache = val;
  }

  get _homeVisitsLastFetch() {
    return this.db._homeVisitsLastFetch;
  }
  set _homeVisitsLastFetch(val) {
    this.db._homeVisitsLastFetch = val;
  }

  get _homeVisitsByMonthCache() {
    return this.db._homeVisitsByMonthCache;
  }
  set _homeVisitsByMonthCache(val) {
    this.db._homeVisitsByMonthCache = val;
  }

  get _lastSeenSessionsVersion() {
    return this.db._lastSeenSessionsVersion;
  }
  set _lastSeenSessionsVersion(val) {
    this.db._lastSeenSessionsVersion = val;
  }

  get _suppressNextOwnSessionsVersionEvent() {
    return this.db._suppressNextOwnSessionsVersionEvent;
  }
  set _suppressNextOwnSessionsVersionEvent(val) {
    this.db._suppressNextOwnSessionsVersionEvent = val;
  }

  // ================= 2. Sessions Management (Zero-Cost Scoped Architecture) =================
  _normalizeSessionRecord(s) {
    if (!s || typeof s !== 'object') return s;
    if (s.date && typeof s.date === 'string') {
      const norm = toISODate(s.date);
      if (norm && norm !== s.date) {
        const healed = { ...s, date: norm };
        if (healed.id && this.isCloud) {
          try {
            setDoc(doc(firestoreDb, 'sessions', healed.id), { date: norm }, { merge: true }).catch(() => {});
          } catch (_) {}
        }
        return healed;
      }
    }
    return s;
  }

  _buildLegacyDateVariants(isoDate) {
    if (!isoDate || isoDate.length !== 10) return [];
    const parts = isoDate.split('-');
    if (parts.length !== 3) return [];
    const [y, m, d] = parts;
    const dNoZero = String( parseInt(d, 10) );
    const mNoZero = String( parseInt(m, 10) );
    const dmyDash = `${d}-${m}-${y}`;
    const dmySlash = `${d}/${m}/${y}`;
    const ymdSlash = `${y}/${m}/${d}`;
    const dmySlashShort = `${dNoZero}/${mNoZero}/${y}`;
    const dmyDashShort = `${dNoZero}-${mNoZero}-${y}`;
    const raw = [
      dmyDash,
      dmySlash,
      ymdSlash,
      dmySlashShort,
      dmyDashShort,
      toArabicDigits(isoDate),
      toArabicDigits(dmyDash),
      toArabicDigits(dmySlash),
      toArabicDigits(ymdSlash)
    ];
    return [...new Set(raw.filter(v => v && v !== isoDate))];
  }

  async getSessions(filterDate = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();
    if (filterDate && typeof filterDate === 'string') {
      filterDate = toISODate(filterDate) || filterDate.trim();
    }

    // 1. Specific Day Scoped Query (e.g. today 'YYYY-MM-DD') -> Reads only that single day's docs (~20 docs vs 2,000)!
    if (filterDate && filterDate.length === 10) {
      const cached = this._sessionsByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      const todayStr = getLocalDateStr();
      const isToday = (filterDate === todayStr);
      const monthKey = filterDate.substring(0, 7);

      // Zero-Cost: If parent month is already cached in memory, extract day sessions with 0 reads!
      // Safeguard: Never assume a cached month is complete for today or if list is empty — query Firestore directly
      if (!isToday && !forceRefresh && this._sessionsByDateCache && this._sessionsByDateCache.has(monthKey)) {
        const monthCached = this._sessionsByDateCache.get(monthKey);
        if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
          const list = (monthCached.data || []).filter(s => (toISODate(s.date) || s.date) === filterDate);
          if (list.length > 0) {
            const sorted = this._filterAndSortSessions(list, filterDate);
            this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
            return [...sorted];
          }
        }
      }

      // Check persistent IndexedDB disk cache for past days only (past days are historical and never change).
      // For today, clinic operations are live — do not let a partial disk snapshot hide new sessions!
      if (!isToday && !forceRefresh) {
        try {
          const idbData = await idbCache.get('ascpt_sessions_date_' + filterDate);
          if (Array.isArray(idbData) && idbData.length > 0) {
            const sorted = this._filterAndSortSessions(idbData, filterDate);
            this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
            sorted.forEach(s => this._sessionDocCache.set(s.id, s));
            return [...sorted];
          }
        } catch (_) {}
      }

      // Zero-Cost: If parent month is cached in persistent IndexedDB, extract day sessions with 0 reads!
      if (!isToday && !forceRefresh) {
        try {
          const idbMonthData = await idbCache.get('ascpt_sessions_month_' + monthKey);
          if (Array.isArray(idbMonthData) && idbMonthData.length > 0) {
            const list = idbMonthData.filter(s => (toISODate(s.date) || s.date) === filterDate);
            // Safeguard: Never assume a cached month is complete for today or if list is empty — query Firestore directly
            if (list.length > 0 && filterDate !== todayStr) {
              this._sessionsByDateCache.set(monthKey, { data: idbMonthData, time: now });
              const sorted = this._filterAndSortSessions(list, filterDate);
              this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
              sorted.forEach(s => this._sessionDocCache.set(s.id, s));
              try { await idbCache.set('ascpt_sessions_date_' + filterDate, sorted); } catch (_) {}
              return [...sorted];
            }
          }
        } catch (_) {}
      }

      if (isOfflineNow()) {
        // Offline: serve memory (any age) then disk (any age, today included) — never stall.
        const memDay = this._sessionsByDateCache.get(filterDate);
        if (memDay && Array.isArray(memDay.data)) return [...memDay.data];
        try {
          const offDay = await idbCache.get('ascpt_sessions_date_' + filterDate);
          if (Array.isArray(offDay)) {
            const sortedOff = this._filterAndSortSessions(offDay, filterDate);
            this._sessionsByDateCache.set(filterDate, { data: sortedOff, time: Date.now() });
            sortedOff.forEach(s => { if (s && s.id) this._sessionDocCache.set(s.id, s); });
            return [...sortedOff];
          }
        } catch (_) {}
      }
      return this._runInflight('getSessions_' + filterDate + '_' + Boolean(forceRefresh), async () => {
        try {
          const q = query(
            collection(firestoreDb, 'sessions'),
            where('date', '==', filterDate)
          );
          const snap = await getDocs(q);
          const docsMap = new Map();
          snap.docs.forEach(d => docsMap.set(d.id, { ...d.data(), id: d.id }));

          // Self-heal any sessions saved with non-ISO slash/reversed/Arabic date strings for this date
          if (!this._healedDatesSet) this._healedDatesSet = new Set();
          if (!this._healedDatesSet.has(filterDate) || forceRefresh) {
            this._healedDatesSet.add(filterDate);
            const variants = this._buildLegacyDateVariants(filterDate);
            if (variants.length > 0) {
              try {
                const qVar = query(
                  collection(firestoreDb, 'sessions'),
                  where('date', 'in', variants)
                );
                const snapVar = await getDocs(qVar);
                snapVar.docs.forEach(d => {
                  if (!docsMap.has(d.id)) {
                    docsMap.set(d.id, this._normalizeSessionRecord({ ...d.data(), id: d.id }));
                  }
                });
              } catch (_) {}
            }
          }

          const list = Array.from(docsMap.values());
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: Date.now() });
          sorted.forEach(s => this._sessionDocCache.set(s.id, s));
          try {
            await idbCache.set('ascpt_sessions_date_' + filterDate, sorted);
          } catch (_) {}

          // Keep parent month cache synchronized with fresh day results so Monthly Report & Doctor Accounts stay accurate
          if (sorted.length > 0 && this._sessionsByDateCache && this._sessionsByDateCache.has(monthKey)) {
            const mEntry = this._sessionsByDateCache.get(monthKey);
            if (mEntry && Array.isArray(mEntry.data)) {
              const otherDays = mEntry.data.filter(s => (toISODate(s.date) || s.date) !== filterDate);
              mEntry.data = this._filterAndSortSessions([...otherDays, ...sorted], monthKey);
              mEntry.time = Date.now();
              try { idbCache.set('ascpt_sessions_month_' + monthKey, mEntry.data); } catch (_) {}
            }
          }

          return [...sorted];
        } catch (err) {
          if (cached) return [...cached.data];
          console.error('Firestore getSessions by date error:', err);
          throw new Error('تعذر جلب جلسات اليوم المحدد من قاعدة البيانات.');
        }
      });
    }

    // 2. Specific Month Scoped Query (e.g. 'YYYY-MM') -> Reads only that month's docs
    if (filterDate && filterDate.length === 7) {
      const todayStr = getLocalDateStr();
      const isCurrentMonth = (filterDate === todayStr.substring(0, 7));

      const cached = this._sessionsByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
        if (isCurrentMonth && this._sessionsByDateCache.has(todayStr)) {
          const todayData = this._sessionsByDateCache.get(todayStr)?.data || [];
          if (todayData.length > 0) {
            const otherDays = (cached.data || []).filter(s => (toISODate(s.date) || s.date) !== todayStr);
            cached.data = this._filterAndSortSessions([...otherDays, ...todayData], filterDate);
          }
        }
        return [...cached.data];
      }

      // Check persistent IndexedDB disk cache for month (0 Firestore reads across tab/device reloads)
      if (!forceRefresh) {
        try {
          const idbMonthData = await idbCache.get('ascpt_sessions_month_' + filterDate);
          if (Array.isArray(idbMonthData) && idbMonthData.length > 0) {
            let combined = idbMonthData;
            if (isCurrentMonth) {
              try {
                const todaySessions = await this.getSessions(todayStr, false);
                const otherDays = idbMonthData.filter(s => (toISODate(s.date) || s.date) !== todayStr);
                combined = [...otherDays, ...(todaySessions || [])];
              } catch (_) {}
            }
            const sorted = this._filterAndSortSessions(combined, filterDate);
            this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
            sorted.forEach(s => this._sessionDocCache.set(s.id, s));
            if (isCurrentMonth) {
              try { idbCache.set('ascpt_sessions_month_' + filterDate, sorted); } catch (_) {}
            }
            return [...sorted];
          }
        } catch (_) {}
      }

      return this._runInflight('getSessions_' + filterDate + '_' + Boolean(forceRefresh), async () => {
        try {
          const q = query(
            collection(firestoreDb, 'sessions'),
            where('date', '>=', filterDate + '-01'),
            where('date', '<=', filterDate + '-31')
          );
          const snap = await getDocs(q);
          let list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
          if (list.length === 0 && !isCurrentMonth) {
            try {
              const all = await this.getSessions(null, forceRefresh);
              const fallbackFiltered = this._filterAndSortSessions(all, filterDate);
              if (fallbackFiltered.length > 0) {
                list = fallbackFiltered;
              }
            } catch (_) {}
          }
          if (isCurrentMonth) {
            try {
              const todaySessions = await this.getSessions(todayStr, forceRefresh);
              if (Array.isArray(todaySessions) && todaySessions.length > 0) {
                list = [...list, ...todaySessions];
              }
            } catch (_) {}
          }
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: Date.now() });
          sorted.forEach(s => this._sessionDocCache.set(s.id, s));
          try {
            await idbCache.set('ascpt_sessions_month_' + filterDate, sorted);
          } catch (_) {}
          return [...sorted];
        } catch (err) {
          if (cached) return [...cached.data];
          console.error('Firestore getSessions by month error:', err);
          throw new Error('تعذر جلب جلسات الشهر المحدد من قاعدة البيانات.');
        }
      });
    }

    // 3. Unbounded / All Sessions Query (Only for full backup or export)
    if (!forceRefresh && this._sessionsCache && (now - this._sessionsLastFetch < this.CACHE_TTL)) {
      return this._filterAndSortSessions(this._sessionsCache, filterDate);
    }
    return this._runInflight('getSessions_all_' + Boolean(forceRefresh), async () => {
      try {
        const q = query(collection(firestoreDb, 'sessions'), orderBy('date', 'desc'));
        const snap = await getDocs(q);
        const sessions = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        this._sessionsCache = sessions;
        this._sessionsLastFetch = Date.now();
        sessions.forEach(s => this._sessionDocCache.set(s.id, s));
        return this._filterAndSortSessions(sessions, filterDate);
      } catch (err) {
        if (this._sessionsCache) {
          console.warn('Returning cached sessions due to network notice:', err.message);
          return this._filterAndSortSessions(this._sessionsCache, filterDate);
        }
        console.error('Firestore getSessions error:', err);
        throw new Error('تعذر جلب سجل الجلسات من قاعدة البيانات.');
      }
    });
  }

  // Targeted Doctor Sessions Query (Role Scoped Zero-Waste Architecture - Phase 3)
  async getSessionsForDoctor(docUid, docName = '', monthStr = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();
    if (monthStr && typeof monthStr === 'string') {
      monthStr = toISODate(monthStr) || monthStr.trim();
    }
    const todayStr = getLocalDateStr();
    const isCurrentMonth = Boolean(monthStr && monthStr === todayStr.substring(0, 7));
    const cacheKey = `doc_${docUid || docName}_${monthStr || 'all'}`;
    if (!this._sessionsByDoctorCache) this._sessionsByDoctorCache = new Map();
    if (forceRefresh) {
      this._sessionsByDoctorCache.delete(cacheKey);
      try {
        await idbCache.remove('ascpt_doc_sessions_' + cacheKey);
      } catch (_) {}
    }

    const cached = this._sessionsByDoctorCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
      if (isCurrentMonth && this._sessionsByDateCache.has(todayStr)) {
        const todayDocList = (this._sessionsByDateCache.get(todayStr)?.data || []).filter(s => isDoctorMatch(s, docUid, docName));
        if (todayDocList.length > 0) {
          const otherDays = (cached.data || []).filter(s => (toISODate(s.date) || s.date) !== todayStr);
          cached.data = this._filterAndSortSessions([...otherDays, ...todayDocList], null);
        }
      }
      return [...cached.data];
    }

    // Zero-Cost Check: If parent month is already cached in memory, filter locally in 0 reads!
    if (!forceRefresh && monthStr && this._sessionsByDateCache && this._sessionsByDateCache.has(monthStr)) {
      const monthCached = this._sessionsByDateCache.get(monthStr);
      if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
        let baseData = monthCached.data || [];
        if (isCurrentMonth && this._sessionsByDateCache.has(todayStr)) {
          const todayData = this._sessionsByDateCache.get(todayStr)?.data || [];
          const otherDays = baseData.filter(s => (toISODate(s.date) || s.date) !== todayStr);
          baseData = [...otherDays, ...todayData];
        }
        const list = this._filterAndSortSessions(baseData.filter(s => isDoctorMatch(s, docUid, docName)), null);
        this._sessionsByDoctorCache.set(cacheKey, { data: list, time: now });
        return [...list];
      }
    }

    // Zero-Cost Check: If parent month is in persistent IndexedDB, filter locally in 0 reads!
    // Parent month is authoritative and always supersedes any partial doctor slice.
    if (!forceRefresh && monthStr) {
      try {
        const idbMonthData = await idbCache.get('ascpt_sessions_month_' + monthStr);
        if (Array.isArray(idbMonthData) && idbMonthData.length > 0) {
          let combinedMonth = idbMonthData;
          if (isCurrentMonth) {
            try {
              const todaySessions = await this.getSessions(todayStr, false);
              const otherDays = idbMonthData.filter(s => (toISODate(s.date) || s.date) !== todayStr);
              combinedMonth = [...otherDays, ...(todaySessions || [])];
            } catch (_) {}
          }
          const list = combinedMonth.filter(s => isDoctorMatch(s, docUid, docName));
          const sorted = this._filterAndSortSessions(list, null);
          this._sessionsByDoctorCache.set(cacheKey, { data: sorted, time: now });
          sorted.forEach(s => this._sessionDocCache.set(s.id, s));
          try { await idbCache.set('ascpt_doc_sessions_' + cacheKey, sorted); } catch (_) {}
          return [...sorted];
        }
      } catch (_) {}
    }

    // Check persistent IndexedDB disk cache for doctor sessions
    if (!forceRefresh) {
      try {
        const idbDocSessions = await idbCache.get('ascpt_doc_sessions_' + cacheKey);
        if (Array.isArray(idbDocSessions) && idbDocSessions.length > 0) {
          let list = idbDocSessions;
          if (isCurrentMonth) {
            // For the current month, merge fresh today's sessions so live activity is never hidden by disk cache
            try {
              const todaySessions = await this.getSessions(todayStr, false);
              const todayDocList = (todaySessions || []).filter(s => isDoctorMatch(s, docUid, docName));
              const otherDays = idbDocSessions.filter(s => (toISODate(s.date) || s.date) !== todayStr);
              list = this._filterAndSortSessions([...otherDays, ...todayDocList], null);
            } catch (_) {}
          }
          this._sessionsByDoctorCache.set(cacheKey, { data: list, time: now });
          list.forEach(s => this._sessionDocCache.set(s.id, s));
          return [...list];
        }
      } catch (_) {}
    }

    return this._runInflight('getSessionsForDoctor_' + cacheKey + '_' + Boolean(forceRefresh), async () => {
      try {
        const sessionsMap = new Map();
        if (docUid) {
          try {
            const q = query(
              collection(firestoreDb, 'sessions'),
              where('doctorUid', '==', docUid)
            );
            const snap = await getDocs(q);
            snap.docs.forEach(d => sessionsMap.set(d.id, { ...d.data(), id: d.id }));
          } catch (e) {
            console.warn('getSessionsForDoctor doctorUid query notice:', e.message);
          }

          try {
            const qExam = query(
              collection(firestoreDb, 'sessions'),
              where('examiningDoctorUid', '==', docUid)
            );
            const snapExam = await getDocs(qExam);
            snapExam.docs.forEach(d => sessionsMap.set(d.id, { ...d.data(), id: d.id }));
          } catch (_) {}
        }

        if (docName) {
          try {
            const qDoc = query(
              collection(firestoreDb, 'sessions'),
              where('doctor', '==', docName)
            );
            const snapDoc = await getDocs(qDoc);
            snapDoc.docs.forEach(d => sessionsMap.set(d.id, { ...d.data(), id: d.id }));
          } catch (_) {}

          const cleanDoc = cleanDoctorName(docName);
          const fmtDoc = formatDoctorName(docName);
          const rawVariants = [
            cleanDoc,
            fmtDoc,
            'د. ' + cleanDoc,
            'دكتورة ' + cleanDoc,
            'دكتوره ' + cleanDoc,
            'د/ ' + cleanDoc,
            'دكتورة/ ' + cleanDoc,
            'دكتوره/ ' + cleanDoc,
            'الدكتورة ' + cleanDoc,
            'الدكتوره ' + cleanDoc,
            'الدكتورة/ ' + cleanDoc,
            'الدكتوره/ ' + cleanDoc
          ];
          const tokens = cleanDoc.split(/\s+/).filter(Boolean);
          if (tokens.length > 1) {
            const firstName = tokens[0];
            rawVariants.push(
              firstName,
              'د. ' + firstName,
              'دكتورة ' + firstName,
              'دكتوره ' + firstName,
              'د/ ' + firstName,
              'الدكتورة ' + firstName,
              'الدكتوره ' + firstName
            );
          }
          if (cleanDoc.includes('ة')) {
            const h = cleanDoc.replace(/ة/g, 'ه');
            rawVariants.push(h, 'د. ' + h, 'دكتورة ' + h, 'دكتوره ' + h, 'د/ ' + h);
          } else if (cleanDoc.includes('ه')) {
            const t = cleanDoc.replace(/ه/g, 'ة');
            rawVariants.push(t, 'د. ' + t, 'دكتورة ' + t, 'دكتوره ' + t, 'د/ ' + t);
          }
          const variations = [...new Set(rawVariants.filter(v => v && v !== docName))];
          for (const vName of variations) {
            try {
              const qVar = query(
                collection(firestoreDb, 'sessions'),
                where('doctor', '==', vName)
              );
              const snapVar = await getDocs(qVar);
              snapVar.docs.forEach(d => sessionsMap.set(d.id, { ...d.data(), id: d.id }));
            } catch (_) {}
          }
        }

        let list = Array.from(sessionsMap.values());
        if (list.length === 0 && monthStr) {
          try {
            const allMonth = await this.getSessions(monthStr, forceRefresh);
            list = (allMonth || []).filter(s => isDoctorMatch(s, docUid, docName));
          } catch (_) {}
        }

        list = list.map(s => this._normalizeSessionRecord(s));
        if (monthStr) {
          list = list.filter(s => {
            const d = toISODate(s.date) || s.date || '';
            return d.startsWith(monthStr);
          });
        }

        // Name-variant queries above are intentionally kept for historical
        // sessions, but every result must pass the same doctor attribution
        // rule before it reaches the dashboard.
        list = list.filter(s => isDoctorMatch(s, docUid, docName));

        const sorted = this._filterAndSortSessions(list, null);
        this._sessionsByDoctorCache.set(cacheKey, { data: sorted, time: Date.now(), day: todayStr });
        sorted.forEach(s => this._sessionDocCache.set(s.id, s));
        try {
          await idbCache.set('ascpt_doc_sessions_' + cacheKey, sorted);
          await idbCache.set('ascpt_doc_sessions_day_' + cacheKey, todayStr);
        } catch (_) {}
        return [...sorted];
      } catch (err) {
        if (cached) return [...cached.data];
        console.warn('getSessionsForDoctor query notice:', err.message);
        const all = await this.getSessions(monthStr, forceRefresh);
        return (all || []).filter(s => isDoctorMatch(s, docUid, docName));
      }
    });
  }

  // Targeted Single Patient Sessions Lookup (Zero-Cost for Clinical Sheet & Retroactive Healing)
  async getSessionsForPatient(patientId, forceRefresh = false, fallbackPatientName = null) {
    if (!patientId && !fallbackPatientName) return [];
    this.ensureConnected();
    const now = Date.now();
    const cacheKey = patientId || ('name_' + fallbackPatientName);
    const cached = this._sessionsByPatientCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
      return [...cached.data];
    }
    if (!forceRefresh && patientId) {
      try {
        const idbEntry = await idbCache.get('ascpt_patient_sessions_' + patientId);
        const idbList = Array.isArray(idbEntry) ? idbEntry : idbEntry?.data;
        const idbTime = Array.isArray(idbEntry) ? null : idbEntry?.time;
        const isFresh = idbTime && (now - idbTime < this.CACHE_TTL);
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

        if (Array.isArray(idbList) && (isFresh || isOffline)) {
          this._sessionsByPatientCache.set(cacheKey, { data: idbList, time: idbTime || now });
          idbList.forEach(s => this._sessionDocCache.set(s.id, s));
          return [...idbList];
        }
      } catch (_) {}
    }
    if (isOfflineNow()) {
      // Offline: serve the best-available snapshot immediately, never stall on the network.
      if (cached && Array.isArray(cached.data)) return [...cached.data];
      try {
        const offIdb = await idbCache.get('ascpt_patient_sessions_' + patientId);
        const offList = Array.isArray(offIdb) ? offIdb : offIdb?.data;
        if (Array.isArray(offList)) {
          this._sessionsByPatientCache.set(cacheKey, { data: offList, time: offList?.time || now });
          offList.forEach(s => { if (s && s.id) this._sessionDocCache.set(s.id, s); });
          return [...offList];
        }
      } catch (_) {}
      if (this._sessionDocCache && this._sessionDocCache.size > 0) {
        const mine = [];
        for (const sDoc of this._sessionDocCache.values()) {
          if (!sDoc) continue;
          const matchPid = patientId && (sDoc.patientId === patientId || String(sDoc.patientId) === String(patientId));
          const matchPname = fallbackPatientName && sDoc.patientName && sDoc.patientName.trim() === String(fallbackPatientName).trim();
          if (matchPid || matchPname) mine.push({ ...sDoc });
        }
        if (mine.length > 0) return mine;
      }
      return [];
    }
    try {
      const docsMap = new Map();

      // 1. Primary Query: Match by patientId (Exact match)
      if (patientId) {
        const q = query(
          collection(firestoreDb, 'sessions'),
          where('patientId', '==', patientId)
        );
        const snap = await getDocs(q);
        snap.docs.forEach(d => docsMap.set(d.id, { ...d.data(), id: d.id }));

        // 1b. Parity for numeric patientId if patientId is numeric string
        if (typeof patientId === 'string' && /^\d+$/.test(patientId.trim())) {
          try {
            const numVal = Number(patientId.trim());
            const qNum = query(
              collection(firestoreDb, 'sessions'),
              where('patientId', '==', numVal)
            );
            const snapNum = await getDocs(qNum);
            snapNum.docs.forEach(d => {
              if (!docsMap.has(d.id)) {
                docsMap.set(d.id, { ...d.data(), id: d.id });
              }
            });
          } catch (_) {}
        }
      }

      // 2. Retroactive Query: Match by patientName (fallback for historical sessions)
      let resolvedName = fallbackPatientName;
      if (!resolvedName && patientId && Array.isArray(this._patientsCache)) {
        resolvedName = this._patientsCache.find(p => p.id === patientId || String(p.id) === String(patientId))?.name;
      }
      if (resolvedName && typeof resolvedName === 'string' && resolvedName.trim().length > 0) {
        try {
          const qName = query(
            collection(firestoreDb, 'sessions'),
            where('patientName', '==', resolvedName.trim())
          );
          const snapName = await getDocs(qName);
          snapName.docs.forEach(d => {
            if (!docsMap.has(d.id)) {
              const item = { ...d.data(), id: d.id };
              // Self-healing: if historical session lacked patientId, link it
              if (patientId && (!item.patientId || String(item.patientId) !== String(patientId))) {
                item.patientId = patientId;
                try {
                  setDoc(doc(firestoreDb, 'sessions', d.id), { patientId }, { merge: true }).catch(() => {});
                } catch (_) {}
              }
              docsMap.set(d.id, item);
            }
          });
        } catch (_) {}
      }

      // 3. Sweep in-memory sessionDocCache for any recent unsaved or active local sessions
      if (this._sessionDocCache && this._sessionDocCache.size > 0) {
        for (const [sId, sDoc] of this._sessionDocCache.entries()) {
          if (sDoc && !docsMap.has(sId)) {
            const matchPid = patientId && (sDoc.patientId === patientId || String(sDoc.patientId) === String(patientId));
            const matchPname = resolvedName && sDoc.patientName && sDoc.patientName.trim() === resolvedName.trim();
            if (matchPid || matchPname) {
              docsMap.set(sId, { ...sDoc });
            }
          }
        }
      }

      const list = Array.from(docsMap.values());
      const sorted = this._filterAndSortSessions(list, null);
      this._sessionsByPatientCache.set(cacheKey, { data: sorted, time: now });
      if (patientId && cacheKey !== patientId) {
        this._sessionsByPatientCache.set(patientId, { data: sorted, time: now });
      }
      list.forEach(s => this._sessionDocCache.set(s.id, s));
      if (patientId) {
        try {
          await idbCache.set('ascpt_patient_sessions_' + patientId, { data: sorted, time: now });
        } catch (_) {}
      }
      return [...sorted];
    } catch (err) {
      if (cached) return [...cached.data];
      console.error('Firestore getSessionsForPatient error:', err);
      return [];
    }
  }

  // Targeted Date Range Query (Zero-Cost for Claims Calculation & Open-Ended Range Support)
  async getSessionsInRange(startDate, endDate, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();
    const sTrim = toISODate((startDate || '').trim()) || (startDate || '').trim();
    const eTrim = toISODate((endDate || '').trim()) || (endDate || '').trim();
    if (!sTrim && !eTrim) {
      return [];
    }

    const cacheKey = `range_${sTrim}_${eTrim}`;
    const cached = this._sessionsByDateCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
      return [...cached.data];
    }

    const todayStr = getLocalDateStr();
    const rangeIncludesToday = (!sTrim || sTrim <= todayStr) && (!eTrim || eTrim >= todayStr);

    // Zero-Cost: If range falls within an already-cached month, extract in 0 reads!
    if (sTrim && eTrim && sTrim.length >= 7 && eTrim.length >= 7 && sTrim.slice(0, 7) === eTrim.slice(0, 7)) {
      const monthKey = sTrim.slice(0, 7);
      const monthCached = this._sessionsByDateCache.get(monthKey);
      if (!forceRefresh && monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL) && (!rangeIncludesToday || this._sessionsByDateCache.has(todayStr))) {
        let baseData = monthCached.data || [];
        if (rangeIncludesToday && this._sessionsByDateCache.has(todayStr)) {
          const todayData = this._sessionsByDateCache.get(todayStr)?.data || [];
          const otherDays = baseData.filter(s => (toISODate(s.date) || s.date) !== todayStr);
          baseData = [...otherDays, ...todayData];
        }
        const list = baseData.filter(s => {
          const d = toISODate(s.date) || s.date;
          return d >= sTrim && d <= eTrim;
        });
        const sorted = this._filterAndSortSessions(list, null);
        this._sessionsByDateCache.set(cacheKey, { data: sorted, time: now });
        return [...sorted];
      }
    }

    try {
      let q;
      if (sTrim && eTrim) {
        q = query(
          collection(firestoreDb, 'sessions'),
          where('date', '>=', sTrim),
          where('date', '<=', eTrim)
        );
      } else if (sTrim) {
        q = query(
          collection(firestoreDb, 'sessions'),
          where('date', '>=', sTrim)
        );
      } else if (eTrim) {
        q = query(
          collection(firestoreDb, 'sessions'),
          where('date', '<=', eTrim)
        );
      }
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      const sorted = this._filterAndSortSessions(list, null);
      this._sessionsByDateCache.set(cacheKey, { data: sorted, time: now });
      list.forEach(s => this._sessionDocCache.set(s.id, s));
      return [...sorted];
    } catch (err) {
      if (cached) return [...cached.data];
      console.error('Firestore getSessionsInRange error:', err);
      return [];
    }
  }

  // Dedicated Local-First Persistent Query for Home Visits (IndexedDB + In-Memory Cache, Zero-Cost)
  async getHomeVisits(forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Fast in-memory cache hit (Zero Firestore reads)
    if (!forceRefresh && this._homeVisitsCache && (now - this._homeVisitsLastFetch < this.CACHE_TTL)) {
      return [...this._homeVisitsCache];
    }

    // 2. Try IndexedDB persistent local cache (Zero Firestore reads)
    let cachedList = null;
    try {
      cachedList = await idbCache.get('ascpt_cached_home_visits');
    } catch (_) {}

    if (!forceRefresh && Array.isArray(cachedList) && cachedList.length > 0) {
      this._homeVisitsCache = cachedList;
      this._homeVisitsLastFetch = now;
      cachedList.forEach(s => this._sessionDocCache.set(s.id, s));
      return [...cachedList];
    }

    // 3. Fetch from Firestore if cache is empty or forceRefresh explicitly requested (with Inflight Dedup)
    return this._runInflight('getHomeVisits_' + Boolean(forceRefresh), async () => {
    try {
      const q = query(
        collection(firestoreDb, 'sessions'),
        where('isHomeVisit', '==', true)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      const sorted = this._filterAndSortSessions(list, null);
      this._homeVisitsCache = sorted;
      this._homeVisitsLastFetch = now;
      list.forEach(s => this._sessionDocCache.set(s.id, s));
      try {
        await idbCache.set('ascpt_cached_home_visits', sorted);
        await idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
      } catch (_) {}
      return [...sorted];
    } catch (err) {
      if (this._homeVisitsCache) return [...this._homeVisitsCache];
      console.error('Firestore getHomeVisits error:', err);
      return [];
    }
    });
  }

  invalidateDoctorSessionsCache(docUid = null, docName = null, monthStr = null) {
    if (this._sessionsByDoctorCache) {
      this._sessionsByDoctorCache.clear();
    }
    const curMonth = monthStr || getLocalDateStr().substring(0, 7);
    if (docUid) {
      try { idbCache.remove("ascpt_doc_sessions_doc_" + docUid + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_day_doc_" + docUid + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_doc_" + docUid + "_all"); } catch (_) {}
    }
    if (docName) {
      const cleanName = cleanDoctorName(docName);
      try { idbCache.remove("ascpt_doc_sessions_doc_" + docName + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_day_doc_" + docName + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_doc_" + cleanName + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_day_doc_" + cleanName + "_" + curMonth); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_doc_" + docName + "_all"); } catch (_) {}
      try { idbCache.remove("ascpt_doc_sessions_doc_" + cleanName + "_all"); } catch (_) {}
    }
    if (!docUid && !docName) {
      try { idbCache.removeByPrefix("ascpt_doc_sessions_"); } catch (_) {}
      try { idbCache.removeByPrefix("ascpt_doc_sessions_day_"); } catch (_) {}
    }
  }

  updateCachedDoctorSessions(cacheKey, data) {
    if (this._sessionsByDoctorCache) {
      this._sessionsByDoctorCache.set(cacheKey, { data: [...data], time: Date.now() });
    }
    try {
      idbCache.set('ascpt_doc_sessions_' + cacheKey, data);
    } catch (_) {}
  }

  // ================= Real-time Unified Sessions Delta Sync =================
  async _handleSessionsSyncPulse(data) {
    const currentVersion = (data && typeof data.sessionsVersion === 'number') ? data.sessionsVersion : 0;
    const sPatientId = data ? data.lastChangedSessionPatientId : null;
    const sPatientName = data ? data.lastChangedSessionPatientName : null;

    // 1. Skip writer's own echo for external fetches, but notify local listeners for UI consistency
    if (this._suppressNextOwnSessionsVersionEvent) {
      this._suppressNextOwnSessionsVersionEvent = false;
      this._lastSeenSessionsVersion = currentVersion;
      try { idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}
      this._dispatchSessionsChange({
        action: data?.lastChangedSessionAction || 'updated',
        sessionId: data?.lastChangedSessionId || null,
        month: data?.lastChangedSessionMonth || null,
        doctorUid: data?.lastChangedSessionDoctorUid || null,
        doctorName: data?.lastChangedSessionDoctorName || null,
        date: data?.lastChangedSessionDate || null,
        patientId: sPatientId,
        patientName: sPatientName,
        isHomeVisit: Boolean(data?.lastChangedSessionIsHomeVisit),
        version: currentVersion,
        isLocalEcho: true
      });
      return;
    }

    if (!this._sessionsPulseInitialized) {
      this._sessionsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_sessions_cached_version');
      } catch (_) {}

      this._lastSeenSessionsVersion = currentVersion;

      if (localVersion === currentVersion) {
        return;
      }
      // If localVersion is a valid number and only 1..10 versions behind, fall through to delta / recentChangedSessions
      // instead of blowing away the entire month cache! Only do a full retroactive_refresh if localVersion is missing
      // or the gap cannot be covered by delta sync.
      if (typeof localVersion === 'number' && currentVersion > localVersion && (currentVersion - localVersion) <= 10) {
        this._lastSeenSessionsVersion = localVersion;
      } else {
        try { idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}
        this.invalidateDoctorSessionsCache();
        if (this._sessionsByPatientCache) this._sessionsByPatientCache.clear();
        if (this._sessionsByDateCache) this._sessionsByDateCache.clear();
        this._sessionsCache = null;
        this._homeVisitsCache = null;
        this._homeVisitsLastFetch = 0;
        const curToday = getLocalDateStr();
        const curMonth = curToday.substring(0, 7);
        try {
          await Promise.allSettled([
            idbCache.remove('ascpt_sessions_date_' + curToday),
            idbCache.remove('ascpt_sessions_month_' + curMonth),
            idbCache.remove('ascpt_cached_home_visits'),
            idbCache.removeByPrefix('ascpt_sessions_date_'),
            idbCache.removeByPrefix('ascpt_sessions_month_'),
            idbCache.removeByPrefix('ascpt_doc_sessions_'),
            idbCache.removeByPrefix('ascpt_patient_sessions_')
          ]);
        } catch (_) {}
        this._dispatchSessionsChange({
          action: 'retroactive_refresh',
          version: currentVersion
        });
        return;
      }
    }

    if (this._lastSeenSessionsVersion === currentVersion) {
      return;
    }

    const prevVersion = this._lastSeenSessionsVersion;
    const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);
    const versionJump = (typeof prevVersion === 'number' && currentVersion > prevVersion)
      ? (currentVersion - prevVersion)
      : 0;

    this._lastSeenSessionsVersion = currentVersion;
    try { idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}

    const action = data ? data.lastChangedSessionAction : null;
    const targetId = data ? data.lastChangedSessionId : null;
    const sDate = data ? data.lastChangedSessionDate : null;
    const sMonth = data ? data.lastChangedSessionMonth : null;
    const sDocUid = data ? data.lastChangedSessionDoctorUid : null;
    const sDocName = data ? data.lastChangedSessionDoctorName : null;
    const isHomeVisit = Boolean(data?.lastChangedSessionIsHomeVisit);
    const doctorUids = Array.isArray(data?.lastChangedSessionDoctorUids) ? data.lastChangedSessionDoctorUids : [];
    const doctorNames = Array.isArray(data?.lastChangedSessionDoctorNames) ? data.lastChangedSessionDoctorNames : [];

    // 1. Exact sequential single-session delta (+1 version)
    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
      await this._applySessionDelta(action, targetId, sDate, sMonth, sDocUid, sDocName, isHomeVisit, currentVersion, null, true, sPatientId, sPatientName);
      return;
    }

    // 2. Small multi-session gap (2..10 changes while tab was backgrounded) covered by recentChangedSessions
    const recentList = Array.isArray(data?.recentChangedSessions) ? data.recentChangedSessions : [];
    if (versionJump > 1 && versionJump <= 10 && recentList.length >= versionJump && (action === 'created' || action === 'updated' || action === 'deleted')) {
      const slice = recentList.slice(-versionJump);
      const allValid = slice.every(item => item && item.id && (item.action === 'created' || item.action === 'updated' || item.action === 'deleted'));
      if (allValid) {
        const dedupedById = new Map();
        slice.forEach(item => dedupedById.set(item.id, item));
        for (const item of dedupedById.values()) {
          await this._applySessionDelta(
            item.action,
            item.id,
            item.date || null,
            item.month || null,
            item.doctorUid || null,
            item.doctorName || null,
            Boolean(item.isHomeVisit),
            currentVersion,
            null,
            true,
            item.patientId || null,
            item.patientName || null
          );
        }
        return;
      }
    }

    // 3. Gap (>1 missed versions without complete recentChangedSessions) / batch / reload:
    // Purge BOTH in-memory and IndexedDB session caches so no intermediate day/session is ever lost
    this.invalidateDoctorSessionsCache();
    if (this._sessionsByDateCache) this._sessionsByDateCache.clear();
    if (this._sessionsByDoctorCache) this._sessionsByDoctorCache.clear();
    if (this._sessionsByPatientCache) this._sessionsByPatientCache.clear();
    this._sessionsCache = null;
    this._homeVisitsCache = null;
    this._homeVisitsLastFetch = 0;
    try {
      await Promise.allSettled([
        idbCache.remove('ascpt_cached_home_visits'),
        idbCache.removeByPrefix('ascpt_sessions_date_'),
        idbCache.removeByPrefix('ascpt_sessions_month_'),
        idbCache.removeByPrefix('ascpt_doc_sessions_'),
        idbCache.removeByPrefix('ascpt_doc_sessions_day_'),
        idbCache.removeByPrefix('ascpt_patient_sessions_')
      ]);
    } catch (_) {}
    const effectiveAction = (versionJump > 1 && (action === 'created' || action === 'updated' || action === 'deleted' || !action))
      ? 'retroactive_refresh'
      : (action || 'reload');
    this._dispatchSessionsChange({
      action: effectiveAction,
      version: currentVersion,
      date: sDate,
      month: sMonth,
      doctorUid: sDocUid,
      doctorName: sDocName,
      doctorUids,
      doctorNames,
      patientId: sPatientId,
      patientName: sPatientName,
      isHomeVisit,
      homeVisitOnly: Boolean(data?.lastChangedSessionHomeVisitOnly)
    });
  }

  subscribeToSessionsSync(callback) {
    if (!this.isCloud) return () => {};
    if (!this._sessionsListeners) {
      this._sessionsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._sessionsListeners.add(callback);
    }

    this._ensureSyncBusStarted();

    return () => {
      if (this._sessionsListeners) {
        this._sessionsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  async _applySessionDelta(action, targetId, sDate, sMonth, sDocUid, sDocName, isHomeVisit, currentVersion, fullDoc = null, notify = true, sPatientId = null, sPatientName = null) {
    const now = Date.now();
    this._lastSeenSessionsVersion = currentVersion;
    try { await idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}

    if (action === 'deleted') {
      const cachedBeforeDel = this._sessionDocCache.get(targetId);
      const delPid = sPatientId || cachedBeforeDel?.patientId || null;
      const delPname = sPatientName || cachedBeforeDel?.patientName || null;

      // 0 READS: Remove from caches & IDB
      this._sessionDocCache.delete(targetId);

      // 1. Evict from day cache & IDB
      if (sDate && this._sessionsByDateCache.has(sDate)) {
        const dEntry = this._sessionsByDateCache.get(sDate);
        if (Array.isArray(dEntry.data)) {
          dEntry.data = dEntry.data.filter(s => s.id !== targetId);
          dEntry.time = now;
          try { await idbCache.set('ascpt_sessions_date_' + sDate, dEntry.data); } catch (_) {}
        }
      } else if (sDate) {
        try {
          const idbDay = await idbCache.get('ascpt_sessions_date_' + sDate);
          if (Array.isArray(idbDay)) {
            const filtered = idbDay.filter(s => s.id !== targetId);
            await idbCache.set('ascpt_sessions_date_' + sDate, filtered);
          }
        } catch (_) {}
      }

      // 2. Evict from month cache & IDB
      if (sMonth && this._sessionsByDateCache.has(sMonth)) {
        const mEntry = this._sessionsByDateCache.get(sMonth);
        if (Array.isArray(mEntry.data)) {
          mEntry.data = mEntry.data.filter(s => s.id !== targetId);
          mEntry.time = now;
          try { await idbCache.set('ascpt_sessions_month_' + sMonth, mEntry.data); } catch (_) {}
        }
      } else if (sMonth) {
        try {
          const idbMonth = await idbCache.get('ascpt_sessions_month_' + sMonth);
          if (Array.isArray(idbMonth)) {
            const filtered = idbMonth.filter(s => s.id !== targetId);
            await idbCache.set('ascpt_sessions_month_' + sMonth, filtered);
          }
        } catch (_) {}
      }

      // 3. Fallback: Sweep all cached date/month entries
      for (const [key, entry] of this._sessionsByDateCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => s.id === targetId)) {
          entry.data = entry.data.filter(s => s.id !== targetId);
          entry.time = now;
          if (key.length === 10) {
            try { await idbCache.set('ascpt_sessions_date_' + key, entry.data); } catch (_) {}
          } else if (key.length === 7) {
            try { await idbCache.set('ascpt_sessions_month_' + key, entry.data); } catch (_) {}
          }
        }
      }

      // 4. Evict from Home Visits cache & IDB
      if (this._homeVisitsCache) {
        this._homeVisitsCache = this._homeVisitsCache.filter(s => s.id !== targetId);
        try { await idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache); } catch (_) {}
      } else {
        try {
          const idbHV = await idbCache.get('ascpt_cached_home_visits');
          if (Array.isArray(idbHV) && idbHV.some(s => s.id === targetId)) {
            const filtered = idbHV.filter(s => s.id !== targetId);
            await idbCache.set('ascpt_cached_home_visits', filtered);
          }
        } catch (_) {}
      }

      // 5. Evict from Doctor caches & IDB
      if (this._sessionsByDoctorCache) {
        for (const [key, entry] of this._sessionsByDoctorCache.entries()) {
          if (Array.isArray(entry.data) && entry.data.some(s => s.id === targetId)) {
            entry.data = entry.data.filter(s => s.id !== targetId);
            entry.time = now;
            try { await idbCache.set('ascpt_doc_sessions_' + key, entry.data); } catch (_) {}
          }
        }
      }
      if (sDocUid) {
        try {
          const mKey = sMonth || 'all';
          const idbKey = 'doc_' + sDocUid + '_' + mKey;
          const idbData = await idbCache.get('ascpt_doc_sessions_' + idbKey);
          if (Array.isArray(idbData) && idbData.some(s => s.id === targetId)) {
            await idbCache.set('ascpt_doc_sessions_' + idbKey, idbData.filter(s => s.id !== targetId));
          }
        } catch (_) {}
      }
      if (sDocName) {
        try {
          const mKey = sMonth || 'all';
          const cleanN = cleanDoctorName(sDocName);
          const idbKey = 'doc_' + cleanN + '_' + mKey;
          const idbData = await idbCache.get('ascpt_doc_sessions_' + idbKey);
          if (Array.isArray(idbData) && idbData.some(s => s.id === targetId)) {
            await idbCache.set('ascpt_doc_sessions_' + idbKey, idbData.filter(s => s.id !== targetId));
          }
        } catch (_) {}
      }

      // 6. Evict from Patient caches & IDB
      if (delPid && this._sessionsByPatientCache.has(delPid)) {
        const pEntry = this._sessionsByPatientCache.get(delPid);
        if (Array.isArray(pEntry.data)) {
          pEntry.data = pEntry.data.filter(s => s.id !== targetId);
          pEntry.time = now;
          try { await idbCache.set('ascpt_patient_sessions_' + delPid, { data: pEntry.data, time: now }); } catch (_) {}
        }
      } else if (delPid) {
        try {
          const idbPEntry = await idbCache.get('ascpt_patient_sessions_' + delPid);
          const idbList = Array.isArray(idbPEntry) ? idbPEntry : idbPEntry?.data;
          if (Array.isArray(idbList)) {
            const filtered = idbList.filter(s => s.id !== targetId);
            await idbCache.set('ascpt_patient_sessions_' + delPid, { data: filtered, time: now });
          }
        } catch (_) {}
      }
      for (const [pKey, pEntry] of this._sessionsByPatientCache.entries()) {
        if (Array.isArray(pEntry.data) && pEntry.data.some(s => s.id === targetId)) {
          pEntry.data = pEntry.data.filter(s => s.id !== targetId);
          pEntry.time = now;
          try { await idbCache.set('ascpt_patient_sessions_' + pKey, { data: pEntry.data, time: now }); } catch (_) {}
        }
      }

      if (this._sessionsCache) {
        this._sessionsCache = this._sessionsCache.filter(s => s.id !== targetId);
      }

      if (notify) {
        this._dispatchSessionsChange({
          action: 'deleted',
          sessionId: targetId,
          date: sDate,
          month: sMonth,
          doctorUid: sDocUid,
          doctorName: sDocName,
          patientId: delPid,
          patientName: delPname,
          isHomeVisit: Boolean(isHomeVisit),
          version: currentVersion
        });
      }
      return;
    }

    // Created or Updated:
    let docData = fullDoc;
    if (!docData) {
      try {
        const snap = await getDoc(doc(firestoreDb, 'sessions', targetId));
        if (snap.exists()) {
          docData = { id: snap.id, ...snap.data() };
        } else {
          return this._applySessionDelta('deleted', targetId, sDate, sMonth, sDocUid, sDocName, isHomeVisit, currentVersion, null, notify, sPatientId, sPatientName);
        }
      } catch (err) {
        console.warn('subscribeToSessionsSync delta-fetch notice:', err);
        return;
      }
    }

    this._sessionDocCache.set(targetId, docData);
    const expDate = docData.date || sDate;
    const expMonth = expDate && expDate.length >= 7 ? expDate.substring(0, 7) : sMonth;
    const docIsHomeVisit = Boolean(docData.isHomeVisit || docData.visitType === 'home' || isHomeVisit);
    const docUid = docData.doctorUid || sDocUid;
    const docName = docData.doctor || sDocName;
    const expPid = docData.patientId || sPatientId;
    const expPname = docData.patientName || sPatientName;

    // 1. Patch day cache & IDB
    if (expDate && this._sessionsByDateCache.has(expDate)) {
      const dEntry = this._sessionsByDateCache.get(expDate);
      if (Array.isArray(dEntry.data)) {
        const filtered = dEntry.data.filter(s => s.id !== targetId);
        dEntry.data = this._filterAndSortSessions([...filtered, docData], expDate);
        dEntry.time = now;
        try { await idbCache.set('ascpt_sessions_date_' + expDate, dEntry.data); } catch (_) {}
      }
    } else if (expDate) {
      try {
        const idbDay = await idbCache.get('ascpt_sessions_date_' + expDate);
        if (Array.isArray(idbDay)) {
          const filtered = idbDay.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], expDate);
          await idbCache.set('ascpt_sessions_date_' + expDate, sorted);
        }
      } catch (_) {}
    }

    // 2. Patch month cache & IDB
    if (expMonth && this._sessionsByDateCache.has(expMonth)) {
      const mEntry = this._sessionsByDateCache.get(expMonth);
      if (Array.isArray(mEntry.data)) {
        const filtered = mEntry.data.filter(s => s.id !== targetId);
        mEntry.data = this._filterAndSortSessions([...filtered, docData], expMonth);
        mEntry.time = now;
        try { await idbCache.set('ascpt_sessions_month_' + expMonth, mEntry.data); } catch (_) {}
      }
    } else if (expMonth) {
      try {
        const idbMonth = await idbCache.get('ascpt_sessions_month_' + expMonth);
        if (Array.isArray(idbMonth)) {
          const filtered = idbMonth.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], expMonth);
          await idbCache.set('ascpt_sessions_month_' + expMonth, sorted);
        }
      } catch (_) {}
    }

    // 3. Patch Home Visits cache & IDB
    if (docIsHomeVisit) {
      if (this._homeVisitsCache) {
        const filtered = this._homeVisitsCache.filter(s => s.id !== targetId);
        this._homeVisitsCache = this._filterAndSortSessions([...filtered, docData], null);
        try { await idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache); } catch (_) {}
      } else {
        try {
          const idbHV = await idbCache.get('ascpt_cached_home_visits');
          if (Array.isArray(idbHV)) {
            const filtered = idbHV.filter(s => s.id !== targetId);
            const sorted = this._filterAndSortSessions([...filtered, docData], null);
            await idbCache.set('ascpt_cached_home_visits', sorted);
          }
        } catch (_) {}
      }
    }

    // 4. Patch Doctor caches & IDB
    if (this._sessionsByDoctorCache) {
      for (const [key, entry] of this._sessionsByDoctorCache.entries()) {
        const matchesDoc = (docUid && key.includes(docUid)) || (docName && key.includes(cleanDoctorName(docName)));
        const matchesMonth = !expMonth || key.includes(expMonth) || key.endsWith('_all');
        if (matchesDoc && matchesMonth && Array.isArray(entry.data)) {
          const filtered = entry.data.filter(s => s.id !== targetId);
          entry.data = this._filterAndSortSessions([...filtered, docData], null);
          entry.time = now;
          try { await idbCache.set('ascpt_doc_sessions_' + key, entry.data); } catch (_) {}
        }
      }
    }
    if (docUid) {
      try {
        const mKey = expMonth || 'all';
        const idbKey = 'doc_' + docUid + '_' + mKey;
        const idbData = await idbCache.get('ascpt_doc_sessions_' + idbKey);
        if (Array.isArray(idbData)) {
          const filtered = idbData.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], null);
          await idbCache.set('ascpt_doc_sessions_' + idbKey, sorted);
        }
      } catch (_) {}
    }
    if (docName) {
      try {
        const mKey = expMonth || 'all';
        const cleanN = cleanDoctorName(docName);
        const idbKey = 'doc_' + cleanN + '_' + mKey;
        const idbData = await idbCache.get('ascpt_doc_sessions_' + idbKey);
        if (Array.isArray(idbData)) {
          const filtered = idbData.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], null);
          await idbCache.set('ascpt_doc_sessions_' + idbKey, sorted);
        }
      } catch (_) {}
    }

    // 5. Patch Patient caches & IDB
    if (expPid) {
      if (this._sessionsByPatientCache.has(expPid)) {
        const pEntry = this._sessionsByPatientCache.get(expPid);
        if (Array.isArray(pEntry.data)) {
          const filtered = pEntry.data.filter(s => s.id !== targetId);
          pEntry.data = this._filterAndSortSessions([...filtered, docData], null);
          pEntry.time = now;
          try { await idbCache.set('ascpt_patient_sessions_' + expPid, { data: pEntry.data, time: now }); } catch (_) {}
        }
      } else {
        try {
          const idbPEntry = await idbCache.get('ascpt_patient_sessions_' + expPid);
          const idbList = Array.isArray(idbPEntry) ? idbPEntry : idbPEntry?.data;
          if (Array.isArray(idbList)) {
            const filtered = idbList.filter(s => s.id !== targetId);
            const sorted = this._filterAndSortSessions([...filtered, docData], null);
            await idbCache.set('ascpt_patient_sessions_' + expPid, { data: sorted, time: now });
          }
        } catch (_) {}
      }
    }

    if (this._sessionsCache) {
      const filtered = this._sessionsCache.filter(s => s.id !== targetId);
      this._sessionsCache = this._filterAndSortSessions([...filtered, docData], null);
    }

    if (notify) {
      this._dispatchSessionsChange({
        action,
        session: docData,
        sessionId: targetId,
        date: expDate,
        month: expMonth,
        doctorUid: docUid,
        doctorName: docName,
        patientId: expPid,
        patientName: expPname,
        isHomeVisit: docIsHomeVisit,
        version: currentVersion
      });
    }
  }

  _dispatchSessionsChange(payload) {
    if (this._sessionsListeners) {
      this._sessionsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(payload);
        } catch (cbErr) {
          console.warn('Sessions sync callback notice:', cbErr);
        }
      });
    }
  }

  // Real-time zero-cost sync for doctor sessions via unified meta/syncVersion
  subscribeToDoctorSessionsSync(docUid, docName, currentMonth, onDeltaChange) {
    this.ensureConnected();
    return this.subscribeToSessionsSync((change) => {
      if (typeof onDeltaChange === 'function') {
        onDeltaChange(change);
      }
    });
  }

  // Fast Single Session Lookup
  async getSessionById(sessionId) {
    if (!sessionId) return null;
    if (this._sessionDocCache.has(sessionId)) {
      return { ...this._sessionDocCache.get(sessionId) };
    }
    this.ensureConnected();
    try {
      const snap = await getDoc(doc(firestoreDb, 'sessions', sessionId));
      if (snap.exists()) {
        const item = { ...snap.data(), id: snap.id };
        this._sessionDocCache.set(sessionId, item);
        return item;
      }
      return null;
    } catch (err) {
      console.warn('Firestore getSessionById error:', err);
      return null;
    }
  }

  // ================= Real-time Session Sync (Multiplexed) =================
  subscribeToTodaySessions(dateStr, callback) {
    if (!this.isCloud) return () => {};
    const targetDate = dateStr || getLocalTodayDateStr();

    if (!this._todaySessionsListeners) {
      this._todaySessionsListeners = new Map();
    }

    let listenerEntry = this._todaySessionsListeners.get(targetDate);
    if (!listenerEntry) {
      listenerEntry = {
        callbacks: new Set(),
        unsubscribe: null,
        lastData: null
      };
      this._todaySessionsListeners.set(targetDate, listenerEntry);

      // 1. Initial fetch from in-memory / IndexedDB / cloud (0 reads when pre-cached)
      this.getSessions(targetDate).then(list => {
        listenerEntry.lastData = list;
        listenerEntry.callbacks.forEach(cb => {
          try {
            if (typeof cb === 'function') cb(list);
          } catch (cbErr) {
            console.warn('subscribeToTodaySessions initial dispatch notice:', cbErr);
          }
        });
      }).catch(err => {
        console.warn('subscribeToTodaySessions initial fetch notice:', err);
      });

      // 2. Delegate to unified zero-waste sessions delta listener
      listenerEntry.unsubscribe = this.subscribeToSessionsSync(async (change) => {
        const affectsTargetDate = !change.date || change.date === targetDate;
        const isForceReload = change.action === 'retroactive_refresh' || change.action === 'reload' || change.action === 'batch_saved' || change.action === 'batch_deleted';
        const isEvictionOrReload = change.action === 'deleted' || isForceReload;
        if (affectsTargetDate || isEvictionOrReload) {
          try {
            const updated = await this.getSessions(targetDate, isForceReload);
            listenerEntry.lastData = updated;
            listenerEntry.callbacks.forEach(cb => {
              try {
                if (typeof cb === 'function') cb(updated);
              } catch (cbErr) {
                console.warn('subscribeToTodaySessions callback notice:', cbErr);
              }
            });
          } catch (err) {
            console.warn('subscribeToTodaySessions delta refresh notice:', err);
          }
        }
      });
    }

    if (typeof callback === 'function') {
      listenerEntry.callbacks.add(callback);
      if (listenerEntry.lastData) {
        try { callback(listenerEntry.lastData); } catch (_) {}
      }
    }

    return () => {
      listenerEntry.callbacks.delete(callback);
      if (listenerEntry.callbacks.size === 0) {
        if (typeof listenerEntry.unsubscribe === 'function') {
          listenerEntry.unsubscribe();
        }
        this._todaySessionsListeners.delete(targetDate);
      }
    };
  }

  _filterAndSortSessions(sessionsList, filterDate) {
    const normFilter = (filterDate && typeof filterDate === 'string') ? (toISODate(filterDate) || filterDate.trim()) : filterDate;
    const rawList = Array.isArray(sessionsList) ? sessionsList : [];
    const dedupMap = new Map();
    const withoutId = [];
    for (const item of rawList) {
      if (!item) continue;
      const normItem = this._normalizeSessionRecord(item);
      if (normItem.id) {
        dedupMap.set(normItem.id, normItem);
      } else {
        withoutId.push(normItem);
      }
    }
    let sessions = [...dedupMap.values(), ...withoutId];
    if (normFilter) {
      if (normFilter.length === 7) {
        sessions = sessions.filter(s => s.date && s.date.startsWith(normFilter));
      } else {
        sessions = sessions.filter(s => s.date === normFilter);
      }
    }

    return sessions.sort((a, b) => {
      const dateComp = (b.date || '').localeCompare(a.date || '');
      if (dateComp !== 0) return dateComp;
      const timeA = a.createdAt || a.recordedAt || '';
      const timeB = b.createdAt || b.recordedAt || '';
      return timeB.localeCompare(timeA);
    });
  }

  // Applies a saved session doc to every local cache layer (memory + IndexedDB).
  // Shared by the online save path and the offline-queue path so the UI sees
  // the session immediately in both cases. Pure local bookkeeping, no network.
  async _applySavedSessionToCaches(sessionId, dataToSave) {
    const sDate = dataToSave.date || '';
    const sMonth = sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '';
    this._sessionDocCache.set(sessionId, dataToSave);
    if (sDate && this._sessionsByDateCache.has(sDate)) {
      const dEntry = this._sessionsByDateCache.get(sDate);
      if (Array.isArray(dEntry.data)) {
        const filtered = dEntry.data.filter(s => s.id !== sessionId);
        dEntry.data = this._filterAndSortSessions([...filtered, dataToSave], sDate);
        dEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_date_' + sDate, dEntry.data); } catch (_) {}
      }
    } else if (sDate) {
      try {
        const idbDay = await idbCache.get('ascpt_sessions_date_' + sDate);
        if (Array.isArray(idbDay)) {
          const filtered = idbDay.filter(s => s.id !== sessionId);
          const sortedDay = this._filterAndSortSessions([...filtered, dataToSave], sDate);
          this._sessionsByDateCache.set(sDate, { data: sortedDay, time: Date.now() });
          idbCache.set('ascpt_sessions_date_' + sDate, sortedDay);
        }
      } catch (_) {}
    }
    if (sMonth && this._sessionsByDateCache.has(sMonth)) {
      const mEntry = this._sessionsByDateCache.get(sMonth);
      if (Array.isArray(mEntry.data)) {
        const filtered = mEntry.data.filter(s => s.id !== sessionId);
        mEntry.data = this._filterAndSortSessions([...filtered, dataToSave], sMonth);
        mEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_month_' + sMonth, mEntry.data); } catch (_) {}
      }
    }
    if (dataToSave.patientId) {
      if (this._sessionsByPatientCache.has(dataToSave.patientId)) {
        const pEntry = this._sessionsByPatientCache.get(dataToSave.patientId);
        if (Array.isArray(pEntry.data)) {
          const filtered = pEntry.data.filter(s => s.id !== sessionId);
          pEntry.data = this._filterAndSortSessions([...filtered, dataToSave], null);
          pEntry.time = Date.now();
          try {
            idbCache.set('ascpt_patient_sessions_' + dataToSave.patientId, { data: pEntry.data, time: Date.now() });
          } catch (_) {}
        }
      } else {
        try {
          idbCache.remove('ascpt_patient_sessions_' + dataToSave.patientId);
        } catch (_) {}
      }
    }
    if (dataToSave.isHomeVisit || dataToSave.visitType === 'home') {
      if (!this._homeVisitsCache) this._homeVisitsCache = [];
      const hIdx = this._homeVisitsCache.findIndex(s => s.id === sessionId);
      if (hIdx !== -1) {
        this._homeVisitsCache[hIdx] = { ...this._homeVisitsCache[hIdx], ...dataToSave };
      } else {
        this._homeVisitsCache.unshift(dataToSave);
      }
      this._homeVisitsLastFetch = Date.now();
      try {
        idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
        idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
      } catch (_) {}
    }
    if (this._sessionsCache) {
      const idx = this._sessionsCache.findIndex(s => s.id === sessionId);
      if (idx !== -1) {
        this._sessionsCache[idx] = { ...this._sessionsCache[idx], ...dataToSave };
      } else {
        this._sessionsCache.unshift(dataToSave);
      }
      this._sessionsLastFetch = Date.now();
    }
  }

  // Number of session saves waiting for connectivity. UI-free; surfaced via toasts.
  getOfflineSessionQueueCount() {
    try {
      return getOfflineQueueCount(null);
    } catch (_) {
      return 0;
    }
  }

  // Replays locally queued writes FIFO when back online.
  // Same docId + merge semantics => no duplicates by construction.
  // Unknown/poisoned entries are dropped after retries so they never block the queue.
  async replayOfflineSessionQueue() {
    let sent = 0;
    try {
      const ops = peekOfflineQueue(null);
      for (const op of ops) {
        if (!op || !op.kind) continue;
        if (isOfflineNow()) break;
        const docId = op.docId || op.sessionId || null;
        const userParam = { name: op.userName || '' };
        try {
          let opResult = null;
          switch (op.kind) {
            case 'session-save': {
              const input = buildReplayInput(op);
              opResult = await this.saveSession(input, userParam);
              break;
            }
            case 'session-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await this.deleteSession(docId);
              break;
            }
            case 'session-settle': {
              const ids = (op.input && op.input.ids) || [];
              if (!Array.isArray(ids) || ids.length === 0) throw new Error('missing ids');
              opResult = await this.settleBatchSessions(ids, userParam);
              break;
            }
            case 'patient-save': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.savePatient ? this.db.savePatient(input, userParam) : this.db.patientsManager.savePatient(input, userParam));
              break;
            }
            case 'patient-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.deletePatient ? this.db.deletePatient(docId) : this.db.patientsManager.deletePatient(docId));
              break;
            }
            case 'appointment-create': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.addAppointment ? this.db.addAppointment(input) : this.db.appointmentsManager.addAppointment(input));
              break;
            }
            case 'appointment-update': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.updateAppointment ? this.db.updateAppointment(docId, { ...(op.input || {}) }) : this.db.appointmentsManager.updateAppointment(docId, { ...(op.input || {}) }));
              break;
            }
            case 'appointment-status': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.updateAppointmentStatus ? this.db.updateAppointmentStatus(docId, op.input?.status, (op.input && op.input.meta) || {}) : this.db.appointmentsManager.updateAppointmentStatus(docId, op.input?.status, (op.input && op.input.meta) || {}));
              break;
            }
            case 'appointment-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.deleteAppointment ? this.db.deleteAppointment(docId) : this.db.appointmentsManager.deleteAppointment(docId));
              break;
            }
            case 'expense-save': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.saveExpense ? this.db.saveExpense(input, userParam) : this.db.expensesManager.saveExpense(input, userParam));
              break;
            }
            case 'expense-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.deleteExpense ? this.db.deleteExpense(docId) : this.db.expensesManager.deleteExpense(docId));
              break;
            }
            case 'settlement-save': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.saveInsuranceSettlement ? this.db.saveInsuranceSettlement(input, userParam) : this.db.claimsManager.saveInsuranceSettlement(input, userParam));
              break;
            }
            case 'settlement-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.deleteInsuranceSettlement ? this.db.deleteInsuranceSettlement(docId) : this.db.claimsManager.deleteInsuranceSettlement(docId));
              break;
            }
            case 'handoff-save': {
              const input = { ...(op.input || {}) };
              delete input.id;
              opResult = await (this.db?.saveCashHandoff ? this.db.saveCashHandoff(input, userParam) : this.db.claimsManager.saveCashHandoff(input, userParam));
              break;
            }
            case 'claim-save': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.saveInsuranceClaim ? this.db.saveInsuranceClaim(input, userParam) : this.db.claimsManager.saveInsuranceClaim(input, userParam));
              break;
            }
            case 'claim-update': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.updateInsuranceClaim ? this.db.updateInsuranceClaim(docId, { ...(op.input || {}) }) : this.db.claimsManager.updateInsuranceClaim(docId, { ...(op.input || {}) }));
              break;
            }
            case 'claim-delete': {
              if (!docId) throw new Error('missing docId');
              opResult = await (this.db?.deleteInsuranceClaim ? this.db.deleteInsuranceClaim(docId) : this.db.claimsManager.deleteInsuranceClaim(docId));
              break;
            }
            case 'letter-add': {
              const input = buildReplayInput(op);
              opResult = await (this.db?.addInsuranceLetter ? this.db.addInsuranceLetter(input) : this.db.claimsManager.addInsuranceLetter(input));
              break;
            }
            default:
              throw new Error('unknown kind: ' + op.kind);
          }
          // Critical guard: if the inner save stalled/re-queued offline without throwing,
          // do NOT remove op.qId from the queue! Stop replay and retry on next cycle.
          if (opResult && (opResult._queuedOffline || (Array.isArray(opResult) && opResult.some(r => r && r._queuedOffline)))) {
            break;
          }
          removeOfflineOp(null, op.qId);
          sent++;
        } catch (e) {
          // Auth/permission failures must not burn retries: retry later without penalty.
          const msg = String((e && e.message) || '');
          if (/permission|not-authorized|unauthenticated|Missing or insufficient/i.test(msg)) break;
          if (noteOfflineReplayFailure(null, op.qId) === 'dropped') continue;
          break;
        }
      }
    } catch (_) {}
    try { recordReplayResult(sent, this.getOfflineSessionQueueCount()); } catch (_) {}
    return { sent, pending: this.getOfflineSessionQueueCount() };
  }

  async saveSession(sessionData, currentUser) {
    this.ensureConnected();
    const isEdit = Boolean(sessionData.id);
    const sessionId = sessionData.id || doc(collection(firestoreDb, 'sessions')).id;

    const rawDataToSave = {
      ...sessionData,
      id: sessionId,
      lastEditedBy: currentUser?.name || 'مستخدم المركز',
      lastEditedAt: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })
    };

    rawDataToSave.date = toISODate(rawDataToSave.date) || getLocalDateStr();

    if (rawDataToSave.doctor) {
      rawDataToSave.doctor = formatDoctorName(rawDataToSave.doctor);
    }

    if (!isEdit) {
      rawDataToSave.recordedAt = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
      rawDataToSave.recordedBy = currentUser?.name || 'استقبال المركز';
      rawDataToSave.createdAt = new Date().toISOString();
    }

    const dataToSave = cleanFirestoreData(rawDataToSave);

    try {
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'sessions', sessionId), dataToSave, { merge: true }), 1200, 4500);

      const sDate = dataToSave.date || '';
      const sMonth = sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '';
      const sDocUid = dataToSave.doctorUid || '';
      const sDocName = dataToSave.doctor || '';
      this.invalidateDoctorSessionsCache(sDocUid, sDocName, sMonth);

      // Update local and scoped caches in place BEFORE triggering syncVersion pulse so listeners always see fresh cache
      await this._applySavedSessionToCaches(sessionId, dataToSave);

      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          sessionsVersion: increment(1),
          lastChangedSessionId: sessionId,
          lastChangedSessionAction: isEdit ? 'updated' : 'created',
          lastChangedSessionDoctorUid: sDocUid,
          lastChangedSessionDoctorName: sDocName,
          lastChangedSessionDate: sDate,
          lastChangedSessionMonth: sMonth,
          lastChangedSessionPatientId: dataToSave.patientId || '',
          lastChangedSessionPatientName: dataToSave.patientName || '',
          lastChangedSessionIsHomeVisit: Boolean(dataToSave.isHomeVisit || dataToSave.visitType === 'home'),
          lastChangedSessionTimestamp: Date.now(),
          recentChangedSessions: arrayUnion({
            id: sessionId,
            action: isEdit ? 'updated' : 'created',
            doctorUid: sDocUid,
            doctorName: sDocName,
            date: sDate,
            month: sMonth,
            patientId: dataToSave.patientId || '',
            patientName: dataToSave.patientName || '',
            isHomeVisit: Boolean(dataToSave.isHomeVisit || dataToSave.visitType === 'home'),
            ts: Date.now()
          })
        }, { merge: true }), 3000);
        if (this._suppressNextOwnSessionsVersionEvent && typeof this._lastSeenSessionsVersion === 'number') {
          this._lastSeenSessionsVersion++;
          try { idbCache.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion:', verErr);
      }

      this._dispatchSessionsChange({
        action: isEdit ? 'updated' : 'created',
        session: dataToSave,
        sessionId,
        doctorUid: sDocUid,
        doctorName: sDocName,
        date: sDate,
        month: sMonth,
        patientId: dataToSave.patientId || '',
        patientName: dataToSave.patientName || '',
        isHomeVisit: Boolean(dataToSave.isHomeVisit || dataToSave.visitType === 'home'),
        isLocalWrite: true
      });

      return dataToSave;
    } catch (err) {
      // Safety net: when the write fails while offline (e.g. persistent cache
      // unavailable), keep the save locally and replay it on reconnect instead
      // of losing the receptionist's work. Online errors keep the old behavior.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOfflineSession(null, sessionId, sessionData, currentUser?.name || '');
          await this._applySavedSessionToCaches(sessionId, dataToSave);
          return { ...dataToSave, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore saveSession error:', err);
      const codeStr = err?.code ? `[${err.code}] ` : '';
      const msgStr = err?.message || String(err);
      throw new Error(`فشل حفظ حركة الجلسة في قاعدة البيانات: ${codeStr}${msgStr}`.trim());
    }
  }

  // Patches day/month caches for a batch of prepared sessions (0 reads).
  _patchBatchDatesToCaches(preparedSessions) {
    const affectedDates = new Set(preparedSessions.map(s => s.date).filter(Boolean));
    const affectedMonths = new Set(preparedSessions.map(s => s.date && s.date.length >= 7 ? s.date.substring(0, 7) : null).filter(Boolean));

    affectedDates.forEach(dStr => {
      if (this._sessionsByDateCache.has(dStr)) {
        const dEntry = this._sessionsByDateCache.get(dStr);
        const newForDate = preparedSessions.filter(s => s.date === dStr);
        const newIds = new Set(newForDate.map(s => s.id));
        const filtered = dEntry.data.filter(s => !newIds.has(s.id));
        dEntry.data = this._filterAndSortSessions([...filtered, ...newForDate], dStr);
        dEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_date_' + dStr, dEntry.data); } catch (_) {}
      }
    });

    affectedMonths.forEach(mStr => {
      if (this._sessionsByDateCache.has(mStr)) {
        const mEntry = this._sessionsByDateCache.get(mStr);
        const newForMonth = preparedSessions.filter(s => s.date && s.date.startsWith(mStr));
        const newIds = new Set(newForMonth.map(s => s.id));
        const filtered = mEntry.data.filter(s => !newIds.has(s.id));
        mEntry.data = this._filterAndSortSessions([...filtered, ...newForMonth], mStr);
        mEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_month_' + mStr, mEntry.data); } catch (_) {}
      }
    });
  }

  async saveBatchSessions(sessionsList, currentUser) {
    this.ensureConnected();
    if (!Array.isArray(sessionsList) || sessionsList.length === 0) return [];

    const nowIso = new Date().toISOString();
    const timeStr = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    const recBy = currentUser?.name || 'استقبال المركز';

    const batch = writeBatch(firestoreDb);
    const preparedSessions = [];

    sessionsList.forEach((sessionData) => {
      const sessionId = sessionData.id || doc(collection(firestoreDb, 'sessions')).id;
      const rawDataToSave = {
        ...sessionData,
        id: sessionId,
        date: toISODate(sessionData.date) || sessionData.date || getLocalDateStr(),
        recordedAt: sessionData.recordedAt || timeStr,
        recordedBy: sessionData.recordedBy || recBy,
        createdAt: sessionData.createdAt || nowIso,
        lastEditedBy: recBy,
        lastEditedAt: timeStr
      };
      const dataToSave = cleanFirestoreData(rawDataToSave);

      const ref = doc(firestoreDb, 'sessions', sessionId);
      batch.set(ref, dataToSave, { merge: true });
      preparedSessions.push(dataToSave);

      // In-memory caches update (0 reads)
      this._sessionDocCache.set(sessionId, dataToSave);
      if (dataToSave.patientId) {
        this._sessionsByPatientCache.delete(dataToSave.patientId);
        try {
          idbCache.remove('ascpt_patient_sessions_' + dataToSave.patientId);
        } catch (_) {}
      }
      if (dataToSave.isHomeVisit || dataToSave.visitType === 'home') {
        if (!this._homeVisitsCache) this._homeVisitsCache = [];
        const hIdx = this._homeVisitsCache.findIndex(s => s.id === sessionId);
        if (hIdx !== -1) {
          this._homeVisitsCache[hIdx] = { ...this._homeVisitsCache[hIdx], ...dataToSave };
        } else {
          this._homeVisitsCache.unshift(dataToSave);
        }
        this._homeVisitsLastFetch = Date.now();
        try {
          idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
          idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
        } catch (_) {}
      }
      if (this._sessionsCache) {
        const idx = this._sessionsCache.findIndex((s) => s.id === sessionId);
        if (idx !== -1) {
          this._sessionsCache[idx] = { ...this._sessionsCache[idx], ...dataToSave };
        } else {
          this._sessionsCache.unshift(dataToSave);
        }
      }
    });

    try {
      await withOfflineStallGuard(batch.commit(), 4500);
      this._sessionsLastFetch = Date.now();
      this.invalidateDoctorSessionsCache();
      // Patch date and month caches in-place BEFORE syncVersion pulse (0 reads)
      this._patchBatchDatesToCaches(preparedSessions);
      if (this._homeVisitsCache) {
        try {
          idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
          idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
        } catch (_) {}
      }

      const batchHomeVisits = preparedSessions.filter(s => Boolean(s.isHomeVisit || s.visitType === 'home'));
      const batchDoctorUids = [...new Set(preparedSessions.map(s => s.doctorUid).filter(Boolean))];
      const batchDoctorNames = [...new Set(preparedSessions.map(s => s.doctor).filter(Boolean))];
      const batchPatientId = preparedSessions[0]?.patientId || '';
      const batchPatientName = preparedSessions[0]?.patientName || '';
      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          sessionsVersion: increment(1),
          lastChangedSessionAction: 'batch_saved',
          lastChangedSessionPatientId: batchPatientId,
          lastChangedSessionPatientName: batchPatientName,
          lastChangedSessionIsHomeVisit: batchHomeVisits.length > 0,
          lastChangedSessionHomeVisitOnly: batchHomeVisits.length === preparedSessions.length && preparedSessions.length > 0,
          lastChangedSessionDoctorUids: batchDoctorUids,
          lastChangedSessionDoctorNames: batchDoctorNames,
          lastChangedSessionTimestamp: Date.now()
        }, { merge: true }), 4500);
        if (typeof this._lastSeenSessionsVersion === 'number') {
          this._lastSeenSessionsVersion++;
          try { idbCache.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion for batch:', verErr);
      }

      this._dispatchSessionsChange({
        action: 'batch_saved',
        patientId: batchPatientId,
        patientName: batchPatientName,
        isHomeVisit: batchHomeVisits.length > 0,
        homeVisitOnly: batchHomeVisits.length === preparedSessions.length && preparedSessions.length > 0,
        doctorUids: batchDoctorUids,
        doctorNames: batchDoctorNames,
        isLocalWrite: true
      });

      return preparedSessions;
    } catch (err) {
      // Offline safety net: queue items individually (same ids => no duplicates on replay).
      if (shouldQueueOffline(err)) {
        try {
          preparedSessions.forEach((s) => {
            enqueueOp(null, { kind: 'session-save', docId: s.id, input: s, userName: currentUser?.name || '' });
          });
          this._patchBatchDatesToCaches(preparedSessions);
          return preparedSessions.map((s) => ({ ...s, _queuedOffline: true }));
        } catch (_) {}
      }
      console.error('Firestore saveBatchSessions error:', err);
      throw new Error('فشل حفظ حزمة الجلسات في قاعدة البيانات.');
    }
  }

  // Removes a session doc from every local cache layer (memory + IndexedDB).
  // Shared by online delete and offline-queue paths so lists update instantly.
  // meta: { sDate, sMonth, patientId } — any missing field degrades to a full sweep.
  async _removeSessionFromCaches(sessionId, meta = {}) {
    const sDate = meta.sDate || '';
    const sMonth = meta.sMonth || (sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '');
    const patientId = meta.patientId || null;
    this._sessionDocCache.delete(sessionId);
    const sweepDateEntries = () => {
      for (const [key, entry] of this._sessionsByDateCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => s.id === sessionId)) {
          entry.data = entry.data.filter(s => s.id !== sessionId);
          entry.time = Date.now();
          if (key.length === 10) {
            try { idbCache.set('ascpt_sessions_date_' + key, entry.data); } catch (_) {}
          } else if (key.length === 7) {
            try { idbCache.set('ascpt_sessions_month_' + key, entry.data); } catch (_) {}
          }
        }
      }
    };
    if (sDate && this._sessionsByDateCache.has(sDate)) {
      const dEntry = this._sessionsByDateCache.get(sDate);
      if (Array.isArray(dEntry.data)) {
        dEntry.data = dEntry.data.filter(s => s.id !== sessionId);
        dEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_date_' + sDate, dEntry.data); } catch (_) {}
      }
    } else if (sDate) {
      try {
        const idbDay = await idbCache.get('ascpt_sessions_date_' + sDate);
        if (Array.isArray(idbDay)) {
          idbCache.set('ascpt_sessions_date_' + sDate, idbDay.filter(s => s.id !== sessionId));
        }
      } catch (_) {}
    } else {
      sweepDateEntries();
    }
    if (sMonth && this._sessionsByDateCache.has(sMonth)) {
      const mEntry = this._sessionsByDateCache.get(sMonth);
      if (Array.isArray(mEntry.data)) {
        mEntry.data = mEntry.data.filter(s => s.id !== sessionId);
        mEntry.time = Date.now();
        try { idbCache.set('ascpt_sessions_month_' + sMonth, mEntry.data); } catch (_) {}
      }
    } else if (sMonth) {
      try {
        const idbMonth = await idbCache.get('ascpt_sessions_month_' + sMonth);
        if (Array.isArray(idbMonth)) {
          idbCache.set('ascpt_sessions_month_' + sMonth, idbMonth.filter(s => s.id !== sessionId));
        }
      } catch (_) {}
    } else {
      sweepDateEntries();
    }
    // Full sweep: catches entries under legacy/variant date keys too.
    sweepDateEntries();
    for (const [pId, entry] of this._sessionsByPatientCache.entries()) {
      if (patientId && pId !== patientId) continue;
      if (Array.isArray(entry.data) && entry.data.some(s => s.id === sessionId)) {
        entry.data = entry.data.filter(s => s.id !== sessionId);
        entry.time = Date.now();
      }
    }
    if (patientId) {
      this._sessionsByPatientCache.delete(patientId);
      try {
        idbCache.remove('ascpt_patient_sessions_' + patientId);
      } catch (_) {}
    }
    if (this._sessionsCache) {
      this._sessionsCache = this._sessionsCache.filter(s => s.id !== sessionId);
      this._sessionsLastFetch = Date.now();
    }
    if (this._homeVisitsCache) {
      this._homeVisitsCache = this._homeVisitsCache.filter(s => s.id !== sessionId);
      try { idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache); } catch (_) {}
    }
  }

  async deleteSession(sessionId) {
    this.ensureConnected();
    try {
      let patientId = null;
      let sPatientName = '';
      let sDocUid = '';
      let sDocName = '';
      let sDate = '';
      let sMonth = '';
      let cachedDoc = this._sessionDocCache.get(sessionId);
      if (!cachedDoc) {
        try {
          cachedDoc = await withOfflineStallGuard(this.getSessionById(sessionId), 2500);
        } catch (_) {}
      }
      let isHomeVisit = false;
      if (cachedDoc) {
        if (cachedDoc.patientId) patientId = cachedDoc.patientId;
        if (cachedDoc.patientName) sPatientName = cachedDoc.patientName;
        if (cachedDoc.doctorUid) sDocUid = cachedDoc.doctorUid;
        if (cachedDoc.doctor) sDocName = cachedDoc.doctor;
        if (cachedDoc.date) {
          sDate = cachedDoc.date;
          sMonth = sDate.substring(0, 7);
        }
        isHomeVisit = Boolean(cachedDoc.isHomeVisit || cachedDoc.visitType === 'home');
      }

      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'sessions', sessionId)), 4500);
      this.invalidateDoctorSessionsCache(sDocUid, sDocName, sMonth);

      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          sessionsVersion: increment(1),
          lastChangedSessionId: sessionId,
          lastChangedSessionAction: 'deleted',
          lastChangedSessionDoctorUid: sDocUid,
          lastChangedSessionDoctorName: sDocName,
          lastChangedSessionDate: sDate,
          lastChangedSessionMonth: sMonth,
          lastChangedSessionPatientId: patientId || '',
          lastChangedSessionPatientName: sPatientName || '',
          lastChangedSessionIsHomeVisit: isHomeVisit,
          lastChangedSessionTimestamp: Date.now(),
          recentChangedSessions: arrayUnion({
            id: sessionId,
            action: 'deleted',
            doctorUid: sDocUid,
            doctorName: sDocName,
            date: sDate,
            month: sMonth,
            patientId: patientId || '',
            patientName: sPatientName || '',
            isHomeVisit: isHomeVisit,
            ts: Date.now()
          })
        }, { merge: true }), 3000);
        if (this._suppressNextOwnSessionsVersionEvent && typeof this._lastSeenSessionsVersion === 'number') {
          this._lastSeenSessionsVersion++;
          try { idbCache.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion on delete:', verErr);
      }
      await this._removeSessionFromCaches(sessionId, { sDate, sMonth, patientId });
      this._dispatchSessionsChange({
        action: 'deleted',
        sessionId,
        doctorUid: sDocUid,
        doctorName: sDocName,
        date: sDate,
        month: sMonth,
        patientId: patientId || '',
        patientName: sPatientName || '',
        isHomeVisit: isHomeVisit,
        isLocalWrite: true
      });
      return true;
    } catch (err) {
      // Offline safety net: queue the delete, hide locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'session-delete', docId: sessionId, input: {}, userName: '' });
          await this._removeSessionFromCaches(sessionId, { sDate, sMonth, patientId });
          return { deleted: true, id: sessionId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore deleteSession error:', err);
      throw new Error('فشل حذف الجلسة من قاعدة البيانات.');
    }
  }

  // Batch Sessions Deletion Engine (Zero-Cost Atomic Batch)
  async deleteBatchSessions(sessionIds = []) {
    this.ensureConnected();
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) return true;
    try {
      const idSet = new Set(sessionIds);
      const affectedPatientIds = new Set();
      sessionIds.forEach(id => {
        const c = this._sessionDocCache.get(id);
        if (c?.patientId) affectedPatientIds.add(c.patientId);
      });

      const batch = writeBatch(firestoreDb);
      sessionIds.forEach(id => {
        batch.delete(doc(firestoreDb, 'sessions', id));
        this._sessionDocCache.delete(id);
      });
      await withOfflineStallGuard(batch.commit(), 4500);

      this.invalidateDoctorSessionsCache();
      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, "meta", "syncVersion"), {
          sessionsVersion: increment(1),
          lastChangedSessionAction: "batch_deleted",
          lastChangedSessionIsHomeVisit: true,
          lastChangedSessionTimestamp: Date.now()
        }, { merge: true }), 4500);
      } catch (verErr) {
        console.warn("Failed to increment sessionsVersion on batch delete:", verErr);
      }

      for (const [key, entry] of this._sessionsByDateCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => idSet.has(s.id))) {
          entry.data = entry.data.filter(s => !idSet.has(s.id));
          entry.time = Date.now();
          if (key.length === 10) {
            try { idbCache.set('ascpt_sessions_date_' + key, entry.data); } catch (_) {}
          } else if (key.length === 7) {
            try { idbCache.set('ascpt_sessions_month_' + key, entry.data); } catch (_) {}
          }
        }
      }
      for (const [pId, entry] of this._sessionsByPatientCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => idSet.has(s.id))) {
          entry.data = entry.data.filter(s => !idSet.has(s.id));
          entry.time = Date.now();
          affectedPatientIds.add(pId);
        }
      }
      affectedPatientIds.forEach(pId => {
        this._sessionsByPatientCache.delete(pId);
        try {
          idbCache.remove('ascpt_patient_sessions_' + pId);
        } catch (_) {}
      });
      if (this._sessionsCache) {
        const idSet = new Set(sessionIds);
        this._sessionsCache = this._sessionsCache.filter(s => !idSet.has(s.id));
        this._sessionsLastFetch = Date.now();
      }
      if (this._homeVisitsCache) {
        const idSet = new Set(sessionIds);
        this._homeVisitsCache = this._homeVisitsCache.filter(s => !idSet.has(s.id));
        this._homeVisitsLastFetch = Date.now();
        try {
          idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
          idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
        } catch (_) {}
      }
      this._dispatchSessionsChange({
        action: 'batch_deleted',
        deletedIds: sessionIds,
        isHomeVisit: true,
        isLocalWrite: true
      });
      return true;
    } catch (err) {
      // Offline safety net: queue one delete per id (FIFO keeps create-then-delete order).
      if (shouldQueueOffline(err)) {
        try {
          sessionIds.forEach((id) => {
            const c = this._sessionDocCache.get(id);
            enqueueOp(null, { kind: 'session-delete', docId: id, input: {}, userName: '' });
            this._removeSessionFromCaches(id, {
              sDate: (c && c.date) || '',
              sMonth: (c && c.date && c.date.length >= 7) ? c.date.substring(0, 7) : '',
              patientId: (c && c.patientId) || null
            }).catch(() => {});
          });
          this.invalidateDoctorSessionsCache();
          return { deleted: true, count: sessionIds.length, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore deleteBatchSessions error:', err);
      throw new Error('فشل حذف الجلسات من قاعدة البيانات.');
    }
  }

  // Marks settled flags across local caches (memory + IndexedDB).
  // Shared by online settle and offline-queue paths.
  _markSessionsSettledInCaches(sessionIds, info) {
    const nowIso = info.nowIso;
    const settledBy = info.settledBy;
    const idSet = new Set(sessionIds);
    if (this._homeVisitsCache) {
      this._homeVisitsCache.forEach(s => {
        if (idSet.has(s.id)) {
          s.isPreSettled = true;
          s.settledAt = nowIso;
          s.settledBy = settledBy;
        }
      });
      try {
        idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
        idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
      } catch (_) {}
    }
    if (this._sessionsCache) {
      this._sessionsCache.forEach(s => {
        if (idSet.has(s.id)) {
          s.isPreSettled = true;
          s.settledAt = nowIso;
          s.settledBy = settledBy;
        }
      });
    }
    for (const entry of this._sessionsByDateCache.values()) {
      if (Array.isArray(entry.data)) {
        entry.data.forEach(s => {
          if (idSet.has(s.id)) {
            s.isPreSettled = true;
            s.isSettled = true;
            s.settledAt = nowIso;
            s.settledBy = settledBy;
          }
        });
      }
    }
    this._sessionsByPatientCache.clear();
  }

  // Batch Sessions Settlement Engine (Zero-Cost Atomic Batch Update)
  async settleBatchSessions(sessionIds = [], currentUser = null) {
    this.ensureConnected();
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) return true;
    const nowIso = new Date().toISOString();
    const timeStr = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    const settledBy = currentUser?.name || 'استقبال المركز';
    try {
      const batch = writeBatch(firestoreDb);
      sessionIds.forEach(id => {
        const ref = doc(firestoreDb, 'sessions', id);
        batch.update(ref, {
          isPreSettled: true,
          settledAt: nowIso,
          settledBy: settledBy,
          lastEditedAt: timeStr,
          lastEditedBy: settledBy
        });
        if (this._sessionDocCache.has(id)) {
          const cached = this._sessionDocCache.get(id);
          this._sessionDocCache.set(id, { ...cached, isPreSettled: true, settledAt: nowIso, settledBy });
        }
      });
      await withOfflineStallGuard(batch.commit(), 4500);

      // Update in-memory caches and broadcast sessionsVersion pulse so all devices update settled state
      this._markSessionsSettledInCaches(sessionIds, { nowIso, settledBy });
      this._sessionsByPatientCache.clear();
      this.invalidateDoctorSessionsCache();
      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, "meta", "syncVersion"), {
          sessionsVersion: increment(1),
          lastChangedSessionAction: "batch_settled",
          lastChangedSessionIsHomeVisit: true,
          lastChangedSessionTimestamp: Date.now()
        }, { merge: true }), 4500);
        if (typeof this._lastSeenSessionsVersion === "number") {
          this._lastSeenSessionsVersion++;
          try { idbCache.set("ascpt_sessions_cached_version", this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn("Failed to increment sessionsVersion on settleBatchSessions:", verErr);
      }
      this._dispatchSessionsChange({
        action: 'batch_settled',
        settledIds: sessionIds,
        isHomeVisit: true,
        isLocalWrite: true
      });
      return true;
    } catch (err) {
      // Offline safety net: queue the settle, mark locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'session-settle', docId: sessionIds.join(','), input: { ids: [...sessionIds] }, userName: currentUser?.name || '' });
          this._markSessionsSettledInCaches(sessionIds, { nowIso, settledBy });
          this._sessionsByPatientCache.clear();
          return { settled: true, count: sessionIds.length, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore settleBatchSessions error:', err);
      throw new Error('فشل تسجيل تسوية الجلسات في قاعدة البيانات.');
    }
  }



}
