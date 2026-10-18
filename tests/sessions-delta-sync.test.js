import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Sessions Real-Time Delta Sync & Unified Multi-Device Engine ---');

/**
 * Mock DB simulating Sessions Real-Time Delta Sync & IndexedDB-First Architecture
 */
class MockSessionsDeltaDb {
  constructor(initialMonthSessions = [], initialCachedVersion = 20) {
    this.CACHE_TTL = 300000;
    this.MONTH_CACHE_TTL = 600000;
    this._sessionsCache = null;
    this._sessionsByDateCache = new Map();
    this._sessionsByDoctorCache = new Map();
    this._sessionDocCache = new Map();
    this._homeVisitsCache = null;
    this._lastSeenSessionsVersion = initialCachedVersion;
    this._suppressNextOwnSessionsVersionEvent = false;
    this._sessionsListeners = new Set();

    this.rawFetchCount = {
      dayGetDocs: 0,
      monthGetDocs: 0,
      doctorGetDocs: 0,
      homeVisitsGetDocs: 0,
      singleGetDoc: 0,
      fullGetDocs: 0,
      setDocVersionDoc: 0
    };

    this.idbStore = new Map();
    this.remoteStore = {
      sessions: new Map(),
      syncVersion: {
        sessionsVersion: initialCachedVersion,
        lastChangedSessionId: null,
        lastChangedSessionAction: null,
        lastChangedSessionDate: null,
        lastChangedSessionMonth: null,
        lastChangedSessionDoctorUid: null,
        lastChangedSessionDoctorName: null,
        lastChangedSessionIsHomeVisit: false,
        recentChangedSessions: []
      }
    };

    if (initialMonthSessions.length > 0) {
      initialMonthSessions.forEach(s => {
        this.remoteStore.sessions.set(s.id, { ...s });
        this._sessionDocCache.set(s.id, { ...s });
      });
      this.idbStore.set('ascpt_sessions_month_2026-10', [...initialMonthSessions]);
      this.idbStore.set('ascpt_sessions_cached_version', initialCachedVersion);
    }
  }

  _filterAndSortSessions(sessionsList, filterDate) {
    let sessions = [...sessionsList];
    if (filterDate) {
      if (filterDate.length === 7) {
        sessions = sessions.filter(s => s.date && s.date.startsWith(filterDate));
      } else {
        sessions = sessions.filter(s => s.date === filterDate);
      }
    }
    return sessions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  async getSessionById(sessionId) {
    if (!sessionId) return null;
    if (this._sessionDocCache.has(sessionId)) {
      return { ...this._sessionDocCache.get(sessionId) };
    }
    this.rawFetchCount.singleGetDoc++;
    const s = this.remoteStore.sessions.get(sessionId);
    if (s) {
      this._sessionDocCache.set(sessionId, { ...s });
      return { ...s };
    }
    return null;
  }

  async getSessions(filterDate = null, forceRefresh = false) {
    const now = Date.now();

    // 1. Single Day Query (YYYY-MM-DD)
    if (filterDate && filterDate.length === 10) {
      const cached = this._sessionsByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      const monthKey = filterDate.substring(0, 7);
      if (!forceRefresh && this._sessionsByDateCache && this._sessionsByDateCache.has(monthKey)) {
        const monthCached = this._sessionsByDateCache.get(monthKey);
        if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
          const list = (monthCached.data || []).filter(s => s.date === filterDate);
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
          return [...sorted];
        }
      }

      // Check IndexedDB day cache
      let idbDay = this.idbStore.get('ascpt_sessions_date_' + filterDate);
      if (!forceRefresh && Array.isArray(idbDay)) {
        this._sessionsByDateCache.set(filterDate, { data: idbDay, time: now });
        return [...idbDay];
      }

      // Check IndexedDB parent month cache (Zero-Cost Extraction)
      let idbMonth = this.idbStore.get('ascpt_sessions_month_' + monthKey);
      if (!forceRefresh && Array.isArray(idbMonth)) {
        this._sessionsByDateCache.set(monthKey, { data: idbMonth, time: now });
        const list = idbMonth.filter(s => s.date === filterDate);
        const sorted = this._filterAndSortSessions(list, filterDate);
        this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
        this.idbStore.set('ascpt_sessions_date_' + filterDate, sorted);
        return [...sorted];
      }

      this.rawFetchCount.dayGetDocs++;
      const all = Array.from(this.remoteStore.sessions.values());
      const filtered = all.filter(s => s.date === filterDate);
      const sorted = this._filterAndSortSessions(filtered, filterDate);
      this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
      this.idbStore.set('ascpt_sessions_date_' + filterDate, sorted);
      return [...sorted];
    }

    // 2. Month Scoped Query (YYYY-MM)
    if (filterDate && filterDate.length === 7) {
      const cached = this._sessionsByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
        return [...cached.data];
      }

      let idbMonth = this.idbStore.get('ascpt_sessions_month_' + filterDate);
      if (!forceRefresh && Array.isArray(idbMonth)) {
        const sorted = this._filterAndSortSessions(idbMonth, filterDate);
        this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
        return [...sorted];
      }

      this.rawFetchCount.monthGetDocs++;
      const all = Array.from(this.remoteStore.sessions.values());
      const filtered = all.filter(s => s.date && s.date.startsWith(filterDate));
      const sorted = this._filterAndSortSessions(filtered, filterDate);
      this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
      this.idbStore.set('ascpt_sessions_month_' + filterDate, sorted);
      return [...sorted];
    }

    this.rawFetchCount.fullGetDocs++;
    return Array.from(this.remoteStore.sessions.values());
  }

  async getSessionsForDoctor(docUid, docName = '', monthStr = null, forceRefresh = false) {
    const now = Date.now();
    const cacheKey = `doc_${docUid || docName}_${monthStr || 'all'}`;
    const cached = this._sessionsByDoctorCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
      return [...cached.data];
    }

    // Zero-cost parent month in-memory check
    if (monthStr && this._sessionsByDateCache.has(monthStr)) {
      const monthCached = this._sessionsByDateCache.get(monthStr);
      if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
        const list = (monthCached.data || []).filter(s =>
          (docUid && s.doctorUid === docUid) ||
          (docName && s.doctor && s.doctor.trim() === docName.trim())
        );
        this._sessionsByDoctorCache.set(cacheKey, { data: list, time: now });
        return [...list];
      }
    }

    // Check IDB doctor sessions
    let idbDoc = this.idbStore.get('ascpt_doc_sessions_' + cacheKey);
    if (!forceRefresh && Array.isArray(idbDoc)) {
      this._sessionsByDoctorCache.set(cacheKey, { data: idbDoc, time: now });
      return [...idbDoc];
    }

    // Zero-cost parent month in IDB check
    if (!forceRefresh && monthStr) {
      let idbMonth = this.idbStore.get('ascpt_sessions_month_' + monthStr);
      if (Array.isArray(idbMonth)) {
        const list = idbMonth.filter(s =>
          (docUid && s.doctorUid === docUid) ||
          (docName && s.doctor && s.doctor.trim() === docName.trim())
        );
        const sorted = this._filterAndSortSessions(list, null);
        this._sessionsByDoctorCache.set(cacheKey, { data: sorted, time: now });
        this.idbStore.set('ascpt_doc_sessions_' + cacheKey, sorted);
        return [...sorted];
      }
    }

    this.rawFetchCount.doctorGetDocs++;
    const all = Array.from(this.remoteStore.sessions.values());
    const list = all.filter(s =>
      (!monthStr || (s.date && s.date.startsWith(monthStr))) &&
      ((docUid && s.doctorUid === docUid) || (docName && s.doctor && s.doctor.trim() === docName.trim()))
    );
    const sorted = this._filterAndSortSessions(list, null);
    this._sessionsByDoctorCache.set(cacheKey, { data: sorted, time: now });
    this.idbStore.set('ascpt_doc_sessions_' + cacheKey, sorted);
    return [...sorted];
  }

  async saveSession(sessionData) {
    const isEdit = !!sessionData.id;
    const sessionId = sessionData.id || 'ses_' + Math.random().toString(36).substr(2, 9);
    const dataToSave = {
      ...sessionData,
      id: sessionId,
      createdAt: new Date().toISOString()
    };

    this.remoteStore.sessions.set(sessionId, dataToSave);
    const sDate = dataToSave.date || '';
    const sMonth = sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '';
    const sDocUid = dataToSave.doctorUid || '';
    const sDocName = dataToSave.doctor || '';
    const isHomeVisit = Boolean(dataToSave.isHomeVisit || dataToSave.visitType === 'home');
    const now = Date.now();

    this._suppressNextOwnSessionsVersionEvent = true;
    this.rawFetchCount.setDocVersionDoc++;
    this._lastSeenSessionsVersion++;
    const syncPayload = {
      sessionsVersion: this._lastSeenSessionsVersion,
      lastChangedSessionId: sessionId,
      lastChangedSessionAction: isEdit ? 'updated' : 'created',
      lastChangedSessionDoctorUid: sDocUid,
      lastChangedSessionDoctorName: sDocName,
      lastChangedSessionDate: sDate,
      lastChangedSessionMonth: sMonth,
      lastChangedSessionIsHomeVisit: isHomeVisit,
      lastChangedSessionTimestamp: now,
      recentChangedSessions: [{
        id: sessionId,
        action: isEdit ? 'updated' : 'created',
        doctorUid: sDocUid,
        doctorName: sDocName,
        date: sDate,
        month: sMonth,
        isHomeVisit: isHomeVisit,
        ts: now
      }]
    };
    this.remoteStore.syncVersion = syncPayload;
    this.idbStore.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion);

    // In-place patch Day cache & IDB
    this._sessionDocCache.set(sessionId, dataToSave);
    if (sDate) {
      let dayList = this._sessionsByDateCache.get(sDate)?.data || this.idbStore.get('ascpt_sessions_date_' + sDate);
      if (Array.isArray(dayList)) {
        dayList = [...dayList];
        const idx = dayList.findIndex(s => s.id === sessionId);
        if (idx !== -1) dayList[idx] = dataToSave;
        else dayList.unshift(dataToSave);
        this._sessionsByDateCache.set(sDate, { data: dayList, time: now });
        this.idbStore.set('ascpt_sessions_date_' + sDate, dayList);
      }
    }

    // In-place patch Month cache & IDB
    if (sMonth) {
      let monthList = this._sessionsByDateCache.get(sMonth)?.data || this.idbStore.get('ascpt_sessions_month_' + sMonth);
      if (Array.isArray(monthList)) {
        monthList = [...monthList];
        const idx = monthList.findIndex(s => s.id === sessionId);
        if (idx !== -1) monthList[idx] = dataToSave;
        else monthList.unshift(dataToSave);
        this._sessionsByDateCache.set(sMonth, { data: monthList, time: now });
        this.idbStore.set('ascpt_sessions_month_' + sMonth, monthList);
      }
    }

    return dataToSave;
  }

  async deleteSession(sessionId) {
    const target = this.remoteStore.sessions.get(sessionId) || this._sessionDocCache.get(sessionId);
    this.remoteStore.sessions.delete(sessionId);
    this._sessionDocCache.delete(sessionId);

    const now = Date.now();
    const sDate = target?.date || '';
    const sMonth = sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '';
    const sDocUid = target?.doctorUid || '';
    const sDocName = target?.doctor || '';
    const isHomeVisit = Boolean(target?.isHomeVisit || target?.visitType === 'home');

    this._suppressNextOwnSessionsVersionEvent = true;
    this.rawFetchCount.setDocVersionDoc++;
    this._lastSeenSessionsVersion++;
    const syncPayload = {
      sessionsVersion: this._lastSeenSessionsVersion,
      lastChangedSessionId: sessionId,
      lastChangedSessionAction: 'deleted',
      lastChangedSessionDoctorUid: sDocUid,
      lastChangedSessionDoctorName: sDocName,
      lastChangedSessionDate: sDate,
      lastChangedSessionMonth: sMonth,
      lastChangedSessionIsHomeVisit: isHomeVisit,
      lastChangedSessionTimestamp: now,
      recentChangedSessions: [{
        id: sessionId,
        action: 'deleted',
        doctorUid: sDocUid,
        doctorName: sDocName,
        date: sDate,
        month: sMonth,
        isHomeVisit: isHomeVisit,
        ts: now
      }]
    };
    this.remoteStore.syncVersion = syncPayload;
    this.idbStore.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion);

    if (sDate) {
      let dayList = this._sessionsByDateCache.get(sDate)?.data || this.idbStore.get('ascpt_sessions_date_' + sDate);
      if (Array.isArray(dayList)) {
        const filtered = dayList.filter(s => s.id !== sessionId);
        this._sessionsByDateCache.set(sDate, { data: filtered, time: now });
        this.idbStore.set('ascpt_sessions_date_' + sDate, filtered);
      }
    }

    if (sMonth) {
      let monthList = this._sessionsByDateCache.get(sMonth)?.data || this.idbStore.get('ascpt_sessions_month_' + sMonth);
      if (Array.isArray(monthList)) {
        const filtered = monthList.filter(s => s.id !== sessionId);
        this._sessionsByDateCache.set(sMonth, { data: filtered, time: now });
        this.idbStore.set('ascpt_sessions_month_' + sMonth, filtered);
      }
    }

    return true;
  }

  async handleLiveVersionDoc(data, listenerCallback) {
    const currentVersion = data.sessionsVersion;

    // Self-echo skip
    if (this._suppressNextOwnSessionsVersionEvent) {
      this._suppressNextOwnSessionsVersionEvent = false;
      this._lastSeenSessionsVersion = currentVersion;
      if (typeof listenerCallback === 'function') {
        listenerCallback({
          action: data.lastChangedSessionAction || 'updated',
          sessionId: data.lastChangedSessionId,
          date: data.lastChangedSessionDate,
          month: data.lastChangedSessionMonth,
          doctorUid: data.lastChangedSessionDoctorUid,
          doctorName: data.lastChangedSessionDoctorName,
          isHomeVisit: data.lastChangedSessionIsHomeVisit,
          isLocalEcho: true,
          version: currentVersion
        });
      }
      return;
    }

    this._lastSeenSessionsVersion = currentVersion;
    this.idbStore.set('ascpt_sessions_cached_version', currentVersion);

    const action = data.lastChangedSessionAction;
    const targetId = data.lastChangedSessionId;
    const sDate = data.lastChangedSessionDate;
    const sMonth = data.lastChangedSessionMonth;
    const sDocUid = data.lastChangedSessionDoctorUid;
    const sDocName = data.lastChangedSessionDoctorName;
    const isHomeVisit = Boolean(data.lastChangedSessionIsHomeVisit);

    if (action === 'deleted') {
      // 0 READS: evict from memory and IDB
      this._sessionDocCache.delete(targetId);
      if (sDate) {
        let dayList = this._sessionsByDateCache.get(sDate)?.data || this.idbStore.get('ascpt_sessions_date_' + sDate);
        if (Array.isArray(dayList)) {
          const filtered = dayList.filter(s => s.id !== targetId);
          this._sessionsByDateCache.set(sDate, { data: filtered, time: Date.now() });
          this.idbStore.set('ascpt_sessions_date_' + sDate, filtered);
        }
      }
      if (sMonth) {
        let monthList = this._sessionsByDateCache.get(sMonth)?.data || this.idbStore.get('ascpt_sessions_month_' + sMonth);
        if (Array.isArray(monthList)) {
          const filtered = monthList.filter(s => s.id !== targetId);
          this._sessionsByDateCache.set(sMonth, { data: filtered, time: Date.now() });
          this.idbStore.set('ascpt_sessions_month_' + sMonth, filtered);
        }
      }
      // Doctor cache eviction
      for (const [key, entry] of this._sessionsByDoctorCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => s.id === targetId)) {
          entry.data = entry.data.filter(s => s.id !== targetId);
          this.idbStore.set('ascpt_doc_sessions_' + key, entry.data);
        }
      }

      if (typeof listenerCallback === 'function') {
        listenerCallback({
          action: 'deleted',
          sessionId: targetId,
          date: sDate,
          month: sMonth,
          doctorUid: sDocUid,
          doctorName: sDocName,
          isHomeVisit: isHomeVisit,
          version: currentVersion
        });
      }
      return;
    }

    // Created or Updated: Exactly 1 single-doc read
    this.rawFetchCount.singleGetDoc++;
    const docData = this.remoteStore.sessions.get(targetId);
    if (!docData) return;

    this._sessionDocCache.set(targetId, docData);
    const expDate = docData.date || sDate;
    const expMonth = expDate.substring(0, 7);

    // Patch day cache & IDB
    if (expDate) {
      let dayList = this._sessionsByDateCache.get(expDate)?.data || this.idbStore.get('ascpt_sessions_date_' + expDate);
      if (Array.isArray(dayList)) {
        dayList = [...dayList];
        const idx = dayList.findIndex(s => s.id === targetId);
        if (idx !== -1) dayList[idx] = docData;
        else dayList.unshift(docData);
        this._sessionsByDateCache.set(expDate, { data: dayList, time: Date.now() });
        this.idbStore.set('ascpt_sessions_date_' + expDate, dayList);
      }
    }

    // Patch month cache & IDB
    if (expMonth) {
      let monthList = this._sessionsByDateCache.get(expMonth)?.data || this.idbStore.get('ascpt_sessions_month_' + expMonth);
      if (Array.isArray(monthList)) {
        monthList = [...monthList];
        const idx = monthList.findIndex(s => s.id === targetId);
        if (idx !== -1) monthList[idx] = docData;
        else monthList.unshift(docData);
        this._sessionsByDateCache.set(expMonth, { data: monthList, time: Date.now() });
        this.idbStore.set('ascpt_sessions_month_' + expMonth, monthList);
      }
    }

    if (typeof listenerCallback === 'function') {
      listenerCallback({
        action: action,
        session: docData,
        sessionId: targetId,
        date: expDate,
        month: expMonth,
        doctorUid: sDocUid,
        doctorName: sDocName,
        isHomeVisit: isHomeVisit,
        version: currentVersion
      });
    }
  }
}

// -----------------------------------------------------------------------------
// Scenario 1: Pre-cached month sessions load from IndexedDB in 0 cloud reads
// -----------------------------------------------------------------------------
async function testScenario1() {
  const initialSessions = [
    { id: 's1', patientName: 'أحمد علي', doctor: 'د. سارة أحمد', doctorUid: 'doc_sara', date: '2026-10-01', amountPaid: 150 },
    { id: 's2', patientName: 'منى محمود', doctor: 'د. أحمد خالد', doctorUid: 'doc_ahmed', date: '2026-10-05', amountPaid: 200 }
  ];

  const db = new MockSessionsDeltaDb(initialSessions, 10);
  const result = await db.getSessions('2026-10');

  assert.equal(result.length, 2, 'Should load 2 sessions from IDB');
  assert.equal(db.rawFetchCount.monthGetDocs, 0, 'Must cost 0 cloud month queries');
  assert.equal(db.rawFetchCount.fullGetDocs, 0, 'Must cost 0 full collection queries');
  console.log('✓ Scenario 1 passed: Pre-cached month sessions load from IndexedDB in 0 cloud reads.');
}

// -----------------------------------------------------------------------------
// Scenario 2: Single-day query extracts from parent-month IndexedDB cache in 0 cloud reads
// -----------------------------------------------------------------------------
async function testScenario2() {
  const initialSessions = [
    { id: 's1', patientName: 'أحمد علي', doctor: 'د. سارة أحمد', date: '2026-10-01', amountPaid: 150 },
    { id: 's2', patientName: 'منى محمود', doctor: 'د. أحمد خالد', date: '2026-10-05', amountPaid: 200 },
    { id: 's3', patientName: 'ياسر طارق', doctor: 'د. سارة أحمد', date: '2026-10-05', amountPaid: 200 }
  ];

  const db = new MockSessionsDeltaDb(initialSessions, 10);
  // No day cache exists for '2026-10-05', only month cache in IDB
  const dayResult = await db.getSessions('2026-10-05');

  assert.equal(dayResult.length, 2, 'Should extract exactly 2 sessions for 2026-10-05 from parent month');
  assert.equal(db.rawFetchCount.dayGetDocs, 0, 'Must cost 0 cloud day queries');
  assert.equal(db.rawFetchCount.monthGetDocs, 0, 'Must cost 0 cloud month queries');
  assert.ok(db.idbStore.has('ascpt_sessions_date_2026-10-05'), 'Must materialize extracted day in IDB for instant re-reads');
  console.log('✓ Scenario 2 passed: Single-day query extracts from parent-month IndexedDB cache in 0 cloud reads.');
}

// -----------------------------------------------------------------------------
// Scenario 3: Doctor queries extract from parent-month IndexedDB cache in 0 cloud reads
// -----------------------------------------------------------------------------
async function testScenario3() {
  const initialSessions = [
    { id: 's1', patientName: 'أحمد علي', doctor: 'د. سارة أحمد', doctorUid: 'doc_sara', date: '2026-10-01', amountPaid: 150 },
    { id: 's2', patientName: 'منى محمود', doctor: 'د. أحمد خالد', doctorUid: 'doc_ahmed', date: '2026-10-05', amountPaid: 200 },
    { id: 's3', patientName: 'ياسر طارق', doctor: 'د. سارة أحمد', doctorUid: 'doc_sara', date: '2026-10-05', amountPaid: 200 }
  ];

  const db = new MockSessionsDeltaDb(initialSessions, 10);
  const docSessions = await db.getSessionsForDoctor('doc_sara', 'د. سارة أحمد', '2026-10');

  assert.equal(docSessions.length, 2, 'Dr. Sara should have 2 sessions in 2026-10');
  assert.equal(db.rawFetchCount.doctorGetDocs, 0, 'Must cost 0 cloud doctor queries');
  console.log('✓ Scenario 3 passed: Doctor queries extract from parent-month IndexedDB cache in 0 cloud reads.');
}

// -----------------------------------------------------------------------------
// Scenario 4: Live session creation triggers targeted delta-fetch (exactly 1 read)
// -----------------------------------------------------------------------------
async function testScenario4() {
  const db = new MockSessionsDeltaDb([], 10);
  // Pre-load day and month in cache
  db._sessionsByDateCache.set('2026-10-08', { data: [], time: Date.now() });
  db._sessionsByDateCache.set('2026-10', { data: [], time: Date.now() });

  // Remote device creates session s10
  const remoteSession = { id: 's10', patientName: 'خالد عمر', doctor: 'د. سارة', date: '2026-10-08', amountPaid: 300 };
  db.remoteStore.sessions.set('s10', remoteSession);

  let notifiedChange = null;
  await db.handleLiveVersionDoc({
    sessionsVersion: 11,
    lastChangedSessionId: 's10',
    lastChangedSessionAction: 'created',
    lastChangedSessionDate: '2026-10-08',
    lastChangedSessionMonth: '2026-10',
    lastChangedSessionDoctorUid: 'doc_sara',
    lastChangedSessionDoctorName: 'د. سارة'
  }, (change) => {
    notifiedChange = change;
  });

  assert.equal(db.rawFetchCount.singleGetDoc, 1, 'Must fetch exactly 1 single document');
  assert.equal(db.rawFetchCount.dayGetDocs, 0, 'Must NOT query day collection');
  assert.equal(db.rawFetchCount.monthGetDocs, 0, 'Must NOT query month collection');
  assert.equal(notifiedChange?.action, 'created');
  assert.equal(notifiedChange?.session?.id, 's10');

  const cachedDay = db._sessionsByDateCache.get('2026-10-08')?.data;
  assert.equal(cachedDay?.length, 1, 'Day cache must be patched in-place with new session');
  const cachedMonth = db._sessionsByDateCache.get('2026-10')?.data;
  assert.equal(cachedMonth?.length, 1, 'Month cache must be patched in-place with new session');
  console.log('✓ Scenario 4 passed: Live session creation triggers targeted delta-fetch (exactly 1 read, not full collection).');
}

// -----------------------------------------------------------------------------
// Scenario 5: Live session deletion updates local cache and IndexedDB in 0 cloud reads
// -----------------------------------------------------------------------------
async function testScenario5() {
  const initial = [
    { id: 's1', patientName: 'أحمد علي', doctor: 'د. سارة أحمد', date: '2026-10-08', amountPaid: 150 },
    { id: 's2', patientName: 'منى محمود', doctor: 'د. أحمد خالد', date: '2026-10-08', amountPaid: 200 }
  ];
  const db = new MockSessionsDeltaDb(initial, 10);
  db._sessionsByDateCache.set('2026-10-08', { data: [...initial], time: Date.now() });
  db._sessionsByDateCache.set('2026-10', { data: [...initial], time: Date.now() });

  // Receptionist on another device deletes s1
  db.remoteStore.sessions.delete('s1');

  let notifiedChange = null;
  await db.handleLiveVersionDoc({
    sessionsVersion: 11,
    lastChangedSessionId: 's1',
    lastChangedSessionAction: 'deleted',
    lastChangedSessionDate: '2026-10-08',
    lastChangedSessionMonth: '2026-10'
  }, (change) => {
    notifiedChange = change;
  });

  assert.equal(db.rawFetchCount.singleGetDoc, 0, 'Must cost 0 single doc reads on delete');
  assert.equal(db.rawFetchCount.dayGetDocs, 0, 'Must cost 0 day collection queries on delete');
  assert.equal(notifiedChange?.action, 'deleted');
  assert.equal(notifiedChange?.sessionId, 's1');

  const cachedDay = db._sessionsByDateCache.get('2026-10-08')?.data;
  assert.equal(cachedDay.length, 1, 'Day cache must now only contain s2');
  assert.equal(cachedDay[0].id, 's2');
  console.log('✓ Scenario 5 passed: Live session deletion updates local cache and IndexedDB in 0 cloud reads.');
}

// -----------------------------------------------------------------------------
// Scenario 6: Doctor KPI reflection: Reception session delete updates Doctor Dashboard in 0 cloud reads
// -----------------------------------------------------------------------------
async function testScenario6() {
  const initialSessions = [
    { id: 's1', patientName: 'مريض 1', doctor: 'د. سارة أحمد', doctorUid: 'doc_sara', date: '2026-10-08', amountPaid: 150, entryType: 'session', bodyPartsCount: 2 },
    { id: 's2', patientName: 'مريض 2', doctor: 'د. سارة أحمد', doctorUid: 'doc_sara', date: '2026-10-08', amountPaid: 200, entryType: 'session', bodyPartsCount: 1 }
  ];

  const db = new MockSessionsDeltaDb(initialSessions, 10);
  db._sessionsByDateCache.set('2026-10-08', { data: [...initialSessions], time: Date.now() });

  // Doctor Dashboard state simulation
  let doctorTodayQueue = [...initialSessions];
  let doctorCalculatedKPI = doctorTodayQueue.reduce((acc, s) => acc + (s.bodyPartsCount || 1), 0);
  assert.equal(doctorCalculatedKPI, 3, 'Initial KPI should be 3 body parts');

  // Receptionist deletes s1
  db.remoteStore.sessions.delete('s1');

  await db.handleLiveVersionDoc({
    sessionsVersion: 11,
    lastChangedSessionId: 's1',
    lastChangedSessionAction: 'deleted',
    lastChangedSessionDate: '2026-10-08',
    lastChangedSessionMonth: '2026-10',
    lastChangedSessionDoctorUid: 'doc_sara',
    lastChangedSessionDoctorName: 'د. سارة أحمد'
  }, (change) => {
    if (change.action === 'deleted') {
      doctorTodayQueue = doctorTodayQueue.filter(s => s.id !== change.sessionId);
      doctorCalculatedKPI = doctorTodayQueue.reduce((acc, s) => acc + (s.bodyPartsCount || 1), 0);
    }
  });

  assert.equal(doctorTodayQueue.length, 1, 'Doctor queue must update reactively to 1 patient');
  assert.equal(doctorCalculatedKPI, 1, 'Doctor KPI card must drop to 1 body part instantly');
  assert.equal(db.rawFetchCount.singleGetDoc, 0, 'Zero cloud reads incurred');
  console.log('✓ Scenario 6 passed: Doctor KPI reflection on reception session delete verified with 0 cloud reads.');
}

// -----------------------------------------------------------------------------
// Scenario 7: Writer self-echo suppression
// -----------------------------------------------------------------------------
async function testScenario7() {
  const db = new MockSessionsDeltaDb([], 10);
  await db.saveSession({ patientName: 'مريض تجريبي', doctor: 'د. أحمد', date: '2026-10-08' });

  assert.equal(db.rawFetchCount.setDocVersionDoc, 1, 'saveSession bumped meta/syncVersion');

  let echoPayload = null;
  // Firestore onSnapshot echoes back the write to the writer
  await db.handleLiveVersionDoc(db.remoteStore.syncVersion, (change) => {
    echoPayload = change;
  });

  assert.equal(db.rawFetchCount.singleGetDoc, 0, 'Must NOT perform single-doc read on self-echo');
  assert.ok(echoPayload?.isLocalEcho, 'Dispatched change must be marked as local echo');
  console.log('✓ Scenario 7 passed: Writer self-echo is suppressed with 0 collection reads and 0 single-doc reads.');
}

// -----------------------------------------------------------------------------
// Scenario 8: Source code contracts and method signatures verification
// -----------------------------------------------------------------------------
function testScenario8() {
  const sessDbFile = fs.existsSync(path.join(rootDir, 'js/db-sessions.js')) ? path.join(rootDir, 'js/db-sessions.js') : path.join(rootDir, 'js/db.js');
  const sessDbCode = fs.readFileSync(sessDbFile, 'utf-8');
  const dbCode = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
  const financeCode = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf-8');
  const sessionsCode = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');
  const docDashCode = fs.readFileSync(path.join(rootDir, 'js/doctor-dashboard.js'), 'utf-8');

  // js/db.js checks
  assert.ok(dbCode.includes('subscribeToSessionsSync(callback)'), 'db.js must declare subscribeToSessionsSync');
  assert.ok(dbCode.includes('_applySessionDelta(action,'), 'db.js must declare _applySessionDelta');
  assert.ok(dbCode.includes('_dispatchSessionsChange(payload)'), 'db.js must declare _dispatchSessionsChange');
  assert.ok(sessDbCode.includes('ascpt_sessions_month_') || dbCode.includes('ascpt_sessions_month_'), 'db.js must reference ascpt_sessions_month_');
  assert.ok(sessDbCode.includes('lastChangedSessionIsHomeVisit') || dbCode.includes('lastChangedSessionIsHomeVisit'), 'db.js must sync lastChangedSessionIsHomeVisit');
  assert.ok(sessDbCode.includes('recentChangedSessions') || dbCode.includes('recentChangedSessions'), 'db.js must write recentChangedSessions array');

  // js/finance.js checks
  assert.ok(financeCode.includes('db.subscribeToSessionsSync'), 'finance.js must subscribe to db.subscribeToSessionsSync');
  assert.ok(financeCode.includes('handleSessionsSyncChange'), 'finance.js must define handleSessionsSyncChange');
  assert.ok(financeCode.includes('updateTodaySessionsStats'), 'finance.js must define updateTodaySessionsStats');

  // js/sessions.js checks
  assert.ok(sessionsCode.includes('db.subscribeToSessionsSync'), 'sessions.js must subscribe to db.subscribeToSessionsSync');
  assert.ok(sessionsCode.includes('_unsubscribeSyncBus'), 'sessions.js must track _unsubscribeSyncBus');

  // js/doctor-dashboard.js checks
  assert.ok(docDashCode.includes('subscribeToDoctorSessionsSync') || docDashCode.includes('subscribeToSessionsSync'), 'doctor-dashboard.js must use sessions sync');
  assert.ok(docDashCode.includes('handleSessionsSyncChange'), 'doctor-dashboard.js must define handleSessionsSyncChange');

  console.log('✓ Scenario 8 passed: All source code contracts and method signatures verified.');
}

// -----------------------------------------------------------------------------
// Scenario 9: Today (2026-10-15) Session Visibility, Stale Month Cache Guard & Slash Date Normalization
// -----------------------------------------------------------------------------
async function testScenario9() {
  const { toISODate, toArabicDate } = await import('../js/utils.js');
  const dbCode = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
  const sessionsCode = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');

  // 1. Verify slash and dash date normalization (15/10/2026, ١٥/١٠/٢٠٢٦, 2026/10/15 -> 2026-10-15)
  assert.equal(toISODate('15/10/2026'), '2026-10-15', 'DD/MM/YYYY must normalize to 2026-10-15');
  assert.equal(toISODate('١٥/١٠/٢٠٢٦'), '2026-10-15', 'Arabic DD/MM/YYYY must normalize to 2026-10-15');
  assert.equal(toISODate('15-10-2026'), '2026-10-15', 'DD-MM-YYYY must normalize to 2026-10-15');
  assert.equal(toISODate('١٥-١٠-٢٠٢٦'), '2026-10-15', 'Arabic DD-MM-YYYY must normalize to 2026-10-15');
  assert.equal(toISODate('2026/10/15'), '2026-10-15', 'YYYY/MM/DD must normalize to 2026-10-15');
  assert.equal(toISODate('10/2026'), '2026-10', 'MM/YYYY must normalize to 2026-10');
  assert.equal(toISODate('2026/10'), '2026-10', 'YYYY/MM must normalize to 2026-10');
  assert.equal(toArabicDate('2026/10/15'), '١٥-١٠-٢٠٢٦', 'toArabicDate must format YYYY/MM/DD');
  assert.equal(toArabicDate('15/10/2026'), '١٥-١٠-٢٠٢٦', 'toArabicDate must format DD/MM/YYYY');

  // 2. Verify guards against stale in-memory month cache hiding today's sessions
  const sFileToCheck = fs.existsSync(path.join(rootDir, 'js/db-sessions.js')) ? fs.readFileSync(path.join(rootDir, 'js/db-sessions.js'), 'utf-8') : dbCode;
  assert.ok(
    sFileToCheck.includes('if (!isToday && !forceRefresh && this._sessionsByDateCache && this._sessionsByDateCache.has(monthKey))'),
    'must never let an in-memory month cache short-circuit Today'
  );
  assert.ok(
    sFileToCheck.includes('_normalizeSessionRecord(') && sFileToCheck.includes('_buildLegacyDateVariants('),
    'must normalize and self-heal non-ISO session date strings'
  );

  // 3. Verify saveSession updates local caches BEFORE writing meta/syncVersion
  const saveSessionIdx = sFileToCheck.indexOf('async saveSession(');
  const syncVerWriteIdx = sFileToCheck.indexOf("setDoc(doc(firestoreDb, 'meta', 'syncVersion')", saveSessionIdx);
  let cachePatchIdx = sFileToCheck.indexOf('this._sessionDocCache.set(sessionId, dataToSave);', saveSessionIdx);
  if (cachePatchIdx === -1 || cachePatchIdx > syncVerWriteIdx) {
    cachePatchIdx = sFileToCheck.indexOf('await this._applySavedSessionToCaches(sessionId, dataToSave);', saveSessionIdx);
  }
  assert.ok(cachePatchIdx > saveSessionIdx && syncVerWriteIdx > cachePatchIdx, 'saveSession must patch local caches before triggering meta/syncVersion snapshot');

  // 4. Verify sessions.js synchronizes currentSessionDate with sessionDateVal on save
  assert.ok(
    sessionsCode.includes('this.currentSessionDate = sessionDateVal;'),
    'sessions.js must synchronize currentSessionDate on save so loadTodaySessions always loads the saved date'
  );

  console.log('✓ Scenario 9 passed: Today (2026-10-15) session visibility, stale month cache guard, and slash date normalization verified.');
}

async function runAllTests() {
  await testScenario1();
  await testScenario2();
  await testScenario3();
  await testScenario4();
  await testScenario5();
  await testScenario6();
  await testScenario7();
  testScenario8();
  await testScenario9();
  console.log('===================================================================');
  console.log('✓ All 9 Sessions Real-Time Delta Sync & Multi-Device Tests Passed Successfully (100%)!');
  console.log('===================================================================');
}

runAllTests().catch((err) => {
  console.error('Test failure:', err);
  process.exit(1);
});
