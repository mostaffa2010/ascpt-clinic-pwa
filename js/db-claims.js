// ========================================================
// ASCPT - Database Insurance Claims & Settlements Module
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
  increment
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { withOfflineStallGuard, shouldQueueOffline, enqueueOp } from './offline-queue.js';
import { idbCache } from './db.js';
import { toISODate } from './utils.js';

export class DbClaimsManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get CACHE_TTL() {
    return this.db.CACHE_TTL;
  }

  get _lettersCache() {
    return this.db._lettersCache;
  }
  set _lettersCache(val) {
    this.db._lettersCache = val;
  }

  get _allLettersCache() {
    return this.db._allLettersCache;
  }
  set _allLettersCache(val) {
    this.db._allLettersCache = val;
  }

  get _allLettersLastFetch() {
    return this.db._allLettersLastFetch;
  }
  set _allLettersLastFetch(val) {
    this.db._allLettersLastFetch = val;
  }

  get _insuranceSettlementsCache() {
    return this.db._insuranceSettlementsCache;
  }
  set _insuranceSettlementsCache(val) {
    this.db._insuranceSettlementsCache = val;
  }

  get _cashHandoffCache() {
    return this.db._cashHandoffCache;
  }
  set _cashHandoffCache(val) {
    this.db._cashHandoffCache = val;
  }

  get _suppressNextOwnInsuranceSettlementsVersionEvent() {
    return this.db._suppressNextOwnInsuranceSettlementsVersionEvent;
  }
  set _suppressNextOwnInsuranceSettlementsVersionEvent(val) {
    this.db._suppressNextOwnInsuranceSettlementsVersionEvent = val;
  }

  get _suppressNextOwnInsuranceClaimsVersionEvent() {
    return this.db._suppressNextOwnInsuranceClaimsVersionEvent;
  }
  set _suppressNextOwnInsuranceClaimsVersionEvent(val) {
    this.db._suppressNextOwnInsuranceClaimsVersionEvent = val;
  }

  ensureConnected() {
    return this.db.ensureConnected();
  }

  _runInflight(key, fn) {
    return this.db._runInflight(key, fn);
  }

  _patchInsuranceSettlementCaches(settlement, targetId, dateStr, monthStr, action) {
    return this.db._patchInsuranceSettlementCaches(settlement, targetId, dateStr, monthStr, action);
  }

  _insuranceSettlementIdbKey(cacheKey) {
    return this.db._insuranceSettlementIdbKey(cacheKey);
  }

  _removeInsuranceSettlementFromPersistentCache(targetId, dateStr, monthStr) {
    return this.db._removeInsuranceSettlementFromPersistentCache(targetId, dateStr, monthStr);
  }

    // ================= 10. Insurance Renewal Letters (append-only archive & Scoped Cache) =================
  // Local cache bookkeeping for an appended letter (append-only archive).
  // Shared by online add and offline-queue paths so lists update instantly.
  _patchLetterToCaches(payload) {
    if (payload.patientId) {
      if (this._lettersCache.has(payload.patientId)) {
        const cached = this._lettersCache.get(payload.patientId);
        if (Array.isArray(cached.data)) {
          cached.data = [payload, ...cached.data.filter(l => l.id !== payload.id)];
          cached.time = Date.now();
        }
      } else {
        this._lettersCache.set(payload.patientId, { data: [payload], time: Date.now() });
      }
    }
    if (this._allLettersCache && Array.isArray(this._allLettersCache)) {
      this._allLettersCache = [payload, ...this._allLettersCache.filter(l => l.id !== payload.id)];
      this._allLettersLastFetch = Date.now();
    }
  }

  async addInsuranceLetter(letterData) {
    this.ensureConnected();
    // Respect a pre-generated id (offline-queue replay) so replays never duplicate.
    const letterId = (letterData && letterData.id) || doc(collection(firestoreDb, 'insurance_letters')).id;
    const ref = doc(firestoreDb, 'insurance_letters', letterId);
    const payload = {
      ...letterData,
      id: letterId,
      createdAt: (letterData && letterData.createdAt) || new Date().toISOString()
    };
    try {
      await withOfflineStallGuard(setDoc(ref, payload), 4500);

      // Update scoped letters cache in-place (0 reads)
      this._patchLetterToCaches(payload);

      if (payload.patientId) {
        try {
          this.db._suppressNextOwnPatientsVersionEvent = true;
          await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
            patientsVersion: increment(1),
            lastChangedPatientId: payload.patientId,
            lastChangedPatientAction: 'updated',
            lastSyncTimestamp: new Date().toISOString()
          }, { merge: true }), 4500);
          if (typeof this.db._lastSeenPatientsVersion === 'number') {
            this.db._lastSeenPatientsVersion++;
            try { await idbCache.set('ascpt_patients_cached_version', this.db._lastSeenPatientsVersion); } catch (_) {}
          }
        } catch (_) {}
      }

      return payload;
    } catch (err) {
      // Offline safety net (phase 3: money): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'letter-add', docId: letterId, input: payload, userName: '' });
          this._patchLetterToCaches(payload);
          return { ...payload, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Add insurance letter error:', err);
      throw err;
    }
  }

  async getInsuranceLetters(patientId = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Scoped single-patient lookup with in-memory caching (Zero unbounded reads!)
    if (patientId) {
      const cached = this._lettersCache.get(patientId);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }
      try {
        const q = query(
          collection(firestoreDb, 'insurance_letters'),
          where('patientId', '==', patientId)
        );
        const snap = await getDocs(q);
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        this._lettersCache.set(patientId, { data: list, time: now });
        return [...list];
      } catch (err) {
        if (cached) return [...cached.data];
        console.error('Firestore getInsuranceLetters scoped error:', err);
        return [];
      }
    }

    // 2. Unbounded all-letters query (only for full backup & export) with caching
    if (!forceRefresh && this._allLettersCache && (now - this._allLettersLastFetch < this.CACHE_TTL)) {
      return [...this._allLettersCache];
    }
    try {
      const snap = await getDocs(collection(firestoreDb, 'insurance_letters'));
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      this._allLettersCache = all;
      this._allLettersLastFetch = now;
      return [...all];
    } catch (err) {
      if (this._allLettersCache) return [...this._allLettersCache];
      console.error('Firestore getInsuranceLetters full error:', err);
      return [];
    }
  }

  // ================= 8. Insurance Claim Settlements (Zero-Cost Scoped & Cached) =================
  async getInsuranceSettlements(dateStr = null, monthStr = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();
    if (monthStr && typeof monthStr === 'string') {
      monthStr = toISODate(monthStr) || monthStr.trim();
      const mm = monthStr.match(/^(\d{4})-(\d{1,2})$/);
      if (mm) monthStr = mm[1] + '-' + mm[2].padStart(2, '0');
    }
    if (!this._insuranceSettlementsCache) this._insuranceSettlementsCache = new Map();

    const cacheKey = dateStr ? `d_${dateStr}` : (monthStr ? `m_${monthStr}` : 'all');
    const cached = this._insuranceSettlementsCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
      return [...cached.data];
    }

    // IndexedDB first: keep the existing local-first architecture.
    if (!forceRefresh) {
      try {
        const local = await idbCache.get(this._insuranceSettlementIdbKey(cacheKey));
        if (Array.isArray(local)) {
          this._insuranceSettlementsCache.set(cacheKey, { data: local, time: now });
          return [...local];
        }
      } catch (_) {}
    }

    // Zero-cost extraction from a cached month.
    if (dateStr && dateStr.length >= 7) {
      const parentMonthKey = `m_${dateStr.substring(0, 7)}`;
      const monthCached = this._insuranceSettlementsCache.get(parentMonthKey);
      if (!forceRefresh && monthCached && (now - monthCached.time < this.CACHE_TTL)) {
        const dayList = (monthCached.data || []).filter(s => s.settlementDate === dateStr);
        this._insuranceSettlementsCache.set(cacheKey, { data: dayList, time: now });
        try { await idbCache.set(this._insuranceSettlementIdbKey(cacheKey), dayList); } catch (_) {}
        return [...dayList];
      }
    }

    try {
      let q;
      if (dateStr) {
        q = query(
          collection(firestoreDb, 'insurance_settlements'),
          where('settlementDate', '==', dateStr)
        );
      } else if (monthStr) {
        const startOfMonth = `${monthStr}-01`;
        const endOfMonth = `${monthStr}-31`;
        q = query(
          collection(firestoreDb, 'insurance_settlements'),
          where('settlementDate', '>=', startOfMonth),
          where('settlementDate', '<=', endOfMonth)
        );
      } else {
        q = query(
          collection(firestoreDb, 'insurance_settlements'),
          orderBy('settlementDate', 'desc'),
          limit(100)
        );
      }
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      this._insuranceSettlementsCache.set(cacheKey, { data: list, time: now });
      try { await idbCache.set(this._insuranceSettlementIdbKey(cacheKey), list); } catch (_) {}
      return [...list];
    } catch (err) {
      if (cached) return [...cached.data];
      try {
        const local = await idbCache.get(this._insuranceSettlementIdbKey(cacheKey));
        if (Array.isArray(local)) return [...local];
      } catch (_) {}
      console.warn('Firestore getInsuranceSettlements error:', err.message);
      return [];
    }
  }

  async saveInsuranceSettlement(settlementData, currentUser) {
    this.ensureConnected();
    const settlementId = settlementData.id || doc(collection(firestoreDb, 'insurance_settlements')).id;
    const dataToSave = {
      ...settlementData,
      id: settlementId,
      time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      recordedBy: currentUser?.name || 'مدير المركز',
      createdAt: new Date().toISOString()
    };

    try {
      const existing = settlementData.id ? await withOfflineStallGuard(getDoc(doc(firestoreDb, 'insurance_settlements', settlementId)), 2500).catch(() => null) : null;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'insurance_settlements', settlementId), dataToSave), 4500);

      // Patch this device immediately; other devices receive the version pulse below.
      this._patchInsuranceSettlementCaches(
        dataToSave,
        settlementId,
        dataToSave.settlementDate,
        dataToSave.settlementDate?.substring(0, 7),
        existing?.exists() ? 'updated' : 'created'
      );

      this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceSettlementsVersion: increment(1),
        lastChangedInsuranceSettlementId: settlementId,
        lastChangedInsuranceSettlementAction: existing?.exists() ? 'updated' : 'created',
        lastChangedInsuranceSettlementDate: dataToSave.settlementDate || null,
        lastChangedInsuranceSettlementPreviousDate: existing?.exists() ? (existing.data()?.settlementDate || null) : null,
        lastChangedInsuranceSettlementMonth: dataToSave.settlementDate ? dataToSave.settlementDate.substring(0, 7) : null,
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true }), 4500);

      this.db?._dispatchInsuranceSettlementsChange?.({
        action: existing?.exists() ? 'updated' : 'created',
        settlement: dataToSave,
        settlementId,
        date: dataToSave.settlementDate || null,
        month: dataToSave.settlementDate ? dataToSave.settlementDate.substring(0, 7) : null,
        isLocalWrite: true
      });

      return dataToSave;
    } catch (err) {
      // Offline safety net (phase 3: money): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'settlement-save', docId: settlementId, input: dataToSave, userName: currentUser?.name || '' });
          this._patchInsuranceSettlementCaches(
            dataToSave,
            settlementId,
            dataToSave.settlementDate,
            dataToSave.settlementDate?.substring(0, 7),
            'created'
          );
          return { ...dataToSave, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Save insurance settlement error:', err);
      throw err;
    }
  }

  async deleteInsuranceSettlement(settlementId) {
    this.ensureConnected();
    let existing = null;
    try {
      existing = await withOfflineStallGuard(getDoc(doc(firestoreDb, 'insurance_settlements', settlementId)), 2500).catch(() => null);
    } catch (_) {}
    const oldDate = existing?.exists() ? existing.data()?.settlementDate : null;
    const oldMonth = oldDate ? oldDate.substring(0, 7) : null;
    try {
      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'insurance_settlements', settlementId)), 4500);

      this._patchInsuranceSettlementCaches(null, settlementId, oldDate, oldMonth, 'deleted');

      this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceSettlementsVersion: increment(1),
        lastChangedInsuranceSettlementId: settlementId,
        lastChangedInsuranceSettlementAction: 'deleted',
        lastChangedInsuranceSettlementDate: oldDate,
        lastChangedInsuranceSettlementPreviousDate: oldDate,
        lastChangedInsuranceSettlementMonth: oldMonth,
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true }), 4500);
      this.db?._dispatchInsuranceSettlementsChange?.({
        action: 'deleted',
        settlementId,
        date: oldDate,
        month: oldMonth,
        isLocalWrite: true
      });
      return { deleted: true, id: settlementId };
    } catch (err) {
      // Offline safety net (phase 3: money): queue the delete, hide locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'settlement-delete', docId: settlementId, input: {}, userName: '' });
          this._patchInsuranceSettlementCaches(null, settlementId, oldDate, oldMonth, 'deleted');
          return { deleted: true, id: settlementId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Delete insurance settlement error:', err);
      throw err;
    }
  }

  // ================= 8.ب. Cash Safe Drawer Handoffs (سجل تسليم عهدة النقدية) =================
  async getCashHandoff(dateStr) {
    if (!dateStr) return null;
    this.ensureConnected();
    const now = Date.now();
    if (!this._cashHandoffCache) this._cashHandoffCache = new Map();
    const cached = this._cashHandoffCache.get(dateStr);
    if (cached && (now - cached.time < this.CACHE_TTL)) {
      return cached.data;
    }

    return this._runInflight('cash_handoff_' + dateStr, async () => {
      try {
        const snap = await getDoc(doc(firestoreDb, 'cash_handoffs', dateStr));
        const data = snap.exists() ? snap.data() : null;
        this._cashHandoffCache.set(dateStr, { data, time: Date.now() });
        return data;
      } catch (err) {
        console.warn('Get cash handoff notice:', err.message);
        try {
          const local = localStorage.getItem('ascpt_cash_handoff_' + dateStr);
          return local ? JSON.parse(local) : null;
        } catch (_) {
          return null;
        }
      }
    });
  }

  async saveCashHandoff(handoffData, currentUser) {
    this.ensureConnected();
    const now = new Date(); const dateStr = handoffData.date || (now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0"));
    const dataToSave = {
      ...handoffData,
      date: dateStr,
      time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      handedBy: currentUser?.name || 'الاستقبال',
      handedByUid: currentUser?.uid || '',
      updatedAt: new Date().toISOString()
    };
    try {
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'cash_handoffs', dateStr), dataToSave), 4500);
      if (!this._cashHandoffCache) this._cashHandoffCache = new Map();
      this._cashHandoffCache.set(dateStr, { data: dataToSave, time: Date.now() });
      try {
        localStorage.setItem('ascpt_cash_handoff_' + dateStr, JSON.stringify(dataToSave));
      } catch (_) {}
      try {
        this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          insuranceSettlementsVersion: increment(1),
          lastChangedInsuranceSettlementId: null,
          lastChangedInsuranceSettlementAction: 'handoff_updated',
          lastChangedInsuranceSettlementDate: dateStr,
          lastChangedInsuranceSettlementMonth: dateStr.substring(0, 7),
          lastSyncTimestamp: new Date().toISOString()
        }, { merge: true }), 4500);
      } catch (_) {}
      this.db?._dispatchInsuranceSettlementsChange?.({
        action: 'handoff_updated',
        date: dateStr,
        month: dateStr.substring(0, 7)
      });
      return dataToSave;
    } catch (err) {
      // Offline safety net (phase 3: money): queue keyed by date (natural id, merge-safe).
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'handoff-save', docId: dateStr, input: dataToSave, userName: currentUser?.name || '' });
          if (!this._cashHandoffCache) this._cashHandoffCache = new Map();
          this._cashHandoffCache.set(dateStr, { data: dataToSave, time: Date.now() });
          return { ...dataToSave, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Save cash handoff notice:', err);
      try {
        localStorage.setItem('ascpt_cash_handoff_' + dateStr, JSON.stringify(dataToSave));
      } catch (_) {}
      return dataToSave;
    }
  }

  // ================= 8.أ. Insurance Claims (سجل مطالبات التأمين الصادرة) =================
  async getInsuranceClaims(companyName = null) {
    this.ensureConnected();
    try {
      let q;
      if (companyName && companyName !== 'all') {
        q = query(
          collection(firestoreDb, 'insurance_claims'),
          where('companyName', '==', companyName)
        );
      } else {
        q = query(
          collection(firestoreDb, 'insurance_claims'),
          orderBy('createdAt', 'desc'),
          limit(100)
        );
      }
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return list;
    } catch (err) {
      console.warn('Firestore getInsuranceClaims error:', err.message);
      return [];
    }
  }

  async saveInsuranceClaim(claimData, currentUser) {
    this.ensureConnected();
    const claimId = claimData.id || doc(collection(firestoreDb, 'insurance_claims')).id;
    const dataToSave = {
      ...claimData,
      id: claimId,
      recordedBy: currentUser?.name || 'مدير المركز',
      recordedByUid: currentUser?.uid || '',
      createdAt: claimData.createdAt || new Date().toISOString()
    };

    try {
      const existing = claimData.id
        ? await withOfflineStallGuard(getDoc(doc(firestoreDb, 'insurance_claims', claimId)), 2500).catch(() => null)
        : null;

      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'insurance_claims', claimId), dataToSave, { merge: true }), 4500);

      this._suppressNextOwnInsuranceClaimsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceClaimsVersion: increment(1),
        lastChangedInsuranceClaimId: claimId,
        lastChangedInsuranceClaimAction: existing?.exists() ? 'updated' : 'created',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true }), 4500);

      return dataToSave;
    } catch (err) {
      // Offline safety net (phase 3: money): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'claim-save', docId: claimId, input: dataToSave, userName: currentUser?.name || '' });
          return { ...dataToSave, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Save insurance claim error:', err);
      throw err;
    }
  }

  async updateInsuranceClaim(claimId, updateData) {
    this.ensureConnected();
    try {
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'insurance_claims', claimId), updateData, { merge: true }), 4500);

      this._suppressNextOwnInsuranceClaimsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceClaimsVersion: increment(1),
        lastChangedInsuranceClaimId: claimId,
        lastChangedInsuranceClaimAction: 'updated',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true }), 4500);

      return true;
    } catch (err) {
      // Offline safety net (phase 3: money): queue + replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'claim-update', docId: claimId, input: updateData, userName: '' });
          return { updated: true, id: claimId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Update insurance claim error:', err);
      throw err;
    }
  }

  async deleteInsuranceClaim(claimId) {
    this.ensureConnected();
    try {
      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'insurance_claims', claimId)), 4500);

      this._suppressNextOwnInsuranceClaimsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceClaimsVersion: increment(1),
        lastChangedInsuranceClaimId: claimId,
        lastChangedInsuranceClaimAction: 'deleted',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true }), 4500);
      return { deleted: true, id: claimId };
    } catch (err) {
      // Offline safety net (phase 3: money): queue the delete, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'claim-delete', docId: claimId, input: {}, userName: '' });
          return { deleted: true, id: claimId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Delete insurance claim error:', err);
      throw err;
    }
  }


}
