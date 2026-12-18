import { DbSessionsManager } from './db-sessions.js';
import { DbPatientsManager } from './db-patients.js';
import { DbUsersManager } from './db-users.js';
import { DbExpensesManager } from './db-expenses.js';
import { DbProgramsManager } from './therapeutic-programs.js';
import { DbAppointmentsManager } from './db-appointments.js';
import { DbAuditManager } from './db-audit.js';
import { DbClaimsManager } from './db-claims.js';
import { DbOptionsManager } from './db-options.js';
import { DbBackupManager } from './db-backup.js';
// ========================================================
// ASCPT - Authoritative Cloud Firestore Data Access Layer
// Single Source of Truth: Firestore + Built-in IndexedDB Persistence
// No Parallel LocalStorage Fallback for Authoritative Clinical Records
// ========================================================

import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  where,
  writeBatch,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb, firebaseAuth, isConfigured } from './firebase-init.js';
import { isOfflineNow, enqueueOfflineSession, enqueueOp, peekOfflineQueue, removeOfflineOp, getOfflineQueueCount, noteOfflineReplayFailure, withOfflineStallGuard, buildReplayInput, shouldQueueOffline, recordReplayResult } from './offline-queue.js';
import { CLINIC_CONFIG, DEFAULT_CLINICAL_PROGRAMS, applyConfigOverrides } from './clinic-config.js';
import { cleanDoctorName, formatDoctorName, sortDoctorsByRank, isDoctorExamining, getLocalDateStr, isDoctorMatch, normalizeArabic, toISODate, toArabicDigits } from './utils.js';

export function cleanFirestoreData(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const cleaned = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    if (typeof val === 'number' && isNaN(val)) {
      cleaned[key] = 0;
    } else if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      cleaned[key] = cleanFirestoreData(val);
    } else {
      cleaned[key] = val;
    }
  }
  return cleaned;
}

export function getLocalTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}


// ========================================================
// Lightweight Asynchronous IndexedDB Cache Engine
// Zero-dependency, Non-blocking, Unlimited Storage (> 1GB)
// With Graceful Fallback to Web Storage / Memory
// ========================================================
class AsyncIdbCache {
  constructor(dbName = 'ascpt_local_store', storeName = 'cache_entries') {
    this.dbName = dbName;
    this.storeName = storeName;
    this._dbPromise = null;
  }

  _getDb() {
    if (this._dbPromise) return this._dbPromise;
    if (typeof window === 'undefined' || !window.indexedDB) {
      return Promise.resolve(null);
    }
    this._dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  async get(key) {
    try {
      const db = await this._getDb();
      if (!db) return this._fallbackGet(key);
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.storeName, 'readonly');
          const store = tx.objectStore(this.storeName);
          const req = store.get(key);
          req.onsuccess = () => {
            if (req.result !== undefined && req.result !== null) {
              resolve(req.result);
            } else {
              resolve(this._fallbackGet(key));
            }
          };
          req.onerror = () => resolve(this._fallbackGet(key));
        } catch (_) {
          resolve(this._fallbackGet(key));
        }
      });
    } catch (_) {
      return this._fallbackGet(key);
    }
  }

  async set(key, value) {
    try {
      const db = await this._getDb();
      if (!db) {
        this._fallbackSet(key, value);
        return;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.storeName, 'readwrite');
          const store = tx.objectStore(this.storeName);
          store.put(value, key);
          tx.oncomplete = () => {
            this._fallbackSet(key, value);
            resolve();
          };
          tx.onerror = () => {
            this._fallbackSet(key, value);
            resolve();
          };
        } catch (_) {
          this._fallbackSet(key, value);
          resolve();
        }
      });
    } catch (_) {
      this._fallbackSet(key, value);
    }
  }

  async remove(key) {
    try {
      const db = await this._getDb();
      if (db) {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(key);
      }
    } catch (_) {}
    this._fallbackRemove(key);
  }

  async removeByPrefix(prefix) {
    if (!prefix || typeof prefix !== 'string') return;
    try {
      const db = await this._getDb();
      if (db) {
        await new Promise((resolve) => {
          try {
            const tx = db.transaction(this.storeName, 'readwrite');
            const store = tx.objectStore(this.storeName);
            if (typeof store.getAllKeys === 'function') {
              const req = store.getAllKeys();
              req.onsuccess = () => {
                const keys = req.result || [];
                keys.forEach(k => {
                  if (typeof k === 'string' && k.startsWith(prefix)) {
                    store.delete(k);
                  }
                });
                resolve();
              };
              req.onerror = () => resolve();
            } else {
              resolve();
            }
          } catch (_) {
            resolve();
          }
        });
      }
    } catch (_) {}
    this._fallbackRemoveByPrefix(prefix);
  }

  _fallbackGet(key) {
    try {
      const s = sessionStorage.getItem(key);
      if (s) return JSON.parse(s);
    } catch (_) {}
    try {
      const l = localStorage.getItem(key);
      if (l) return JSON.parse(l);
    } catch (_) {}
    return null;
  }

  _fallbackSet(key, value) {
    try {
      const str = typeof value === 'string' ? value : JSON.stringify(value);
      sessionStorage.setItem(key, str);
    } catch (_) {}
  }

  _fallbackRemove(key) {
    try { sessionStorage.removeItem(key); } catch (_) {}
    try { localStorage.removeItem(key); } catch (_) {}
  }

  _fallbackRemoveByPrefix(prefix) {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(prefix)) sessionStorage.removeItem(k);
      }
    } catch (_) {}
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) localStorage.removeItem(k);
      }
    } catch (_) {}
  }
}

export const idbCache = new AsyncIdbCache();

class FirestoreDatabaseService {
  constructor() {
    this.purgeLegacyDemoStorage();
    this.clinicalOptionsCache = null;
    this.insuranceCompaniesCache = null;
    this.clinicalProgramsCache = null;
    this._optionsLoaded = false;
    try {
      const storedClinical = localStorage.getItem('ascpt_cached_clinical_options');
      const storedIns = localStorage.getItem('ascpt_cached_insurance_companies');
      const storedPrograms = localStorage.getItem('ascpt_cached_clinical_programs');
      if (storedClinical) this.clinicalOptionsCache = JSON.parse(storedClinical);
      if (storedIns) this.insuranceCompaniesCache = JSON.parse(storedIns);
      if (storedPrograms) this.clinicalProgramsCache = JSON.parse(storedPrograms);
      const storedProgramsVer = localStorage.getItem('ascpt_programs_cached_version') || localStorage.getItem('ascpt_programs_cached_sig');
      if (storedClinical && storedIns && storedPrograms && storedProgramsVer) this._optionsLoaded = true;
    } catch (_) {}

    // High-performance Zero-Cost in-memory data store (prevents redundant Firestore billing)
    this._patientsCache = null;
    this._patientsLastFetch = 0;
    this._sessionsCache = null;
    this._sessionsLastFetch = 0;
    this._homeVisitsCache = null;
    this._homeVisitsLastFetch = 0;
    this._homeVisitsCache = null;
    this._homeVisitsLastFetch = 0;
    this._expensesCache = null;
    this._expensesLastFetch = 0;
    this._usersCache = null;
    this._usersLastFetch = 0;
    this._appointmentsCache = null;
    this._appointmentsLastFetch = 0;
    this._auditCache = null;
    this._auditLastFetch = 0;
    if (this._sessionsByDoctorCache) {
      this._sessionsByDoctorCache.clear();
    }
    this._shiftOverridesCache = null;
    this._shiftOverridesLastFetch = 0;
    this._claimsCache = null;
    this._claimsLastFetch = 0;
    this._settlementsCache = null;
    this._settlementsLastFetch = 0;
    this._lettersCache = new Map();
    this._allLettersCache = null;
    this._allLettersLastFetch = 0;

    // Version-Doc Tracking for Zero-Cost Real-Time Sync
    this._lastSeenPatientsVersion = null;
    this._lastSeenAppointmentsVersion = null;
    this._lastSeenExpensesVersion = null;
    this._suppressNextOwnExpensesVersionEvent = false;
    this._insuranceSettlementsListeners = new Set();
    this._insuranceClaimsListeners = new Set();
    this._lastSeenInsuranceClaimsVersion = null;
    this._suppressNextOwnInsuranceClaimsVersionEvent = false;
    this._lastSeenInsuranceSettlementsVersion = null;
    this._optionsLoaded = false;
    this._programsCloudVerified = false;
    this._suppressNextOwnInsuranceSettlementsVersionEvent = false;
    this._insuranceSettlementsPulseInitialized = false;
    this._expensesListeners = new Set();
    this._expensesUnsubscribe = null;
    // Centralized Sync Bus Pulse Engine (Zero-Waste Single onSnapshot Architecture)
    this._syncBusUnsubscribe = null;
    this._syncBusSubscribers = new Set();
    this._patientsListeners = new Set();
    this._appointmentsListeners = new Set();
    this._insuranceClaimsListeners = this._insuranceClaimsListeners || new Set();
    this._insuranceSettlementsListeners = this._insuranceSettlementsListeners || new Set();
    this._programsListeners = new Set();
    this._settingsListeners = new Set();
    this._optionsListeners = new Set();
    this._patientsPulseInitialized = false;
    this._sessionsPulseInitialized = false;
    this._expensesPulseInitialized = false;
    this._appointmentsPulseInitialized = false;
    this._programsPulseInitialized = false;
    this._settingsPulseInitialized = false;
    this._optionsPulseInitialized = false;
    this._lastSeenProgramsVersion = null;
    this._lastSeenProgramPulseSig = null;
    this._programsCloudVerified = false;
    this._lastSeenSettingsVersion = null;
    this._lastSeenOptionsVersion = null;
    this._suppressNextOwnProgramsVersionEvent = false;
    this._suppressNextOwnSettingsVersionEvent = false;
    this._suppressNextOwnOptionsVersionEvent = false;
    // Phase 2: Inflight request deduplication & cash handoff cache
    this._inflightPromises = new Map();
    this._cashHandoffCache = new Map();
    this._suppressNextOwnPatientsVersionEvent = false;
    this._suppressNextOwnAppointmentsVersionEvent = false;

    // Advanced Scoped Caches for Zero-Cost Reads
    this._sessionsByDateCache = new Map();
    this._todaySessionsListeners = new Map();
    this._sessionsByPatientCache = new Map();
    this._sessionsByDoctorCache = new Map();
    this._lastSeenSessionsVersion = null;
    this._suppressNextOwnSessionsVersionEvent = false;
    this._sessionsListeners = new Set();
    this._sessionsUnsubscribe = null;
    this._expensesByDateCache = new Map();
    this._insuranceSettlementsCache = new Map();
    this._sessionDocCache = new Map();
    this._homeVisitsByMonthCache = new Map();
    this._shiftOverridesByDateCache = new Map();

    this.backupManager = new DbBackupManager(this);
    this.optionsManager = new DbOptionsManager(this);
    this.claimsManager = new DbClaimsManager(this);
    this.auditManager = new DbAuditManager(this);
    this.appointmentsManager = new DbAppointmentsManager(this);
    this.programsManager = new DbProgramsManager(this);
    this.expensesManager = new DbExpensesManager(this);
    this.usersManager = new DbUsersManager(this);
    this.patientsManager = new DbPatientsManager(this);
    this.sessionsManager = new DbSessionsManager(this);

    // Cache TTL in ms
    this.CACHE_TTL = 300000; // 5 minutes operational cache
    this.PATIENTS_CACHE_TTL = 900000; // 15 minutes patients cache
    this.USERS_CACHE_TTL = 3600000; // 1 hour users/doctors cache
    this.APPT_CACHE_TTL = 86400000; // 24 hours persistent appointments cache (real-time synced via meta/syncVersion)
    this.MONTH_CACHE_TTL = 21600000; // 6 hours for month sessions cache (patched real-time by today sessions)

    // Note: Cloud options sync is executed once user authenticates (auth.init in app.js)
    // to strictly adhere to Firestore security rules (allow read: if isUserActive())
  }

  invalidateAllCaches() {
    this._patientsCache = null;
    this._patientsLastFetch = 0;
    this._sessionsCache = null;
    this._sessionsLastFetch = 0;
    this._expensesCache = null;
    this._expensesLastFetch = 0;
    this._usersCache = null;
    this._usersLastFetch = 0;
    this._appointmentsCache = null;
    this._appointmentsLastFetch = 0;
    this._auditCache = null;
    this._auditLastFetch = 0;
    this._shiftOverridesCache = null;
    this._shiftOverridesLastFetch = 0;
    this._claimsCache = null;
    this._claimsLastFetch = 0;
    this._settlementsCache = null;
    this._settlementsLastFetch = 0;
    this._lettersCache.clear();
    this._allLettersCache = null;
    this._allLettersLastFetch = 0;
    this._lastSeenPatientsVersion = null;
    this._lastSeenAppointmentsVersion = null;
    this._sessionsByDateCache.clear();
    this._sessionsByPatientCache.clear();
    this._expensesByDateCache.clear();
    this._sessionDocCache.clear();
    if (this._homeVisitsByMonthCache) this._homeVisitsByMonthCache.clear();
    if (this._shiftOverridesByDateCache) this._shiftOverridesByDateCache.clear();
    if (this._insuranceSettlementsCache) this._insuranceSettlementsCache.clear();
    this._lastSeenInsuranceSettlementsVersion = null;
    try {
      idbCache.remove('ascpt_cached_home_visits');
      idbCache.remove('ascpt_home_visits_last_sync');
      idbCache.remove('ascpt_cached_users');
      idbCache.remove('ascpt_cached_patients');
      idbCache.remove('ascpt_patients_last_sync');
      idbCache.remove('ascpt_cached_appointments');
      localStorage.removeItem('ascpt_cached_users');
      sessionStorage.removeItem('ascpt_cached_patients');
      sessionStorage.removeItem('ascpt_patients_last_sync');
      localStorage.removeItem('ascpt_cached_appointments');
    } catch (_) {}
  }

  /**
   * Comprehensive on-demand synchronization across ALL application domains:
   * 1. Flushes any locally queued offline mutations (sessions, patients, appointments, expenses, settlements, claims, handoffs).
   * 2. Invalidates stale in-memory & IndexedDB caches across all modules.
   * 3. Refreshes Clinic Settings, Clinical Options, Insurance Companies, Clinical Programs, Doctors/Staff,
   *    Patients & Clinical Sheets, Scoped Today/Monthly Sessions, Home Visits, Scoped Today/Monthly Expenses,
   *    Appointments/Slots/Shift Overrides, and Insurance Claims/Letters/Settlements/Cash Handoffs.
   * 4. Re-aligns meta/syncVersion counters and ensures the real-time Sync Bus is active.
   */
  async syncAllDataNow() {
    return this._runInflight('manual_sync_all_domains', async () => {
      let replayedCount = 0;

      // Step 1: Flush offline outbox first so local writes reach Firestore before reading
      try {
        if (typeof this.getOfflineSessionQueueCount === 'function' && this.getOfflineSessionQueueCount() > 0) {
          const replayRes = await this.replayOfflineSessionQueue();
          if (replayRes && typeof replayRes.sent === 'number') {
            replayedCount = replayRes.sent;
          }
        }
      } catch (replayErr) {
        console.warn('Manual sync offline replay notice:', replayErr);
      }

      // Step 2: Clear in-memory and IndexedDB domain caches
      this.invalidateAllCaches();
      this.clinicSettingsCache = null;
      if (this.optionsManager) {
        this.optionsManager._optionsLoaded = false;
      }
      if (this.claimsManager) {
        if (this.claimsManager._cashHandoffCache) this.claimsManager._cashHandoffCache.clear();
        if (this.claimsManager._lettersCache) this.claimsManager._lettersCache.clear();
      }
      try {
        await Promise.allSettled([
          idbCache.removeByPrefix('ascpt_sessions_date_'),
          idbCache.removeByPrefix('ascpt_sessions_month_'),
          idbCache.removeByPrefix('ascpt_doc_sessions_'),
          idbCache.removeByPrefix('ascpt_patient_sessions_'),
          idbCache.removeByPrefix('ascpt_cached_expenses_'),
          idbCache.removeByPrefix('ascpt_insurance_settlements_'),
          idbCache.remove('ascpt_cached_clinical_programs'),
          idbCache.remove('ascpt_cached_clinic_settings'),
          idbCache.remove('ascpt_cached_clinical_options'),
          idbCache.remove('ascpt_cached_insurance_companies')
        ]);
      } catch (_) {}

      const todayStr = getLocalTodayDateStr();
      const monthStr = todayStr.substring(0, 7);
      const curUser = (typeof window !== 'undefined' && window.auth && typeof window.auth.getCurrentUser === 'function')
        ? window.auth.getCurrentUser()
        : null;
      const isDoctorRole = curUser?.role === 'doctor';

      // Step 3: Fetch fresh data across all permitted domains in parallel (role-scoped to avoid forbidden reads & excess quota)
      const syncTasks = [
        this.getClinicSettings(true),
        this.syncAndSeedCloudOptions(true),
        this.fetchClinicalProgramsFromCloud(),
        this.getUsers(true),
        this.getPatients(true),
        this.getSessions(todayStr, true),
        isDoctorRole
          ? this.getSessionsForDoctor(curUser.uid, curUser.name || '', monthStr, true)
          : this.getSessions(monthStr, true),
        this.getHomeVisits(true),
        this.getAppointments(true),
        this.getAppointmentSlots(true),
        this.getShiftOverrides(todayStr, true),
        this.getInsuranceSettlements(todayStr, monthStr, true),
        this.getInsuranceClaims()
      ];
      if (!isDoctorRole) {
        syncTasks.push(
          this.getExpenses(todayStr, true),
          this.getExpenses(monthStr, true),
          this.getCashHandoff(todayStr)
        );
      }
      const results = await Promise.allSettled(syncTasks);

      // Step 4: Align meta/syncVersion counters and notify subscribers
      if (this.isCloud) {
        try {
          const snap = await getDoc(doc(firestoreDb, 'meta', 'syncVersion'));
          if (snap.exists()) {
            const verData = snap.data();
            if (typeof verData.patientsVersion === 'number') {
              this._lastSeenPatientsVersion = verData.patientsVersion;
              try { await idbCache.set('ascpt_patients_cached_version', verData.patientsVersion); } catch (_) {}
            }
            if (typeof verData.sessionsVersion === 'number') {
              this._lastSeenSessionsVersion = verData.sessionsVersion;
              try { await idbCache.set('ascpt_sessions_cached_version', verData.sessionsVersion); } catch (_) {}
            }
            if (typeof verData.expensesVersion === 'number') {
              this._lastSeenExpensesVersion = verData.expensesVersion;
              try { await idbCache.set('ascpt_expenses_cached_version', verData.expensesVersion); } catch (_) {}
            }
            if (typeof verData.appointmentsVersion === 'number') {
              this._lastSeenAppointmentsVersion = verData.appointmentsVersion;
              try {
                await idbCache.set('ascpt_appointments_cached_version', verData.appointmentsVersion);
                localStorage.setItem('ascpt_appointments_cached_version', String(verData.appointmentsVersion));
              } catch (_) {}
            }
            if (typeof verData.programsVersion === 'number') {
              this._lastSeenProgramsVersion = verData.programsVersion;
              try {
                await idbCache.set('ascpt_programs_cached_version', verData.programsVersion);
                localStorage.setItem('ascpt_programs_cached_version', String(verData.programsVersion));
              } catch (_) {}
            }
            if (typeof verData.settingsVersion === 'number') {
              this._lastSeenSettingsVersion = verData.settingsVersion;
              try {
                await idbCache.set('ascpt_settings_cached_version', verData.settingsVersion);
                localStorage.setItem('ascpt_settings_cached_version', String(verData.settingsVersion));
              } catch (_) {}
            }
            if (typeof verData.optionsVersion === 'number') {
              this._lastSeenOptionsVersion = verData.optionsVersion;
              try {
                await idbCache.set('ascpt_options_cached_version', verData.optionsVersion);
                localStorage.setItem('ascpt_options_cached_version', String(verData.optionsVersion));
              } catch (_) {}
            }
            if (typeof verData.insuranceClaimsVersion === 'number') {
              this._lastSeenInsuranceClaimsVersion = verData.insuranceClaimsVersion;
              try { await idbCache.set('ascpt_insurance_claims_cached_version', verData.insuranceClaimsVersion); } catch (_) {}
            }
            if (typeof verData.insuranceSettlementsVersion === 'number') {
              this._lastSeenInsuranceSettlementsVersion = verData.insuranceSettlementsVersion;
              try { await idbCache.set('ascpt_insurance_settlements_cached_version', verData.insuranceSettlementsVersion); } catch (_) {}
            }
          }
          this._ensureSyncBusStarted();
        } catch (verErr) {
          console.warn('Manual sync version alignment notice:', verErr);
        }
      }

      // Dispatch fresh state to active in-memory listeners
      try {
        if (this.clinicSettingsCache) this._dispatchSettingsChange(this.clinicSettingsCache);
        this._dispatchProgramsChange(this.getClinicalPrograms(true));
        this._dispatchOptionsChange({
          options: this.clinicalOptionsCache || {},
          insurance: this.insuranceCompaniesCache || {}
        });
        if (Array.isArray(this._patientsCache)) this._dispatchPatientsChange(this._patientsCache);
        if (Array.isArray(this._appointmentsCache)) this._dispatchAppointmentsChange(this._appointmentsCache);
        this._dispatchSessionsChange({ action: 'manual_sync', date: todayStr, month: monthStr });
        this._dispatchExpensesChange({ action: 'manual_sync', date: todayStr, month: monthStr });
        this._dispatchInsuranceSettlementsChange({ action: 'manual_sync', date: todayStr, month: monthStr });
        this._dispatchInsuranceClaimsChange({ action: 'manual_sync' });
      } catch (_) {}

      return {
        synced: true,
        replayedCount,
        todayStr,
        monthStr,
        domainsCount: results.length,
        syncedAt: new Date().toISOString()
      };
    });
  }

  get isCloud() {
    return isConfigured && Boolean(firestoreDb);
  }

  purgeLegacyDemoStorage() {
    const legacyKeys = [
      'pc_demo_v3_september_full',
      'pc_demo_patients',
      'pc_demo_sessions',
      'pc_demo_expenses',
      'pc_demo_users',
      'pc_demo_audit',
      'pc_demo_active_user',
      'pc_demo_onboarding_seen',
      'pc_sb_patients',
      'pc_sb_sessions',
      'pc_claim_treatments',
      'ascpt_patients',
      'ascpt_sessions',
      'ascpt_expenses',
      'ascpt_users',
      'ascpt_audit'
    ];
    legacyKeys.forEach(k => {
      try { localStorage.removeItem(k); } catch (_) {}
    });
  }

  _runInflight(key, fn) {
    if (!this._inflightPromises) this._inflightPromises = new Map();
    if (this._inflightPromises.has(key)) {
      return this._inflightPromises.get(key);
    }
    const p = (async () => {
      try {
        return await fn();
      } finally {
        if (this._inflightPromises) this._inflightPromises.delete(key);
      }
    })();
    this._inflightPromises.set(key, p);
    return p;
  }

  ensureConnected() {
    if (!this.isCloud) {
      throw new Error('قاعدة البيانات السحابية غير متصلة.');
    }
  }

  // ================= 1. Patients Management =================
  // Delegated to DbPatientsManager in js/db-patients.js
  async getPatient(id) {
    return this.patientsManager.getPatient(id);
  }

  async getPatientById(id) {
    return this.patientsManager.getPatient(id);
  }

  _harvestOptionsFromPatients(patientsList) {
    return this.patientsManager._harvestOptionsFromPatients(patientsList);
  }

  async getPatients(forceRefresh = false) {
    return this.patientsManager.getPatients(forceRefresh);
  }

  async getRemotePatientsCount() {
    return this.patientsManager.getRemotePatientsCount();
  }

  async searchPatientInCloud(queryStr) {
    return this.patientsManager.searchPatientInCloud(queryStr);
  }

  // ================= Centralized Sync Bus Pulse Engine =================
  ensureSyncBusAlive() {
    const forcePulseCheck = Boolean(arguments[0]);
    if (!this.isCloud) return;
    if (!this._syncBusUnsubscribe) {
      this._ensureSyncBusStarted();
      return;
    }
    if (forcePulseCheck) {
      const now = Date.now();
      if (!this._lastWakeSyncCheckAt || (now - this._lastWakeSyncCheckAt > 15000)) {
        this._lastWakeSyncCheckAt = now;
        try {
          if (typeof this.getOfflineSessionQueueCount === 'function' && this.getOfflineSessionQueueCount() > 0) {
            this.replayOfflineSessionQueue().catch(() => {});
          }
        } catch (_) {}
        getDoc(doc(firestoreDb, 'meta', 'syncVersion')).then(async (snap) => {
          const data = snap.exists() ? snap.data() : null;
          if (!data) return;
          try { await this._handlePatientsSyncPulse(data); } catch (_) {}
          try { await this._handleSessionsSyncPulse(data); } catch (_) {}
          try { await this._handleExpensesSyncPulse(data); } catch (_) {}
          try { await this._handleInsuranceClaimsSyncPulse(data); } catch (_) {}
          try { await this._handleInsuranceSettlementsSyncPulse(data); } catch (_) {}
          try { await this._handleAppointmentsSyncPulse(data); } catch (_) {}
          try { await this._handleProgramsSyncPulse(data); } catch (_) {}
          try { await this._handleSettingsSyncPulse(data); } catch (_) {}
          try { await this._handleOptionsSyncPulse(data); } catch (_) {}
        }).catch(() => {});
      }
    }
  }

  _ensureSyncBusStarted() {
    if (!this.isCloud) return;
    if (this._syncBusUnsubscribe) return;

    // Bind lifecycle recovery listeners once so waking a laptop/phone from sleep or re-authenticating always revives the Sync Bus
    if (typeof window !== 'undefined' && !this._syncBusLifecycleBound) {
      this._syncBusLifecycleBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.ensureSyncBusAlive(true);
        }
      });
      window.addEventListener('online', () => {
        this.ensureSyncBusAlive(true);
      });
    }

    // If Firebase Auth exists in browser runtime and currentUser is not yet restored from IndexedDB,
    // wait for auth state to resolve so meta/syncVersion onSnapshot does not die with permission-denied!
    if (firebaseAuth && typeof firebaseAuth.onAuthStateChanged === 'function' && !firebaseAuth.currentUser) {
      if (!this._syncBusAuthWaitHooked) {
        this._syncBusAuthWaitHooked = true;
        try {
          firebaseAuth.onAuthStateChanged((u) => {
            if (u && !this._syncBusUnsubscribe) {
              this._ensureSyncBusStarted();
            }
          });
        } catch (_) {}
      }
      return;
    }

    try {
      const versionDocRef = doc(firestoreDb, 'meta', 'syncVersion');
      this._syncBusUnsubscribe = onSnapshot(versionDocRef, async (snap) => {
        const data = snap.exists() ? snap.data() : null;
        if (!data) return;

        // 1. Process Patients Delta Pulse
        try {
          await this._handlePatientsSyncPulse(data);
        } catch (patErr) {
          console.warn('SyncBus patients pulse notice:', patErr);
        }

        // 2. Process Sessions Delta Pulse
        try {
          await this._handleSessionsSyncPulse(data);
        } catch (sesErr) {
          console.warn('SyncBus sessions pulse notice:', sesErr);
        }

        // 3. Process Expenses Delta Pulse
        try {
          await this._handleExpensesSyncPulse(data);
        } catch (expErr) {
          console.warn('SyncBus expenses pulse notice:', expErr);
        }

        // 4. Process Insurance Claims Delta Pulse
        try {
          await this._handleInsuranceClaimsSyncPulse(data);
        } catch (claimErr) {
          console.warn('SyncBus insurance claims pulse notice:', claimErr);
        }

        // 5. Process Insurance Settlements Delta Pulse
        try {
          await this._handleInsuranceSettlementsSyncPulse(data);
        } catch (insErr) {
          console.warn('SyncBus insurance settlements pulse notice:', insErr);
        }

        // 6. Process Appointments Delta Pulse
        try {
          await this._handleAppointmentsSyncPulse(data);
        } catch (appErr) {
          console.warn('SyncBus appointments pulse notice:', appErr);
        }

        // 7. Process Clinical Programs Delta Pulse
        try {
          await this._handleProgramsSyncPulse(data);
        } catch (progErr) {
          console.warn('SyncBus programs pulse notice:', progErr);
        }

        // 8. Process Clinic Settings & Branding Delta Pulse
        try {
          await this._handleSettingsSyncPulse(data);
        } catch (settErr) {
          console.warn('SyncBus settings pulse notice:', settErr);
        }

        // 9. Process Clinical Options & Insurance Delta Pulse
        try {
          await this._handleOptionsSyncPulse(data);
        } catch (optErr) {
          console.warn('SyncBus options pulse notice:', optErr);
        }

        // 10. Notify generic sync bus subscribers
        if (this._syncBusSubscribers && this._syncBusSubscribers.size > 0) {
          this._syncBusSubscribers.forEach(cb => {
            try {
              if (typeof cb === 'function') cb(data);
            } catch (busErr) {
              console.warn('Sync bus subscriber notice:', busErr);
            }
          });
        }
      }, (err) => {
        console.warn('Centralized Sync Bus onSnapshot notice:', err);
        // Crucial: When onSnapshot errors (e.g. token refresh or temporary permission/network issue),
        // Firestore permanently terminates the listener. Reset _syncBusUnsubscribe so it can self-heal!
        if (typeof this._syncBusUnsubscribe === 'function') {
          try { this._syncBusUnsubscribe(); } catch (_) {}
        }
        this._syncBusUnsubscribe = null;
        this._sessionsUnsubscribe = null;
        this._expensesUnsubscribe = null;
        if (this._syncBusRetryTimer) clearTimeout(this._syncBusRetryTimer);
        this._syncBusRetryTimer = setTimeout(() => {
          this._syncBusRetryTimer = null;
          if (!firebaseAuth || !firebaseAuth.onAuthStateChanged || firebaseAuth.currentUser) {
            this._ensureSyncBusStarted();
          }
        }, 2000);
      });

      // Backward-compatibility aliases for tests/internal inspectors
      this._sessionsUnsubscribe = this._syncBusUnsubscribe;
      this._expensesUnsubscribe = this._syncBusUnsubscribe;
    } catch (err) {
      console.warn('Failed to start Centralized Sync Bus:', err);
    }
  }

  _maybeStopSyncBus() {
    const hasPatients = this._patientsListeners && this._patientsListeners.size > 0;
    const hasAppointments = this._appointmentsListeners && this._appointmentsListeners.size > 0;
    const hasExpenses = this._expensesListeners && this._expensesListeners.size > 0;
    const hasInsuranceClaims = this._insuranceClaimsListeners && this._insuranceClaimsListeners.size > 0;
    const hasInsuranceSettlements = this._insuranceSettlementsListeners && this._insuranceSettlementsListeners.size > 0;
    const hasSessions = this._sessionsListeners && this._sessionsListeners.size > 0;
    const hasPrograms = this._programsListeners && this._programsListeners.size > 0;
    const hasSettings = this._settingsListeners && this._settingsListeners.size > 0;
    const hasOptions = this._optionsListeners && this._optionsListeners.size > 0;
    const hasGeneric = this._syncBusSubscribers && this._syncBusSubscribers.size > 0;

    if (!hasPatients && !hasAppointments && !hasExpenses && !hasInsuranceClaims && !hasInsuranceSettlements && !hasSessions && !hasPrograms && !hasSettings && !hasOptions && !hasGeneric) {
      if (typeof this._syncBusUnsubscribe === 'function') {
        try { this._syncBusUnsubscribe(); } catch (_) {}
      }
      this._syncBusUnsubscribe = null;
      this._expensesUnsubscribe = null;
      this._sessionsUnsubscribe = null;
      this._insuranceClaimsPulseInitialized = false;
      this._insuranceSettlementsPulseInitialized = false;
      this._patientsPulseInitialized = false;
      this._sessionsPulseInitialized = false;
      this._expensesPulseInitialized = false;
      this._appointmentsPulseInitialized = false;
      this._programsPulseInitialized = false;
      this._settingsPulseInitialized = false;
      this._optionsPulseInitialized = false;
    }
  }

  subscribeToSyncBus(callback) {
    if (!this.isCloud) return () => {};
    if (!this._syncBusSubscribers) this._syncBusSubscribers = new Set();
    if (typeof callback === 'function') {
      this._syncBusSubscribers.add(callback);
    }

    this._ensureSyncBusStarted();

    return () => {
      if (this._syncBusSubscribers) {
        this._syncBusSubscribers.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  _dispatchProgramsChange(programsList) {
    return this.programsManager._dispatchProgramsChange(programsList);
  }

  async _handleProgramsSyncPulse(data) {
    return this.programsManager._handleProgramsSyncPulse(data);
  }

  subscribeToClinicalPrograms(callback) {
    return this.programsManager.subscribeToClinicalPrograms(callback);
  }

  _dispatchSettingsChange(settingsData) {
    if (this._settingsListeners) {
      this._settingsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(settingsData);
        } catch (cbErr) {
          console.warn('Settings sync listener notice:', cbErr);
        }
      });
    }
  }

  async _handleSettingsSyncPulse(data) {
    const currentVersion = (data && typeof data.settingsVersion === 'number') ? data.settingsVersion : 0;
    if (!currentVersion) return;

    // 1. Skip writer's own echo
    if (this._suppressNextOwnSettingsVersionEvent) {
      this._suppressNextOwnSettingsVersionEvent = false;
      this._lastSeenSettingsVersion = currentVersion;
      try {
        await idbCache.set('ascpt_settings_cached_version', currentVersion);
        localStorage.setItem('ascpt_settings_cached_version', String(currentVersion));
      } catch (_) {}
      return;
    }

    if (!this._settingsPulseInitialized) {
      this._settingsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_settings_cached_version');
      } catch (_) {}
      if (localVersion === null) {
        try {
          const stored = localStorage.getItem('ascpt_settings_cached_version');
          if (stored) localVersion = Number(stored);
        } catch (_) {}
      }

      this._lastSeenSettingsVersion = currentVersion;

      // If version matches and cache exists in memory, 0 cloud reads!
      if (localVersion === currentVersion && this.clinicSettingsCache) {
        return;
      }
    } else if (typeof this._lastSeenSettingsVersion === 'number' && currentVersion <= this._lastSeenSettingsVersion) {
      return;
    }

    this._lastSeenSettingsVersion = currentVersion;
    // Also invalidate 1-hour users/doctors cache so doctor shift/rate/staff changes propagate immediately
    try { this.invalidateUsersCache(); } catch (_) {}

    // Targeted single doc read: doc(firestoreDb, 'clinic_settings', 'general')
    try {
      const snap = await getDoc(doc(firestoreDb, 'clinic_settings', 'general'));
      if (snap.exists()) {
        const cloudData = snap.data();
        applyConfigOverrides(cloudData);
        this.clinicSettingsCache = { ...CLINIC_CONFIG };
        try {
          localStorage.setItem('clinic_branding_settings', JSON.stringify(cloudData));
          await idbCache.set('ascpt_cached_clinic_settings', this.clinicSettingsCache);
          await idbCache.set('ascpt_settings_cached_version', currentVersion);
          localStorage.setItem('ascpt_settings_cached_version', String(currentVersion));
        } catch (_) {}
        this._dispatchSettingsChange(this.clinicSettingsCache);
      } else {
        this.clinicSettingsCache = this.clinicSettingsCache || { ...CLINIC_CONFIG };
        try {
          await idbCache.set('ascpt_settings_cached_version', currentVersion);
          localStorage.setItem('ascpt_settings_cached_version', String(currentVersion));
        } catch (_) {}
        this._dispatchSettingsChange(this.clinicSettingsCache);
      }
    } catch (docErr) {
      console.warn('SyncBus settings fetch single doc notice:', docErr);
    }
  }

  subscribeToClinicSettings(callback) {
    if (!this.isCloud) return () => {};
    if (!this._settingsListeners) {
      this._settingsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._settingsListeners.add(callback);
    }

    // On initial attach, pass current settings immediately (0 cloud reads)
    try {
      const current = this.clinicSettingsCache || { ...CLINIC_CONFIG };
      if (typeof callback === 'function') callback(current);
    } catch (_) {}

    this._ensureSyncBusStarted();

    return () => {
      if (this._settingsListeners) {
        this._settingsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  _dispatchOptionsChange(payload) {
    if (this._optionsListeners) {
      this._optionsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(payload);
        } catch (cbErr) {
          console.warn('Options sync listener notice:', cbErr);
        }
      });
    }
  }

  async _handleOptionsSyncPulse(data) {
    const currentVersion = (data && typeof data.optionsVersion === 'number') ? data.optionsVersion : 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnOptionsVersionEvent) {
      this._suppressNextOwnOptionsVersionEvent = false;
      this._lastSeenOptionsVersion = currentVersion;
      try {
        await idbCache.set('ascpt_options_cached_version', currentVersion);
        localStorage.setItem('ascpt_options_cached_version', String(currentVersion));
      } catch (_) {}
      return;
    }

    if (!this._optionsPulseInitialized) {
      this._optionsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_options_cached_version');
      } catch (_) {}
      if (localVersion === null) {
        try {
          const stored = localStorage.getItem('ascpt_options_cached_version');
          if (stored) localVersion = Number(stored);
        } catch (_) {}
      }

      this._lastSeenOptionsVersion = currentVersion;

      if (localVersion === currentVersion) {
        return;
      }
    } else if (typeof this._lastSeenOptionsVersion === 'number' && currentVersion <= this._lastSeenOptionsVersion) {
      return;
    }

    this._lastSeenOptionsVersion = currentVersion;

    const cat = data?.lastChangedOptionCategory;
    const optType = data?.lastChangedOptionType || 'clinical_options';

    if (cat && optType === 'clinical_options') {
      try {
        const snap = await getDoc(doc(firestoreDb, 'clinical_options', cat));
        if (snap.exists()) {
          const list = snap.data()?.items || snap.data()?.options || [];
          this.clinicalOptionsCache = this.clinicalOptionsCache || {};
          this.clinicalOptionsCache[cat] = list;
          try {
            localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache));
            await idbCache.set('ascpt_cached_clinical_options', this.clinicalOptionsCache);
            await idbCache.set('ascpt_options_cached_version', currentVersion);
            localStorage.setItem('ascpt_options_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchOptionsChange({ type: 'clinical_options', category: cat, items: list });
        }
      } catch (err) {
        console.warn('SyncBus clinical_options single doc fetch notice:', err);
      }
    } else if (cat && optType === 'insurance_companies') {
      try {
        const snap = await getDoc(doc(firestoreDb, 'insurance_companies', cat));
        if (snap.exists()) {
          const list = snap.data()?.companies || snap.data()?.items || [];
          this.insuranceCompaniesCache = this.insuranceCompaniesCache || {};
          this.insuranceCompaniesCache[cat] = list;
          try {
            localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache));
            await idbCache.set('ascpt_cached_insurance_companies', this.insuranceCompaniesCache);
            await idbCache.set('ascpt_options_cached_version', currentVersion);
            localStorage.setItem('ascpt_options_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchOptionsChange({ type: 'insurance_companies', category: cat, items: list });
        }
      } catch (err) {
        console.warn('SyncBus insurance_companies single doc fetch notice:', err);
      }
    }
  }

  subscribeToClinicalOptions(callback) {
    if (!this.isCloud) return () => {};
    if (!this._optionsListeners) {
      this._optionsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._optionsListeners.add(callback);
    }

    try {
      if (typeof callback === 'function') {
        callback({
          options: this.clinicalOptionsCache || {},
          insurance: this.insuranceCompaniesCache || {}
        });
      }
    } catch (_) {}

    this._ensureSyncBusStarted();

    return () => {
      if (this._optionsListeners) {
        this._optionsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  _dispatchPatientsChange(patientsList) {
    return this.patientsManager._dispatchPatientsChange(patientsList);
  }

  async _handlePatientsSyncPulse(data) {
    return this.patientsManager._handlePatientsSyncPulse(data);
  }

  subscribeToPatients(callback) {
    return this.patientsManager.subscribeToPatients(callback);
  }

  async _applySavedPatientToCaches(savedPatient, isEdit) {
    return this.patientsManager._applySavedPatientToCaches(savedPatient, isEdit);
  }

  async _removePatientFromCaches(patientId) {
    return this.patientsManager._removePatientFromCaches(patientId);
  }

  async savePatient(patientData, currentUser) {
    return this.patientsManager.savePatient(patientData, currentUser);
  }

  async deletePatient(patientId) {
    return this.patientsManager.deletePatient(patientId);
  }

  // ================= 2. Sessions Management (Zero-Cost Scoped Architecture) =================
  // Delegated to DbSessionsManager in js/db-sessions.js
  _normalizeSessionRecord(s) {
    return this.sessionsManager._normalizeSessionRecord(s);
  }

  _buildLegacyDateVariants(isoDate) {
    return this.sessionsManager._buildLegacyDateVariants(isoDate);
  }

  async getSessions(filterDate = null, forceRefresh = false) {
    return this.sessionsManager.getSessions(filterDate, forceRefresh);
  }

  async getSessionsForDoctor(docUid, docName, monthStr, forceRefresh = false) {
    return this.sessionsManager.getSessionsForDoctor(docUid, docName, monthStr, forceRefresh);
  }

  async getSessionsForPatient(patientId, forceRefresh = false, fallbackPatientName = null) {
    return this.sessionsManager.getSessionsForPatient(patientId, forceRefresh, fallbackPatientName);
  }

  async getSessionsInRange(startDate, endDate) {
    return this.sessionsManager.getSessionsInRange(startDate, endDate);
  }

  async getHomeVisits(forceRefresh = false) {
    return this.sessionsManager.getHomeVisits(forceRefresh);
  }

  invalidateDoctorSessionsCache(...args) {
    return this.sessionsManager.invalidateDoctorSessionsCache(...args);
  }

  updateCachedDoctorSessions(...args) {
    return this.sessionsManager.updateCachedDoctorSessions(...args);
  }

  async _handleSessionsSyncPulse(data) {
    return this.sessionsManager._handleSessionsSyncPulse(data);
  }

  subscribeToSessionsSync(callback) {
    return this.sessionsManager.subscribeToSessionsSync(callback);
  }

  async _applySessionDelta(action, ...args) {
    return this.sessionsManager._applySessionDelta(action, ...args);
  }

  _dispatchSessionsChange(payload) {
    return this.sessionsManager._dispatchSessionsChange(payload);
  }

  subscribeToDoctorSessionsSync(...args) {
    return this.sessionsManager.subscribeToDoctorSessionsSync(...args);
  }

  async getSessionById(sessionId) {
    return this.sessionsManager.getSessionById(sessionId);
  }

  subscribeToTodaySessions(...args) {
    return this.sessionsManager.subscribeToTodaySessions(...args);
  }

  _filterAndSortSessions(sessions, filterDate) {
    return this.sessionsManager._filterAndSortSessions(sessions, filterDate);
  }

  async _applySavedSessionToCaches(payload, rawOldDate = null) {
    return this.sessionsManager._applySavedSessionToCaches(payload, rawOldDate);
  }

  getOfflineSessionQueueCount() {
    return this.sessionsManager.getOfflineSessionQueueCount();
  }

  async replayOfflineSessionQueue(onProgress = null) {
    return this.sessionsManager.replayOfflineSessionQueue(onProgress);
  }

  async saveSession(sessionData, currentUser) {
    return this.sessionsManager.saveSession(sessionData, currentUser);
  }

  _patchBatchDatesToCaches(patientId, dates, isHomeVisit = false, doctor = '', doctorUid = '') {
    return this.sessionsManager._patchBatchDatesToCaches(patientId, dates, isHomeVisit, doctor, doctorUid);
  }

  async saveBatchSessions(patientId, dates, sessionMeta = {}, currentUser = null) {
    return this.sessionsManager.saveBatchSessions(patientId, dates, sessionMeta, currentUser);
  }

  async _removeSessionFromCaches(...args) {
    return this.sessionsManager._removeSessionFromCaches(...args);
  }

  async deleteSession(sessionId, currentUser = null) {
    return this.sessionsManager.deleteSession(sessionId, currentUser);
  }

  async deleteBatchSessions(sessionIds = [], currentUser = null) {
    return this.sessionsManager.deleteBatchSessions(sessionIds, currentUser);
  }

  _markSessionsSettledInCaches(sessionIds, meta) {
    return this.sessionsManager._markSessionsSettledInCaches(sessionIds, meta);
  }

  async settleBatchSessions(sessionIds = [], currentUser = null) {
    return this.sessionsManager.settleBatchSessions(sessionIds, currentUser);
  }

  // ================= 3. Expenses Management (Zero-Cost Scoped, IndexedDB-First & Real-Time Delta Sync) =================
  // Delegated to DbExpensesManager in js/db-expenses.js
  async getExpenses(filterDate = null, forceRefresh = false) {
    return this.expensesManager.getExpenses(filterDate, forceRefresh);
  }

  _filterExpenses(list, filterDate) {
    return this.expensesManager._filterExpenses(list, filterDate);
  }

  async _applySavedExpenseToCaches(payload) {
    return this.expensesManager._applySavedExpenseToCaches(payload);
  }

  async saveExpense(expenseData) {
    return this.expensesManager.saveExpense(expenseData);
  }

  async _removeExpenseFromCaches(expenseId) {
    return this.expensesManager._removeExpenseFromCaches(expenseId);
  }

  async deleteExpense(expenseId) {
    return this.expensesManager.deleteExpense(expenseId);
  }

  // ================= Insurance Claims Real-Time Delta Sync =================
  async _handleInsuranceClaimsSyncPulse(data) {
    const currentVersion = (data && typeof data.insuranceClaimsVersion === 'number')
      ? data.insuranceClaimsVersion : 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnInsuranceClaimsVersionEvent) {
      this._suppressNextOwnInsuranceClaimsVersionEvent = false;
      this._lastSeenInsuranceClaimsVersion = currentVersion;
      try { await idbCache.set('ascpt_insurance_claims_cached_version', currentVersion); } catch (_) {}
      return;
    }

    if (!this._insuranceClaimsPulseInitialized) {
      this._insuranceClaimsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_insurance_claims_cached_version');
      } catch (_) {}
      this._lastSeenInsuranceClaimsVersion = currentVersion;
      if (localVersion === currentVersion) {
        return;
      }
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1 && data.lastChangedInsuranceClaimId) {
        this._lastSeenInsuranceClaimsVersion = localVersion;
      } else {
        try { await idbCache.set('ascpt_insurance_claims_cached_version', currentVersion); } catch (_) {}
        this._dispatchInsuranceClaimsChange({ action: 'reload', version: currentVersion });
        return;
      }
    }

    if (typeof this._lastSeenInsuranceClaimsVersion === 'number' &&
        currentVersion <= this._lastSeenInsuranceClaimsVersion) {
      return;
    }

    const prevVersion = this._lastSeenInsuranceClaimsVersion;
    const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);
    this._lastSeenInsuranceClaimsVersion = currentVersion;
    try { await idbCache.set('ascpt_insurance_claims_cached_version', currentVersion); } catch (_) {}

    const action = data.lastChangedInsuranceClaimAction || 'updated';
    const targetId = data.lastChangedInsuranceClaimId || null;
    if (!targetId || !isSequential) {
      this._dispatchInsuranceClaimsChange({ action: 'reload', version: currentVersion });
      return;
    }

    if (action === 'deleted') {
      this._dispatchInsuranceClaimsChange({
        action: 'deleted',
        claimId: targetId,
        version: currentVersion
      });
      return;
    }

    try {
      const snap = await getDoc(doc(firestoreDb, 'insurance_claims', targetId));
      if (!snap.exists()) {
        this._dispatchInsuranceClaimsChange({
          action: 'deleted',
          claimId: targetId,
          version: currentVersion
        });
        return;
      }

      this._dispatchInsuranceClaimsChange({
        action,
        claim: { ...snap.data(), id: snap.id },
        claimId: targetId,
        version: currentVersion
      });
    } catch (err) {
      console.warn('Insurance claim delta-fetch notice:', err);
    }
  }

  _dispatchInsuranceClaimsChange(payload) {
    if (this._insuranceClaimsListeners) {
      this._insuranceClaimsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(payload);
        } catch (cbErr) {
          console.warn('Insurance claims sync callback notice:', cbErr);
        }
      });
    }
  }

  subscribeToInsuranceClaimsSync(callback) {
    if (!this.isCloud) return () => {};
    if (!this._insuranceClaimsListeners) {
      this._insuranceClaimsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._insuranceClaimsListeners.add(callback);
    }
    this._ensureSyncBusStarted();
    return () => {
      if (this._insuranceClaimsListeners) {
        this._insuranceClaimsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  // ================= Insurance Settlements Real-Time Delta Sync =================
  async _handleInsuranceSettlementsSyncPulse(data) {
    const currentVersion = (data && typeof data.insuranceSettlementsVersion === 'number')
      ? data.insuranceSettlementsVersion : 0;
    if (!currentVersion) return;

    if (this._suppressNextOwnInsuranceSettlementsVersionEvent) {
      this._suppressNextOwnInsuranceSettlementsVersionEvent = false;
      this._lastSeenInsuranceSettlementsVersion = currentVersion;
      try { await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion); } catch (_) {}
      return;
    }

    if (!this._insuranceSettlementsPulseInitialized) {
      this._insuranceSettlementsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_insurance_settlements_cached_version');
      } catch (_) {}
      this._lastSeenInsuranceSettlementsVersion = currentVersion;
      if (localVersion === currentVersion) {
        return;
      }
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1 && data.lastChangedInsuranceSettlementId) {
        this._lastSeenInsuranceSettlementsVersion = localVersion;
      } else {
        if (this._insuranceSettlementsCache) this._insuranceSettlementsCache.clear();
        if (this._cashHandoffCache) this._cashHandoffCache.clear();
        try {
          await idbCache.removeByPrefix('ascpt_insurance_settlements_');
          await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion);
        } catch (_) {}
        this._dispatchInsuranceSettlementsChange({
          action: 'reload',
          date: data.lastChangedInsuranceSettlementDate || null,
          month: data.lastChangedInsuranceSettlementMonth || null,
          version: currentVersion
        });
        return;
      }
    }

    if (typeof this._lastSeenInsuranceSettlementsVersion === 'number' &&
        currentVersion <= this._lastSeenInsuranceSettlementsVersion) {
      return;
    }

    const prevVersion = this._lastSeenInsuranceSettlementsVersion;
    const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);
    this._lastSeenInsuranceSettlementsVersion = currentVersion;
    if (this._cashHandoffCache) this._cashHandoffCache.clear();

    const action = data.lastChangedInsuranceSettlementAction || 'updated';
    const targetId = data.lastChangedInsuranceSettlementId || null;
    const changedDate = data.lastChangedInsuranceSettlementDate || null;
    const previousDate = data.lastChangedInsuranceSettlementPreviousDate || null;
    const changedMonth = data.lastChangedInsuranceSettlementMonth ||
      (changedDate && changedDate.length >= 7 ? changedDate.substring(0, 7) : null);
    const previousMonth = previousDate && previousDate.length >= 7 ? previousDate.substring(0, 7) : null;

    if (action === 'handoff_updated') {
      try { await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion); } catch (_) {}
      this._dispatchInsuranceSettlementsChange({
        action: 'handoff_updated',
        date: changedDate,
        month: changedMonth,
        version: currentVersion
      });
      return;
    }

    if (action === 'deleted' && targetId) {
      this._patchInsuranceSettlementCaches(null, targetId, changedDate, changedMonth, 'deleted');
      await this._removeInsuranceSettlementFromPersistentCache(targetId, previousDate, previousMonth);
      try { await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion); } catch (_) {}
      this._dispatchInsuranceSettlementsChange({
        action: 'deleted', settlementId: targetId, date: changedDate,
        month: changedMonth, version: currentVersion
      });
      return;
    }

    if (!targetId || !isSequential) {
      if (this._insuranceSettlementsCache) this._insuranceSettlementsCache.clear();
      try {
        await idbCache.removeByPrefix('ascpt_insurance_settlements_');
        await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion);
      } catch (_) {}
      this._dispatchInsuranceSettlementsChange({
        action: 'reload',
        date: changedDate,
        month: changedMonth,
        version: currentVersion
      });
      return;
    }

    try {
      const snap = await getDoc(doc(firestoreDb, 'insurance_settlements', targetId));
      if (!snap.exists()) {
        this._patchInsuranceSettlementCaches(null, targetId, changedDate, changedMonth, 'deleted');
        await this._removeInsuranceSettlementFromPersistentCache(targetId, previousDate, previousMonth);
        try { await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion); } catch (_) {}
        this._dispatchInsuranceSettlementsChange({
          action: 'deleted', settlementId: targetId, date: changedDate,
          month: changedMonth, version: currentVersion
        });
        return;
      }

      const settlement = { ...snap.data(), id: snap.id };
      const actualDate = settlement.settlementDate || changedDate;
      const actualMonth = actualDate && actualDate.length >= 7
        ? actualDate.substring(0, 7) : changedMonth;

      this._patchInsuranceSettlementCaches(settlement, targetId, actualDate, actualMonth, action);
      if (previousDate && previousDate !== actualDate) {
        await this._removeInsuranceSettlementFromPersistentCache(targetId, previousDate, previousMonth);
      }
      try { await idbCache.set('ascpt_insurance_settlements_cached_version', currentVersion); } catch (_) {}

      this._dispatchInsuranceSettlementsChange({
        action, settlement, settlementId: targetId,
        date: actualDate, month: actualMonth, version: currentVersion
      });
    } catch (err) {
      console.warn('Insurance settlement delta-fetch notice:', err);
    }
  }

  _patchInsuranceSettlementCaches(settlement, targetId, dateStr, monthStr, action = 'updated') {
    if (!this._insuranceSettlementsCache) this._insuranceSettlementsCache = new Map();
    const now = Date.now();

    for (const [key, entry] of this._insuranceSettlementsCache.entries()) {
      if (!entry || !Array.isArray(entry.data)) continue;
      let list = entry.data.filter(s => s.id !== targetId);
      const shouldInclude =
        action !== 'deleted' &&
        settlement &&
        (key === 'all' ||
         (dateStr && key === 'd_' + dateStr) ||
         (monthStr && key === 'm_' + monthStr));

      if (shouldInclude) list = [settlement, ...list];
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      entry.data = list;
      entry.time = now;
      try { idbCache.set(this._insuranceSettlementIdbKey(key), list); } catch (_) {}
    }

    const keysToPatch = [];
    if (dateStr) keysToPatch.push('d_' + dateStr);
    if (monthStr) keysToPatch.push('m_' + monthStr);
    keysToPatch.push('all');

    for (const key of keysToPatch) {
      if (!this._insuranceSettlementsCache.has(key)) continue;
      const entry = this._insuranceSettlementsCache.get(key);
      const list = Array.isArray(entry?.data) ? entry.data : [];
      try { idbCache.set(this._insuranceSettlementIdbKey(key), list); } catch (_) {}
    }
  }

  async _removeInsuranceSettlementFromPersistentCache(targetId, dateStr = null, monthStr = null) {
    const keys = [];
    if (dateStr) keys.push('d_' + dateStr);
    if (monthStr) keys.push('m_' + monthStr);
    keys.push('all');
    for (const key of keys) {
      try {
        const current = await idbCache.get(this._insuranceSettlementIdbKey(key));
        if (Array.isArray(current)) {
          const filtered = current.filter(s => s.id !== targetId);
          await idbCache.set(this._insuranceSettlementIdbKey(key), filtered);
          if (this._insuranceSettlementsCache?.has(key)) {
            const entry = this._insuranceSettlementsCache.get(key);
            entry.data = filtered;
            entry.time = Date.now();
          }
        }
      } catch (_) {}
    }
  }

  _insuranceSettlementIdbKey(cacheKey) {
    if (cacheKey === 'all') return 'ascpt_insurance_settlements_all';
    if (cacheKey.startsWith('d_')) return 'ascpt_insurance_settlements_date_' + cacheKey.substring(2);
    if (cacheKey.startsWith('m_')) return 'ascpt_insurance_settlements_month_' + cacheKey.substring(2);
    return 'ascpt_insurance_settlements_' + cacheKey;
  }

  _dispatchInsuranceSettlementsChange(payload) {
    if (this._insuranceSettlementsListeners) {
      this._insuranceSettlementsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(payload);
        } catch (cbErr) {
          console.warn('Insurance settlements sync callback notice:', cbErr);
        }
      });
    }
  }

  subscribeToInsuranceSettlementsSync(callback) {
    if (!this.isCloud) return () => {};
    if (!this._insuranceSettlementsListeners) {
      this._insuranceSettlementsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._insuranceSettlementsListeners.add(callback);
    }
    this._ensureSyncBusStarted();
    return () => {
      if (this._insuranceSettlementsListeners) {
        this._insuranceSettlementsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  // ================= Expenses Real-Time Delta Sync =================
  // Delegated to DbExpensesManager in js/db-expenses.js
  async _handleExpensesSyncPulse(data) {
    return this.expensesManager._handleExpensesSyncPulse(data);
  }

  subscribeToExpensesSync(callback) {
    return this.expensesManager.subscribeToExpensesSync(callback);
  }

  async _applyExpenseDelta(action, expenseId, data) {
    return this.expensesManager._applyExpenseDelta(action, expenseId, data);
  }

  _dispatchExpensesChange(payload) {
    return this.expensesManager._dispatchExpensesChange(payload);
  }

  invalidateUsersCache() {
    return this.usersManager.invalidateUsersCache();
  }

  async bumpUsersSyncVersion() {
    this.invalidateUsersCache();
    if (!this.isCloud) return;
    try {
      this._suppressNextOwnSettingsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        settingsVersion: increment(1),
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (_) {}
  }

  // ================= 4. Users & Doctors Directory (Zero-Cost Local Caching) =================
  // Delegated to DbUsersManager in js/db-users.js
  async getUsers(forceRefresh = false) {
    return this.usersManager.getUsers(forceRefresh);
  }

  async getDoctorsList(forceRefresh = false) {
    return this.usersManager.getDoctorsList(forceRefresh);
  }

  async getDoctors(forceRefresh = false) {
    return this.usersManager.getDoctors(forceRefresh);
  }

  // ================= 5. Audit Trail =================
  // Delegated to DbAuditManager in js/db-audit.js
  async getAuditLogs(options = 10, forceRefresh = false) {
    return this.auditManager.getAuditLogs(options, forceRefresh);
  }

  async purgeOldAuditLogs() {
    return this.auditManager.purgeOldAuditLogs();
  }

  async logAudit(actionType, description, user) {
    return this.auditManager.logAudit(actionType, description, user);
  }

  // ================= 6. Clinical Options =================
  // Delegated to DbOptionsManager in js/db-options.js
  // Parity guardrail: optionsVersion: increment(1)
  getClinicalOptions(category) {
    return this.optionsManager.getClinicalOptions(category);
  }

  async syncAndSeedCloudOptions(forceRefresh = false) {
    return this.optionsManager.syncAndSeedCloudOptions(forceRefresh);
  }

  async reloadCloudOptions() {
    return this.optionsManager.reloadCloudOptions();
  }

  async syncClinicalOptionsFromFirestore() {
    return this.optionsManager.syncClinicalOptionsFromFirestore();
  }

  async addClinicalOption(category, name) {
    return this.optionsManager.addClinicalOption(category, name);
  }

  async deleteClinicalOption(category, name) {
    return this.optionsManager.deleteClinicalOption(category, name);
  }

  // ================= 7. Insurance Companies =================
  // Delegated to DbOptionsManager in js/db-options.js
  // Parity guardrail: optionsVersion: increment(1)
  getInsuranceCompanies(contractType = 'direct') {
    return this.optionsManager.getInsuranceCompanies(contractType);
  }

  getAllInsuranceCompaniesWithTypes() {
    return this.optionsManager.getAllInsuranceCompaniesWithTypes();
  }

  getInsuranceCompaniesList() {
    return this.optionsManager.getInsuranceCompaniesList();
  }

  async syncInsuranceCompaniesFromFirestore() {
    return this.optionsManager.syncInsuranceCompaniesFromFirestore();
  }

  async addInsuranceCompany(contractType, name) {
    return this.optionsManager.addInsuranceCompany(contractType, name);
  }

  async deleteInsuranceCompany(contractType, name) {
    return this.optionsManager.deleteInsuranceCompany(contractType, name);
  }

  // ================= 8. Clinical Programs & Dynamic Pricing =================
  // Delegated to DbProgramsManager in js/therapeutic-programs.js
  async fetchClinicalProgramsFromCloud(knownVersion = null) {
    return this.programsManager.fetchClinicalProgramsFromCloud(knownVersion);
  }

  getClinicalPrograms(includeInactive = false) {
    return this.programsManager.getClinicalPrograms(includeInactive);
  }

  getClinicalProgramById(idOrCode) {
    return this.programsManager.getClinicalProgramById(idOrCode);
  }

  isBodyPartsRequired(programIdOrCode) {
    return this.programsManager.isBodyPartsRequired(programIdOrCode);
  }

  getProgramDefaultBodyParts(programIdOrCode) {
    return this.programsManager.getProgramDefaultBodyParts(programIdOrCode);
  }

  resolveDoctorRate(docObj, programIdOrCode) {
    return this.programsManager.resolveDoctorRate(docObj, programIdOrCode);
  }

  resolveSessionProgram(session, patient) {
    return this.programsManager.resolveSessionProgram(session, patient);
  }

  calculateDoctorSessionDues(docObj, session, patient) {
    return this.programsManager.calculateDoctorSessionDues(docObj, session, patient);
  }

  async saveClinicalProgram(programData) {
    return this.programsManager.saveClinicalProgram(programData);
  }

  async toggleClinicalProgramStatus(programId, active) {
    return this.programsManager.toggleClinicalProgramStatus(programId, active);
  }

  async deleteClinicalProgram(programId) {
    return this.programsManager.deleteClinicalProgram(programId);
  }

  // ================= 10. Insurance Renewal Letters (append-only archive & Scoped Cache) =================
  // Delegated to DbClaimsManager in js/db-claims.js
  _patchLetterToCaches(payload) {
    return this.claimsManager._patchLetterToCaches(payload);
  }

  async addInsuranceLetter(letterData) {
    return this.claimsManager.addInsuranceLetter(letterData);
  }

  async getInsuranceLetters(patientId = null, forceRefresh = false) {
    return this.claimsManager.getInsuranceLetters(patientId, forceRefresh);
  }

  // ================= 8. Insurance Claim Settlements (Zero-Cost Scoped & Cached) =================
  // Delegated to DbClaimsManager in js/db-claims.js
  // Parity guardrails:
  // insuranceSettlementsVersion: increment(1)
  // lastChangedInsuranceSettlementId
  // lastChangedInsuranceSettlementAction: 'deleted'
  // insuranceClaimsVersion: increment(1)
  // this._runInflight('cash_handoff_'
  async getInsuranceSettlements(dateStr = null, monthStr = null, forceRefresh = false) {
    return this.claimsManager.getInsuranceSettlements(dateStr, monthStr, forceRefresh);
  }

  async saveInsuranceSettlement(settlementData, currentUser) {
    return this.claimsManager.saveInsuranceSettlement(settlementData, currentUser);
  }

  async deleteInsuranceSettlement(settlementId) {
    return this.claimsManager.deleteInsuranceSettlement(settlementId);
  }

  // ================= 8.ب. Cash Safe Drawer Handoffs (سجل تسليم عهدة النقدية) =================
  // Delegated to DbClaimsManager in js/db-claims.js
  async getCashHandoff(dateStr) {
    return this.claimsManager.getCashHandoff(dateStr);
  }

  async saveCashHandoff(handoffData, currentUser) {
    return this.claimsManager.saveCashHandoff(handoffData, currentUser);
  }

  // ================= 8.أ. Insurance Claims (سجل مطالبات التأمين الصادرة) =================
  // Delegated to DbClaimsManager in js/db-claims.js
  async getInsuranceClaims(companyName = null) {
    return this.claimsManager.getInsuranceClaims(companyName);
  }

  async saveInsuranceClaim(claimData, currentUser) {
    return this.claimsManager.saveInsuranceClaim(claimData, currentUser);
  }

  async updateInsuranceClaim(claimId, updateData) {
    return this.claimsManager.updateInsuranceClaim(claimId, updateData);
  }

  async deleteInsuranceClaim(claimId) {
    return this.claimsManager.deleteInsuranceClaim(claimId);
  }

  // ================= 9. Weekly Appointments Schedule & Custom Slots (Persistent Local Caching) =================
  // Delegated to DbAppointmentsManager in js/db-appointments.js
  async getAppointmentSlots(forceRefresh = false) {
    return this.appointmentsManager.getAppointmentSlots(forceRefresh);
  }

  async saveAppointmentSlots(slots) {
    return this.appointmentsManager.saveAppointmentSlots(slots);
  }

  async updateAppointmentSlot(oldKey, newKey, newLabel) {
    return this.appointmentsManager.updateAppointmentSlot(oldKey, newKey, newLabel);
  }

  async deleteAppointmentSlot(slotKey) {
    return this.appointmentsManager.deleteAppointmentSlot(slotKey);
  }

  async addAppointmentSlot(newKey, newLabel) {
    return this.appointmentsManager.addAppointmentSlot(newKey, newLabel);
  }

  // ================= 9. Weekly Appointments Schedule =================
  async getAppointments(forceRefresh = false) {
    return this.appointmentsManager.getAppointments(forceRefresh);
  }

  _dispatchAppointmentsChange(appointmentsList) {
    return this.appointmentsManager._dispatchAppointmentsChange(appointmentsList);
  }

  async _handleAppointmentsSyncPulse(data) {
    return this.appointmentsManager._handleAppointmentsSyncPulse(data);
  }

  subscribeToAppointments(callback) {
    return this.appointmentsManager.subscribeToAppointments(callback);
  }

  _patchAppointmentCache(apptId, dataOrNull, mode = 'upsert') {
    return this.appointmentsManager._patchAppointmentCache(apptId, dataOrNull, mode);
  }

  async addAppointment(apptData) {
    return this.appointmentsManager.addAppointment(apptData);
  }

  async updateAppointment(apptId, updates) {
    return this.appointmentsManager.updateAppointment(apptId, updates);
  }

  async updateAppointmentStatus(apptId, status, meta = {}) {
    return this.appointmentsManager.updateAppointmentStatus(apptId, status, meta);
  }

  async deleteAppointment(apptId) {
    return this.appointmentsManager.deleteAppointment(apptId);
  }

  // ================= 9.1 Shift Overrides (Temporary Doctor Coverage) =================
  async getShiftOverrides(dateStr = null, forceRefresh = false) {
    return this.appointmentsManager.getShiftOverrides(dateStr, forceRefresh);
  }

  async addShiftOverride(overrideData) {
    return this.appointmentsManager.addShiftOverride(overrideData);
  }

  async deleteShiftOverride(overrideId) {
    return this.appointmentsManager.deleteShiftOverride(overrideId);
  }

  // ================= 8. Backup & Restore =================
  // Delegated to DbBackupManager in js/db-backup.js
  // Parity guardrail: CLINIC_CONFIG?.brandName
  // NOTE:  and  are intentionally excluded from backups.
  // Staff accounts must only ever be created/changed through the vetted
  // admin API (api/admin/users.js), never by restoring arbitrary JSON, and
  // restoring old audit entries would corrupt the audit trail's true
  // chronological order.
  async createFullBackup() {
    return this.backupManager.createFullBackup();
  }

  async restoreFromBackup(data) {
    return this.backupManager.restoreFromBackup(data);
  }

  // ================= 11. Patient Medical Imaging & Lab Reports (v1.4.81) =================
  // Delegated to DbBackupManager in js/db-backup.js
  async getPatientImages(patientId) {
    return this.backupManager.getPatientImages(patientId);
  }

  async addPatientImage(patientId, imageData) {
    return this.backupManager.addPatientImage(patientId, imageData);
  }

  async updatePatientImage(patientId, imageId, updates) {
    return this.backupManager.updatePatientImage(patientId, imageId, updates);
  }

  async deletePatientImage(patientId, imageId) {
    return this.backupManager.deletePatientImage(patientId, imageId);
  }

  // ==========================================
  // Clinic Branding & Profile Settings Engine
  // ==========================================

  /**
   * Retrieves clinic settings.
   * Priority: Firestore cloud document -> LocalStorage cache -> CLINIC_CONFIG defaults.
   * @param {boolean} [forceRefresh=false]
   * @returns {Promise<Object>}
   */
  async getClinicSettings(forceRefresh = false) {
    if (!isConfigured || !firestoreDb) {
      return { ...CLINIC_CONFIG };
    }

    if (!forceRefresh && this.clinicSettingsCache) {
      return this.clinicSettingsCache;
    }

    try {
      const snap = await getDoc(doc(firestoreDb, 'clinic_settings', 'general'));
      if (snap.exists()) {
        const cloudData = snap.data();
        applyConfigOverrides(cloudData);
        this.clinicSettingsCache = { ...CLINIC_CONFIG };
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('clinic_branding_settings', JSON.stringify(cloudData));
          }
        } catch (_) {}
        return this.clinicSettingsCache;
      }
    } catch (err) {
      console.warn('Clinic settings fetch notice:', err.message);
    }

    this.clinicSettingsCache = { ...CLINIC_CONFIG };
    return this.clinicSettingsCache;
  }

  /**
   * Persists updated clinic profile & branding settings to Firestore and local storage.
   * @param {Object} settingsData
   * @param {Object} [currentUser=null]
   * @returns {Promise<Object>}
   */
  async saveClinicSettings(settingsData, currentUser = null) {
    this.ensureConnected();
    if (!settingsData || typeof settingsData !== 'object') {
      throw new Error('بيانات إعدادات المركز غير صالحة.');
    }

    const payload = cleanFirestoreData({
      brandName: settingsData.brandName ? String(settingsData.brandName).trim() : CLINIC_CONFIG.brandName,
      shortName: settingsData.shortName ? String(settingsData.shortName).trim() : (settingsData.brandName || CLINIC_CONFIG.shortName),
      englishName: settingsData.englishName ? String(settingsData.englishName).trim() : (CLINIC_CONFIG.englishName || ''),
      abbreviation: settingsData.abbreviation !== undefined ? String(settingsData.abbreviation).trim() : CLINIC_CONFIG.abbreviation,
      tagline: settingsData.tagline !== undefined ? String(settingsData.tagline).trim() : CLINIC_CONFIG.tagline,
      logoUrl: settingsData.logoUrl !== undefined ? String(settingsData.logoUrl).trim() : (CLINIC_CONFIG.logoUrl || ''),
      director: {
        name: settingsData.director?.name ? String(settingsData.director.name).trim() : (CLINIC_CONFIG.director?.name || ''),
        title: settingsData.director?.title ? String(settingsData.director.title).trim() : (CLINIC_CONFIG.director?.title || '')
      },
      contact: {
        address: settingsData.contact?.address ? String(settingsData.contact.address).trim() : (CLINIC_CONFIG.contact?.address || ''),
        city: settingsData.contact?.city ? String(settingsData.contact.city).trim() : (CLINIC_CONFIG.contact?.city || ''),
        phone: settingsData.contact?.phone ? String(settingsData.contact.phone).trim() : (CLINIC_CONFIG.contact?.phone || ''),
        email: settingsData.contact?.email ? String(settingsData.contact.email).trim() : (CLINIC_CONFIG.contact?.email || '')
      },
      settings: {
        defaultCurrency: settingsData.settings?.defaultCurrency ? String(settingsData.settings.defaultCurrency).trim() : (CLINIC_CONFIG.settings?.defaultCurrency || 'ج.م'),
        allowDoctorDeletePatient: Boolean(settingsData.settings?.allowDoctorDeletePatient),
        enableInsuranceClaims: settingsData.settings?.enableInsuranceClaims !== false,
        enableAttendanceCards: settingsData.settings?.enableAttendanceCards !== false
      },
      features: (settingsData.features && typeof settingsData.features === 'object')
        ? settingsData.features
        : (CLINIC_CONFIG.features || {}),
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || currentUser?.email || 'admin'
    });

    await setDoc(doc(firestoreDb, 'clinic_settings', 'general'), payload, { merge: true });
    try {
      this._suppressNextOwnSettingsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        settingsVersion: increment(1),
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (verErr) {
      console.warn('Clinic settings syncVersion bump notice:', verErr);
    }

    // Update in-memory & local storage
    applyConfigOverrides(payload);
    this.clinicSettingsCache = { ...CLINIC_CONFIG };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('clinic_branding_settings', JSON.stringify(payload));
      }
    } catch (_) {}

    // Log trusted audit entry
    try {
      await this.logAudit(
        'تعديل إعدادات وهوية المركز',
        `تحديث هوية وبيانات المركز (${payload.brandName}) بواسطة ${currentUser?.name || 'مدير النظام'}`,
        currentUser
      );
    } catch (auditErr) {
      console.warn('Clinic settings audit log notice:', auditErr.message);
    }

    return this.clinicSettingsCache;
  }

  /**
   * Initializes and loads clinic settings early.
   * Can be called safely at any lifecycle point.
   */
  async loadClinicSettings() {
    return this.getClinicSettings();
  }
}

export const db = new FirestoreDatabaseService();
