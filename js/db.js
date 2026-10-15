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
  startAfter,
  limit,
  where,
  writeBatch,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb, isConfigured } from './firebase-init.js';
import { CLINIC_CONFIG, DEFAULT_CLINICAL_PROGRAMS, applyConfigOverrides } from './clinic-config.js';
import { cleanDoctorName, formatDoctorName, sortDoctorsByRank, isDoctorExamining, getLocalDateStr, isDoctorMatch, normalizeArabic } from './utils.js';

function cleanFirestoreData(obj) {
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

function getLocalTodayDateStr() {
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
}

const idbCache = new AsyncIdbCache();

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
      if (storedClinical && storedIns) this._optionsLoaded = true;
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
    this._usersListeners = new Set();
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
    this._lastSeenUsersVersion = null;
    this._lastSeenShiftOverridesVersion = null;
    this._lastSeenCashHandoffsVersion = null;
    this._suppressNextOwnExpensesVersionEvent = false;
    this._insuranceSettlementsListeners = new Set();
    this._insuranceClaimsListeners = new Set();
    this._lastSeenInsuranceClaimsVersion = null;
    this._suppressNextOwnInsuranceClaimsVersionEvent = false;
    this._lastSeenInsuranceSettlementsVersion = null;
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
    this._usersPulseInitialized = false;
    this._shiftOverridesPulseInitialized = false;
    this._cashHandoffsPulseInitialized = false;
    this._lastSeenProgramsVersion = null;
    this._lastSeenSettingsVersion = null;
    this._lastSeenOptionsVersion = null;
    this._suppressNextOwnProgramsVersionEvent = false;
    this._suppressNextOwnSettingsVersionEvent = false;
    this._suppressNextOwnOptionsVersionEvent = false;
    // Phase 2: Inflight request deduplication & cash handoff cache
    this._inflightPromises = new Map();
    this._cashHandoffCache = new Map();
    this._suppressNextOwnCashHandoffVersionEvent = false;
    this._suppressNextOwnShiftOverridesVersionEvent = false;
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
    this._shiftOverridesListeners = new Set();
    this._cashHandoffListeners = new Set();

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
    if (this._cashHandoffCache) this._cashHandoffCache.clear();
    this._lastSeenUsersVersion = null;
    this._lastSeenShiftOverridesVersion = null;
    this._lastSeenCashHandoffsVersion = null;
    if (this._insuranceSettlementsCache) this._insuranceSettlementsCache.clear();
    this._lastSeenInsuranceSettlementsVersion = null;
    try {
      idbCache.remove('ascpt_cached_home_visits');
      idbCache.remove('ascpt_home_visits_last_sync');
      idbCache.remove('ascpt_cached_users');
      idbCache.remove('ascpt_users_last_sync');
      idbCache.remove('ascpt_users_cached_version');
      idbCache.remove('ascpt_cached_shift_overrides');
      idbCache.remove('ascpt_shift_overrides_cached_version');
      idbCache.remove('ascpt_cash_handoffs_cached_version');
      idbCache.remove('ascpt_cached_patients');
      idbCache.remove('ascpt_patients_last_sync');
      idbCache.remove('ascpt_cached_appointments');
      localStorage.removeItem('ascpt_cached_users');
      sessionStorage.removeItem('ascpt_cached_patients');
      sessionStorage.removeItem('ascpt_patients_last_sync');
      localStorage.removeItem('ascpt_cached_appointments');
    } catch (_) {}
    console.log('ASCPT: All in-memory database caches invalidated.');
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
  async getPatient(id) {
    if (!id) return null;
    try {
      const patients = await this.getPatients();
      return patients.find(p => p.id === id || p.name === id) || null;
    } catch (_) {
      return null;
    }
  }

  _harvestOptionsFromPatients(patientsList) {
    if (!Array.isArray(patientsList) || patientsList.length === 0) return;
    this.clinicalOptionsCache = this.clinicalOptionsCache || {};
    this.insuranceCompaniesCache = this.insuranceCompaniesCache || {};

    let changed = false;

    patientsList.forEach(p => {
      // 1. Insurance companies from real patient records
      const comp = (p.insuranceCompany || p.insuranceName || '').trim();
      const cType = (p.contractType === 'indirect') ? 'indirect' : 'direct';
      if (comp && comp !== 'نقدي') {
        const curList = this.insuranceCompaniesCache[cType] || [];
        if (!curList.includes(comp)) {
          this.insuranceCompaniesCache[cType] = [...curList, comp];
          const alias = cType === 'direct' ? 'direct_companies' : 'indirect_companies';
          this.insuranceCompaniesCache[alias] = this.insuranceCompaniesCache[cType];
          changed = true;
        }
      }

      // 2. Clinical sheet modalities, procedures, exercises from real clinic records
      const sheet = p.clinicalSheet;
      if (sheet && typeof sheet === 'object') {
        ['modalities', 'procedures', 'exercises'].forEach(prop => {
          const cat = prop === 'modalities' ? 'modality' : prop === 'procedures' ? 'procedure' : 'exercise';
          const items = Array.isArray(sheet[prop]) ? sheet[prop] : [];
          if (items.length > 0) {
            const curItems = this.clinicalOptionsCache[cat] || [];
            let catChanged = false;
            const updated = [...curItems];
            items.forEach(it => {
              const clean = (typeof it === 'string' ? it.trim() : '');
              if (clean && !updated.includes(clean)) {
                updated.push(clean);
                catChanged = true;
              }
            });
            if (catChanged) {
              this.clinicalOptionsCache[cat] = updated;
              this.clinicalOptionsCache[prop] = updated;
              changed = true;
            }
          }
        });
      }
    });

    if (changed) {
      try {
        localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache));
        localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache));
      } catch (_) {}
    }
  }

  async getPatients(forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Fast in-memory cache hit (Zero Firestore reads)
    if (!forceRefresh && this._patientsCache && (now - this._patientsLastFetch < this.PATIENTS_CACHE_TTL)) {
      this._harvestOptionsFromPatients(this._patientsCache);
      return [...this._patientsCache];
    }

    // 2. Try IndexedDB persistent cache (Zero Firestore reads)
    let cachedList = null;
    try {
      cachedList = await idbCache.get('ascpt_cached_patients');
    } catch (_) {}

    if (!forceRefresh && Array.isArray(cachedList) && cachedList.length > 0) {
      this._patientsCache = cachedList;
      this._patientsLastFetch = now;
      this._harvestOptionsFromPatients(cachedList);
      return [...cachedList];
    }

    // 3. Fetch from Firestore if cache is empty or forceRefresh explicitly requested (with Inflight Dedup)
    return this._runInflight('getPatients_' + Boolean(forceRefresh), async () => {
      try {
        let snap;
        // Phase 4: 500 Patients Bootstrap Ceiling
        // When total remote patients exceed 500, fetch the latest 500 patients sorted by createdAt desc.
        // When total count <= 500 (current clinic scale: ~89 patients), fetch without orderBy
        // to guarantee 100% of legacy patients are retrieved even if missing createdAt.
        if (typeof this._remotePatientsCount === 'number' && this._remotePatientsCount > 500) {
          try {
            const q = query(collection(firestoreDb, 'patients'), orderBy('createdAt', 'desc'), limit(500));
            snap = await getDocs(q);
          } catch (qErr) {
            console.warn('Fallback from ordered query to standard collection fetch:', qErr);
            snap = await getDocs(collection(firestoreDb, 'patients'));
          }
        } else {
          snap = await getDocs(collection(firestoreDb, 'patients'));
        }
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        const sorted = list.sort((a, b) => {
          const tA = a.createdAt || a.lastUpdatedAt || '';
          const tB = b.createdAt || b.lastUpdatedAt || '';
          return tB.localeCompare(tA);
        });
        this._patientsCache = sorted;
        this._patientsLastFetch = Date.now();
        this._remotePatientsCount = sorted.length;
        this._harvestOptionsFromPatients(sorted);
        try {
          await idbCache.set('ascpt_cached_patients', sorted);
          await idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
        } catch (_) {}

        // Keep cloud syncVersion accurate with true collection count
        try {
          setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
            patientsCount: sorted.length
          }, { merge: true }).catch(() => {});
        } catch (_) {}

        return [...sorted];
      } catch (err) {
        if (this._patientsCache) {
          console.warn('Returning cached patients due to fetch notice:', err.message);
          return [...this._patientsCache];
        }
        console.error('Firestore getPatients error:', err);
        throw new Error('تعذر تحميل سجل المرضى من قاعدة البيانات.');
      }
    });
  }

  // Real-time zero-cost sync for patients directory via meta/syncVersion trigger doc
  getRemotePatientsCount() {
    return typeof this._remotePatientsCount === 'number' ? this._remotePatientsCount : null;
  }

  async searchPatientInCloud(rawQuery) {
    this.ensureConnected();
    if (!rawQuery || typeof rawQuery !== 'string') return [];
    const trimmed = rawQuery.trim();
    if (!trimmed) return [];

    const cleanDigits = trimmed.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^0-9]/g, '');
    const foundMap = new Map();

    // 1. Search by phone number if query contains digits (minimum 6 digits)
    if (cleanDigits.length >= 6) {
      try {
        const phoneSnap = await getDocs(query(collection(firestoreDb, 'patients'), where('phone', '==', trimmed), limit(5)));
        phoneSnap.docs.forEach(d => foundMap.set(d.id, { ...d.data(), id: d.id }));
      } catch (_) {}

      if (foundMap.size === 0 && cleanDigits.length >= 10) {
        try {
          const altPhone = trimmed.startsWith('0') ? trimmed.slice(1) : ('0' + trimmed);
          const altSnap = await getDocs(query(collection(firestoreDb, 'patients'), where('phone', '==', altPhone), limit(5)));
          altSnap.docs.forEach(d => foundMap.set(d.id, { ...d.data(), id: d.id }));
        } catch (_) {}
      }
    }

    // 2. Search by prefix name in cloud
    if (foundMap.size === 0) {
      try {
        const nameSnap = await getDocs(query(
          collection(firestoreDb, 'patients'),
          where('name', '>=', trimmed),
          where('name', '<=', trimmed + '\uf8ff'),
          limit(10)
        ));
        nameSnap.docs.forEach(d => foundMap.set(d.id, { ...d.data(), id: d.id }));
      } catch (_) {}
    }

    const foundList = Array.from(foundMap.values());

    // Merge into local cache and IndexedDB so subsequent local searches find this patient immediately (0 reads)
    if (foundList.length > 0) {
      if (!Array.isArray(this._patientsCache)) {
        this._patientsCache = [];
      }
      for (const p of foundList) {
        const idx = this._patientsCache.findIndex(existing => existing.id === p.id);
        if (idx !== -1) {
          this._patientsCache[idx] = { ...this._patientsCache[idx], ...p };
        } else {
          this._patientsCache.unshift(p);
        }
      }
      try {
        await idbCache.set('ascpt_cached_patients', this._patientsCache);
      } catch (_) {}
    }

    return foundList;
  }

  // ================= Centralized Sync Bus Pulse Engine =================
  _ensureSyncBusStarted() {
    if (!this.isCloud) return;
    if (this._syncBusUnsubscribe) return;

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

        // 1.5 Process Users Delta Pulse
        try {
          await this._handleUsersSyncPulse(data);
        } catch (userErr) {
          console.warn('SyncBus users pulse notice:', userErr);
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

        // 6.5 Process Shift Overrides Delta Pulse
        try {
          await this._handleShiftOverridesSyncPulse(data);
        } catch (shiftErr) {
          console.warn('SyncBus shift overrides pulse notice:', shiftErr);
        }

        // 6.6 Process Cash Handoffs Delta Pulse
        try {
          await this._handleCashHandoffsSyncPulse(data);
        } catch (cashErr) {
          console.warn('SyncBus cash handoffs pulse notice:', cashErr);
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
    const hasUsers = this._usersListeners && this._usersListeners.size > 0;
    const hasAppointments = this._appointmentsListeners && this._appointmentsListeners.size > 0;
    const hasExpenses = this._expensesListeners && this._expensesListeners.size > 0;
    const hasInsuranceClaims = this._insuranceClaimsListeners && this._insuranceClaimsListeners.size > 0;
    const hasInsuranceSettlements = this._insuranceSettlementsListeners && this._insuranceSettlementsListeners.size > 0;
    const hasSessions = this._sessionsListeners && this._sessionsListeners.size > 0;
    const hasPrograms = this._programsListeners && this._programsListeners.size > 0;
    const hasSettings = this._settingsListeners && this._settingsListeners.size > 0;
    const hasOptions = this._optionsListeners && this._optionsListeners.size > 0;
    const hasShiftOverrides = this._shiftOverridesListeners && this._shiftOverridesListeners.size > 0;
    const hasCashHandoffs = this._cashHandoffListeners && this._cashHandoffListeners.size > 0;
    const hasGeneric = this._syncBusSubscribers && this._syncBusSubscribers.size > 0;

    if (!hasPatients && !hasUsers && !hasAppointments && !hasExpenses && !hasInsuranceClaims && !hasInsuranceSettlements && !hasSessions && !hasPrograms && !hasSettings && !hasOptions && !hasShiftOverrides && !hasCashHandoffs && !hasGeneric) {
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
      this._usersPulseInitialized = false;
      this._shiftOverridesPulseInitialized = false;
      this._cashHandoffsPulseInitialized = false;
    }
  }

  async _handleUsersSyncPulse(data) {
    const currentVersion = Number(data?.usersVersion || 0);
    if (!currentVersion) return;

    const previousVersion = this._lastSeenUsersVersion;

    if (!this._usersPulseInitialized) {
      this._usersPulseInitialized = true;
      let localVersion = null;
      try { localVersion = await idbCache.get('ascpt_users_cached_version'); } catch (_) {}
      this._lastSeenUsersVersion = currentVersion;
      if (localVersion === currentVersion) return;

      this._usersCache = null;
      this._usersLastFetch = 0;
      try { await idbCache.set('ascpt_users_cached_version', currentVersion); } catch (_) {}
      if (this._usersListeners?.size) {
        try {
          const list = await this.getUsers(true);
          await idbCache.set('ascpt_users_cached_version', currentVersion);
          this._dispatchUsersChange(list);
        } catch (_) {}
      }
      return;
    }

    if (typeof previousVersion === 'number' && currentVersion <= previousVersion) return;
    this._lastSeenUsersVersion = currentVersion;

    const action = data.lastChangedUserAction || 'updated';
    const targetUid = data.lastChangedUserUid || null;

    if (typeof previousVersion === 'number' && currentVersion === previousVersion + 1 && targetUid) {
      if (action === 'deleted') {
        this._usersCache = Array.isArray(this._usersCache)
          ? this._usersCache.filter(u => (u.id || u.uid) !== targetUid)
          : this._usersCache;
        this._usersLastFetch = Date.now();
        await idbCache.set('ascpt_cached_users', this._usersCache || []);
        await idbCache.set('ascpt_users_cached_version', currentVersion);
        await idbCache.set('ascpt_users_last_sync', String(Date.now()));
        this._dispatchUsersChange(this._usersCache || []);
        return;
      }

      try {
        const snap = await getDoc(doc(firestoreDb, 'users', targetUid));
        if (snap.exists()) {
          const userData = { ...snap.data(), id: snap.id };
          const list = Array.isArray(this._usersCache) ? [...this._usersCache] : [];
          const idx = list.findIndex(u => (u.id || u.uid) === targetUid);
          if (idx >= 0) list[idx] = { ...list[idx], ...userData };
          else list.unshift(userData);
          this._usersCache = list;
          this._usersLastFetch = Date.now();
          await idbCache.set('ascpt_cached_users', list);
          await idbCache.set('ascpt_users_cached_version', currentVersion);
          await idbCache.set('ascpt_users_last_sync', String(Date.now()));
          this._dispatchUsersChange(list);
          return;
        }
      } catch (_) {}
    }

    this._usersCache = null;
    this._usersLastFetch = 0;
    await idbCache.set('ascpt_users_cached_version', currentVersion);
    if (this._usersListeners?.size) {
      try {
        const list = await this.getUsers(true);
        await idbCache.set('ascpt_users_cached_version', currentVersion);
        this._dispatchUsersChange(list);
      } catch (_) {}
    }
  }

  _dispatchUsersChange(usersList) {
    this._usersListeners?.forEach(cb => {
      try { if (typeof cb === 'function') cb(usersList); } catch (err) {
        console.warn('Users sync callback notice:', err);
      }
    });
  }

  subscribeToUsers(callback) {
    if (!this.isCloud) return () => {};
    if (!this._usersListeners) this._usersListeners = new Set();
    if (typeof callback === 'function') this._usersListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._usersListeners?.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  async _handleShiftOverridesSyncPulse(data) {
    const currentVersion = Number(data?.shiftOverridesVersion || 0);
    if (!currentVersion) return;

    const previousVersion = this._lastSeenShiftOverridesVersion;

    if (!this._shiftOverridesPulseInitialized) {
      this._shiftOverridesPulseInitialized = true;
      let localVersion = null;
      try { localVersion = await idbCache.get('ascpt_shift_overrides_cached_version'); } catch (_) {}
      this._lastSeenShiftOverridesVersion = currentVersion;
      if (localVersion === currentVersion) return;

      this._shiftOverridesByDateCache?.clear();
      this._shiftOverridesCache = null;
      this._shiftOverridesLastFetch = 0;
      try { await idbCache.set('ascpt_shift_overrides_cached_version', currentVersion); } catch (_) {}
      if (this._shiftOverridesListeners?.size) {
        try {
          const changedDate = data.lastChangedShiftOverrideDate || null;
          const list = await this.getShiftOverrides(changedDate, true);
          this._dispatchShiftOverridesChange({ action: 'reload', date: changedDate, overrides: list, version: currentVersion });
        } catch (_) {}
      }
      return;
    }

    if (typeof previousVersion === 'number' && currentVersion <= previousVersion) return;
    this._lastSeenShiftOverridesVersion = currentVersion;

    const action = data.lastChangedShiftOverrideAction || 'updated';
    const targetId = data.lastChangedShiftOverrideId || null;
    const changedDate = data.lastChangedShiftOverrideDate || null;

    if (previousVersion !== null && currentVersion === previousVersion + 1 && targetId) {
      if (action === 'deleted') {
        if (this._shiftOverridesCache) {
          this._shiftOverridesCache = this._shiftOverridesCache.filter(o => o.id !== targetId);
          this._shiftOverridesLastFetch = Date.now();
          await idbCache.set('ascpt_cached_shift_overrides', this._shiftOverridesCache);
        }
        if (changedDate && this._shiftOverridesByDateCache?.has(changedDate)) {
          const next = this._shiftOverridesByDateCache.get(changedDate).data.filter(o => o.id !== targetId);
          this._shiftOverridesByDateCache.set(changedDate, { data: next, time: Date.now() });
          await idbCache.set('ascpt_shift_overrides_date_' + changedDate, next);
        }
        await idbCache.set('ascpt_shift_overrides_cached_version', currentVersion);
        this._dispatchShiftOverridesChange({ action: 'deleted', overrideId: targetId, date: changedDate, version: currentVersion });
        return;
      }

      try {
        const snap = await getDoc(doc(firestoreDb, 'shift_overrides', targetId));
        if (snap.exists()) {
          const item = { id: snap.id, ...snap.data() };
          const list = Array.isArray(this._shiftOverridesCache) ? [...this._shiftOverridesCache] : [];
          const idx = list.findIndex(o => o.id === targetId);
          if (idx >= 0) list[idx] = item;
          else list.push(item);
          this._shiftOverridesCache = list;
          this._shiftOverridesLastFetch = Date.now();
          await idbCache.set('ascpt_cached_shift_overrides', list);
          if (item.date) {
            const next = list.filter(o => o.date === item.date);
            this._shiftOverridesByDateCache.set(item.date, { data: next, time: Date.now() });
            await idbCache.set('ascpt_shift_overrides_date_' + item.date, next);
          }
          await idbCache.set('ascpt_shift_overrides_cached_version', currentVersion);
          this._dispatchShiftOverridesChange({ action, overrideId: targetId, override: item, date: item.date || changedDate, version: currentVersion });
          return;
        }
      } catch (_) {}
    }

    this._shiftOverridesByDateCache?.clear();
    this._shiftOverridesCache = null;
    this._shiftOverridesLastFetch = 0;
    await idbCache.set('ascpt_shift_overrides_cached_version', currentVersion);
    if (this._shiftOverridesListeners?.size) {
      try {
        const list = await this.getShiftOverrides(changedDate, true);
        this._dispatchShiftOverridesChange({ action: 'reload', date: changedDate, overrides: list, version: currentVersion });
      } catch (_) {}
    }
  }

  _dispatchShiftOverridesChange(payload) {
    this._shiftOverridesListeners?.forEach(cb => {
      try { if (typeof cb === 'function') cb(payload); } catch (err) {
        console.warn('Shift overrides sync callback notice:', err);
      }
    });
  }

  subscribeToShiftOverrides(callback) {
    if (!this.isCloud) return () => {};
    if (!this._shiftOverridesListeners) this._shiftOverridesListeners = new Set();
    if (typeof callback === 'function') this._shiftOverridesListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._shiftOverridesListeners?.delete(callback);
      this._maybeStopSyncBus();
    };
  }

  async _handleCashHandoffsSyncPulse(data) {
    const currentVersion = Number(data?.cashHandoffsVersion || 0);
    if (!currentVersion) return;

    if (this._suppressNextOwnCashHandoffVersionEvent) {
      this._suppressNextOwnCashHandoffVersionEvent = false;
      this._lastSeenCashHandoffsVersion = currentVersion;
      await idbCache.set('ascpt_cash_handoffs_cached_version', currentVersion);
      return;
    }

    const previousVersion = this._lastSeenCashHandoffsVersion;

    if (!this._cashHandoffsPulseInitialized) {
      this._cashHandoffsPulseInitialized = true;
      let localVersion = null;
      try { localVersion = await idbCache.get('ascpt_cash_handoffs_cached_version'); } catch (_) {}
      this._lastSeenCashHandoffsVersion = currentVersion;
      if (localVersion === currentVersion) return;

      try { await idbCache.set('ascpt_cash_handoffs_cached_version', currentVersion); } catch (_) {}
      if (this._cashHandoffListeners?.size) {
        const dateStr = data.lastChangedCashHandoffDate || null;
        if (dateStr) {
          try {
            const snap = await getDoc(doc(firestoreDb, 'cash_handoffs', dateStr));
            const handoff = snap.exists() ? snap.data() : null;
            if (handoff) {
              this._cashHandoffCache.set(dateStr, { data: handoff, time: Date.now() });
              await idbCache.set('ascpt_cash_handoff_' + dateStr, handoff);
            } else {
              this._cashHandoffCache.delete(dateStr);
              await idbCache.remove('ascpt_cash_handoff_' + dateStr);
            }
            this._dispatchCashHandoffChange({
              action: data.lastChangedCashHandoffAction || 'updated',
              date: dateStr,
              handoff,
              version: currentVersion
            });
          } catch (_) {}
        }
      }
      return;
    }

    if (typeof previousVersion === 'number' && currentVersion <= previousVersion) return;
    this._lastSeenCashHandoffsVersion = currentVersion;

    const dateStr = data.lastChangedCashHandoffDate || null;
    const action = data.lastChangedCashHandoffAction || 'updated';
    if (!dateStr) return;

    try {
      const snap = await getDoc(doc(firestoreDb, 'cash_handoffs', dateStr));
      const handoff = snap.exists() ? snap.data() : null;
      if (handoff) {
        this._cashHandoffCache.set(dateStr, { data: handoff, time: Date.now() });
        await idbCache.set('ascpt_cash_handoff_' + dateStr, handoff);
      } else {
        this._cashHandoffCache.delete(dateStr);
        await idbCache.remove('ascpt_cash_handoff_' + dateStr);
      }
      await idbCache.set('ascpt_cash_handoffs_cached_version', currentVersion);
      this._dispatchCashHandoffChange({ action, date: dateStr, handoff, version: currentVersion });
    } catch (err) {
      console.warn('Cash handoff delta-fetch notice:', err);
    }
  }

  _dispatchCashHandoffChange(payload) {
    this._cashHandoffListeners?.forEach(cb => {
      try { if (typeof cb === 'function') cb(payload); } catch (err) {
        console.warn('Cash handoff sync callback notice:', err);
      }
    });
  }

  subscribeToCashHandoffs(callback) {
    if (!this.isCloud) return () => {};
    if (!this._cashHandoffListeners) this._cashHandoffListeners = new Set();
    if (typeof callback === 'function') this._cashHandoffListeners.add(callback);
    this._ensureSyncBusStarted();
    return () => {
      this._cashHandoffListeners?.delete(callback);
      this._maybeStopSyncBus();
    };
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
    if (this._programsListeners) {
      this._programsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(programsList);
        } catch (cbErr) {
          console.warn('Programs sync listener notice:', cbErr);
        }
      });
    }
  }

  async _handleProgramsSyncPulse(data) {
    const currentVersion = (data && typeof data.programsVersion === 'number') ? data.programsVersion : 0;
    if (!currentVersion) return;

    // 1. Skip writer's own echo
    if (this._suppressNextOwnProgramsVersionEvent) {
      this._suppressNextOwnProgramsVersionEvent = false;
      this._lastSeenProgramsVersion = currentVersion;
      try {
        await idbCache.set('ascpt_programs_cached_version', currentVersion);
        localStorage.setItem('ascpt_programs_cached_version', String(currentVersion));
      } catch (_) {}
      return;
    }

    if (!this._programsPulseInitialized) {
      this._programsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_programs_cached_version');
      } catch (_) {}
      if (localVersion === null) {
        try {
          const stored = localStorage.getItem('ascpt_programs_cached_version');
          if (stored) localVersion = Number(stored);
        } catch (_) {}
      }

      this._lastSeenProgramsVersion = currentVersion;

      // If version matches and cache exists in memory, 0 cloud reads!
      if (localVersion === currentVersion && Array.isArray(this.clinicalProgramsCache) && this.clinicalProgramsCache.length > 0) {
        return;
      }
    }

    if (typeof this._lastSeenProgramsVersion === 'number' && currentVersion <= this._lastSeenProgramsVersion) {
      return;
    }

    this._lastSeenProgramsVersion = currentVersion;

    // Targeted single doc read: doc(firestoreDb, 'clinical_options', 'programs')
    try {
      const snap = await getDoc(doc(firestoreDb, 'clinical_options', 'programs'));
      if (snap.exists()) {
        const pData = snap.data();
        let items = Array.isArray(pData?.items) ? pData.items : (Array.isArray(pData?.programs) ? pData.programs : null);
        if (items && items.length > 0) {
          items = items.filter(p => p.id !== 'quadriplegia' && p.code !== 'quadriplegia');
          this.clinicalProgramsCache = items;
          try {
            localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(items));
            await idbCache.set('ascpt_cached_clinical_programs', items);
            await idbCache.set('ascpt_programs_cached_version', currentVersion);
            localStorage.setItem('ascpt_programs_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchProgramsChange(items);
        }
      }
    } catch (docErr) {
      console.warn('SyncBus programs fetch single doc notice:', docErr);
    }
  }

  subscribeToClinicalPrograms(callback) {
    if (!this.isCloud) return () => {};
    if (!this._programsListeners) {
      this._programsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._programsListeners.add(callback);
    }

    // On initial attach, pass cached programs immediately (0 cloud reads)
    try {
      const current = this.getClinicalPrograms(true);
      if (typeof callback === 'function') callback(current);
    } catch (_) {}

    this._ensureSyncBusStarted();

    return () => {
      if (this._programsListeners) {
        this._programsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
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
    }

    if (typeof this._lastSeenSettingsVersion === 'number' && currentVersion <= this._lastSeenSettingsVersion) {
      return;
    }

    this._lastSeenSettingsVersion = currentVersion;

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
    }

    if (typeof this._lastSeenOptionsVersion === 'number' && currentVersion <= this._lastSeenOptionsVersion) {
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
    if (this._patientsListeners) {
      this._patientsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(patientsList);
        } catch (cbErr) {
          console.warn('Patients sync listener notice:', cbErr);
        }
      });
    }
  }

  async _handlePatientsSyncPulse(data) {
    const currentVersion = (data && typeof data.patientsVersion === 'number') ? data.patientsVersion : 0;
    const remoteCount = (data && typeof data.patientsCount === 'number') ? data.patientsCount : null;
    if (typeof remoteCount === 'number') {
      this._remotePatientsCount = remoteCount;
    }

    // 1. Skip the writer's own echo (already patched synchronously in-memory)
    if (this._suppressNextOwnPatientsVersionEvent) {
      this._suppressNextOwnPatientsVersionEvent = false;
      this._lastSeenPatientsVersion = currentVersion;
      try { idbCache.set('ascpt_patients_cached_version', currentVersion); } catch (_) {}
      return;
    }

    if (!this._patientsPulseInitialized) {
      this._patientsPulseInitialized = true;
      let localVersion = null;
      try {
        localVersion = await idbCache.get('ascpt_patients_cached_version');
      } catch (_) {}

      this._lastSeenPatientsVersion = currentVersion;

      const localCount = Array.isArray(this._patientsCache) ? this._patientsCache.length : 0;
      const countMatches = (remoteCount === null || remoteCount === localCount);

      // If local version matches current remote version AND count matches, we are already synchronized! (0 reads)
      if (localVersion === currentVersion && countMatches && localCount > 0) {
        return;
      }

      // If single sequential version difference (+1) while app was asleep, do a single doc delta-fetch (1 read)!
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1 && (remoteCount === null || remoteCount === localCount + 1)) {
        const action = data ? data.lastChangedPatientAction : null;
        const targetId = data ? data.lastChangedPatientId : null;
        if (targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(this._patientsCache)) {
          if (action === 'deleted') {
            this._patientsCache = this._patientsCache.filter(p => p.id !== targetId);
            this._patientsLastFetch = Date.now();
            try {
              idbCache.set('ascpt_cached_patients', this._patientsCache);
              idbCache.set('ascpt_patients_cached_version', currentVersion);
            } catch (_) {}
            this._dispatchPatientsChange([...this._patientsCache]);
            return;
          }
          try {
            const pSnap = await getDoc(doc(firestoreDb, 'patients', targetId));
            if (pSnap.exists()) {
              const docData = { id: pSnap.id, ...pSnap.data() };
              const idx = this._patientsCache.findIndex(p => p.id === targetId);
              if (idx !== -1) {
                this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
              } else {
                this._patientsCache.unshift(docData);
              }
              this._patientsCache.sort((a, b) => {
                const tA = a.createdAt || a.lastUpdatedAt || '';
                const tB = b.createdAt || b.lastUpdatedAt || '';
                return tB.localeCompare(tA);
              });
              this._patientsLastFetch = Date.now();
              try {
                idbCache.set('ascpt_cached_patients', this._patientsCache);
                idbCache.set('ascpt_patients_cached_version', currentVersion);
              } catch (_) {}
              this._dispatchPatientsChange([...this._patientsCache]);
              return;
            }
          } catch (_) {}
        }
      }

      // Missed small batch of updates while asleep? (e.g. 2 to 10 patients added/updated)
      if (Array.isArray(data?.recentChangedPatients) && typeof localVersion === 'number' && currentVersion > localVersion && currentVersion <= localVersion + 10 && Array.isArray(this._patientsCache)) {
        try {
          const recentList = data.recentChangedPatients.slice(-15);
          const missingIds = [...new Set(recentList.map(r => r.id).filter(id => id && !this._patientsCache.some(p => p.id === id)))];
          if (missingIds.length > 0 && missingIds.length <= 10) {
            const fetchedSnaps = await Promise.all(missingIds.map(id => getDoc(doc(firestoreDb, 'patients', id))));
            let anyAdded = false;
            for (const s of fetchedSnaps) {
              if (s.exists()) {
                const docData = { id: s.id, ...s.data() };
                const idx = this._patientsCache.findIndex(p => p.id === s.id);
                if (idx !== -1) {
                  this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
                } else {
                  this._patientsCache.unshift(docData);
                }
                anyAdded = true;
              }
            }
            if (anyAdded) {
              this._patientsCache.sort((a, b) => {
                const tA = a.createdAt || a.lastUpdatedAt || '';
                const tB = b.createdAt || b.lastUpdatedAt || '';
                return tB.localeCompare(tA);
              });
              this._patientsLastFetch = Date.now();
              try {
                idbCache.set('ascpt_cached_patients', this._patientsCache);
                idbCache.set('ascpt_patients_cached_version', currentVersion);
              } catch (_) {}
              this._dispatchPatientsChange([...this._patientsCache]);
              return;
            }
          }
        } catch (_) {}
      }

      // If we already have patients loaded from disk/cache, protect the local cache!
      if (Array.isArray(this._patientsCache) && this._patientsCache.length > 0) {
        if (localVersion === null) {
          try { idbCache.set('ascpt_patients_cached_version', currentVersion); } catch (_) {}
        }
        return;
      }

      // Try to populate from IndexedDB persistent cache first without touching network
      if (!this._patientsCache || this._patientsCache.length === 0) {
        try {
          const fromIdb = await idbCache.get('ascpt_cached_patients');
          if (Array.isArray(fromIdb) && fromIdb.length > 0) {
            this._patientsCache = fromIdb;
            this._patientsLastFetch = Date.now();
            this._remotePatientsCount = fromIdb.length;
            this._harvestOptionsFromPatients(fromIdb);
            if (localVersion === null) {
              try { idbCache.set('ascpt_patients_cached_version', currentVersion); } catch (_) {}
            }
            return;
          }
        } catch (_) {}
      }

      // Only fall back to full collection fetch if local cache is genuinely empty AND someone is actively listening
      if ((!this._patientsCache || this._patientsCache.length === 0) && this._patientsListeners && this._patientsListeners.size > 0) {
        try {
          const list = await this.getPatients(true);
          try {
            await idbCache.set('ascpt_patients_cached_version', currentVersion);
          } catch (_) {}
          this._dispatchPatientsChange(list);
        } catch (_) {}
      }
      return;
    }

    if (this._lastSeenPatientsVersion === currentVersion) {
      return;
    }

    const isSequential = (typeof this._lastSeenPatientsVersion === 'number' && currentVersion === this._lastSeenPatientsVersion + 1);
    const action = data ? data.lastChangedPatientAction : null;
    const targetId = data ? data.lastChangedPatientId : null;

    this._lastSeenPatientsVersion = currentVersion;

    // 2. Delta-fetch optimization: single-doc read (created/updated) or 0-read (deleted)
    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(this._patientsCache)) {
      if (action === 'deleted') {
        this._patientsCache = this._patientsCache.filter(p => p.id !== targetId);
        this._patientsLastFetch = Date.now();
        try {
          idbCache.set('ascpt_cached_patients', this._patientsCache);
          idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
          idbCache.set('ascpt_patients_cached_version', currentVersion);
        } catch (_) {}
        this._dispatchPatientsChange([...this._patientsCache]);
        return;
      }

      try {
        // EXACTLY 1 DOC READ FOR NEW/EDITED PATIENT! ZERO PULL-TO-REFRESH!
        const pSnap = await getDoc(doc(firestoreDb, 'patients', targetId));
        if (pSnap.exists()) {
          const docData = { id: pSnap.id, ...pSnap.data() };
          const idx = this._patientsCache.findIndex(p => p.id === targetId);
          if (idx !== -1) {
            this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
          } else {
            this._patientsCache.unshift(docData);
          }
          this._patientsCache.sort((a, b) => {
            const tA = a.createdAt || a.lastUpdatedAt || '';
            const tB = b.createdAt || b.lastUpdatedAt || '';
            return tB.localeCompare(tA);
          });
          this._patientsLastFetch = Date.now();
          try {
            idbCache.set('ascpt_cached_patients', this._patientsCache);
            idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
            idbCache.set('ascpt_patients_cached_version', currentVersion);
          } catch (_) {}
          this._dispatchPatientsChange([...this._patientsCache]);
          return;
        } else {
          this._patientsCache = this._patientsCache.filter(p => p.id !== targetId);
          this._patientsLastFetch = Date.now();
          try {
            idbCache.set('ascpt_cached_patients', this._patientsCache);
            idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
            idbCache.set('ascpt_patients_cached_version', currentVersion);
          } catch (_) {}
          this._dispatchPatientsChange([...this._patientsCache]);
          return;
        }
      } catch (docErr) {
        console.warn('subscribeToPatients delta-fetch single doc notice, falling back to full refresh:', docErr);
      }
    }

    // Small batch delta (2 to 10 patients added/updated while tab in background)
    if (Array.isArray(data?.recentChangedPatients) && Array.isArray(this._patientsCache)) {
      try {
        const recentList = data.recentChangedPatients.slice(-10);
        const missingIds = [...new Set(recentList.map(r => r.id).filter(id => id && !this._patientsCache.some(p => p.id === id)))];
        if (missingIds.length > 0 && missingIds.length <= 10) {
          const fetchedSnaps = await Promise.all(missingIds.map(id => getDoc(doc(firestoreDb, 'patients', id))));
          let anyAdded = false;
          for (const s of fetchedSnaps) {
            if (s.exists()) {
              const docData = { id: s.id, ...s.data() };
              const idx = this._patientsCache.findIndex(p => p.id === s.id);
              if (idx !== -1) {
                this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
              } else {
                this._patientsCache.unshift(docData);
              }
              anyAdded = true;
            }
          }
          if (anyAdded) {
            this._patientsCache.sort((a, b) => {
              const tA = a.createdAt || a.lastUpdatedAt || '';
              const tB = b.createdAt || b.lastUpdatedAt || '';
              return tB.localeCompare(tA);
            });
            this._patientsLastFetch = Date.now();
            try {
              idbCache.set('ascpt_cached_patients', this._patientsCache);
              idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
              idbCache.set('ascpt_patients_cached_version', currentVersion);
            } catch (_) {}
            this._dispatchPatientsChange([...this._patientsCache]);
            return;
          }
        }
      } catch (_) {}
    }

    // 3. Gap fallback: only if version jump > 10 or unknown error AND someone is actively listening
    if (this._patientsListeners && this._patientsListeners.size > 0) {
      try {
        const list = await this.getPatients(true);
        try {
          await idbCache.set('ascpt_patients_cached_version', currentVersion);
        } catch (_) {}
        this._dispatchPatientsChange(list);
      } catch (err) {
        console.warn('subscribeToPatients refetch notice:', err);
      }
    }
  }

  subscribeToPatients(callback) {
    if (!this.isCloud) return () => {};
    if (!this._patientsListeners) this._patientsListeners = new Set();
    if (typeof callback === 'function') {
      this._patientsListeners.add(callback);
    }

    // On first attach, load from local cache first if available (Zero Firestore reads)
    this.getPatients(false)
      .then((list) => {
        if (typeof callback === 'function') callback(list);
      })
      .catch((err) => {
        console.warn('subscribeToPatients initial fetch notice:', err);
      });

    this._ensureSyncBusStarted();

    return () => {
      if (this._patientsListeners) {
        this._patientsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  async savePatient(patientData, currentUser) {
    this.ensureConnected();
    const isEdit = Boolean(patientData.id);
    const patientId = patientData.id || doc(collection(firestoreDb, 'patients')).id;

    const dataToSave = {
      ...patientData,
      id: patientId,
      lastUpdatedAt: new Date().toISOString(),
      lastUpdatedBy: currentUser?.name || 'طاقم المركز'
    };

    if (dataToSave.doctor) dataToSave.doctor = formatDoctorName(dataToSave.doctor);
    if (dataToSave.examiningDoctor) dataToSave.examiningDoctor = formatDoctorName(dataToSave.examiningDoctor);
    if (dataToSave.lastTreatingDoctor) dataToSave.lastTreatingDoctor = formatDoctorName(dataToSave.lastTreatingDoctor);

    if (!isEdit) {
      dataToSave.createdAt = new Date().toISOString();
      dataToSave.createdBy = currentUser?.name || 'استقبال المركز';
    }

    try {
      await setDoc(doc(firestoreDb, 'patients', patientId), dataToSave, { merge: true });
      try {
        this._suppressNextOwnPatientsVersionEvent = true;
        const syncPayload = {
          patientsVersion: increment(1),
          lastChangedPatientId: patientId,
          lastChangedPatientAction: isEdit ? 'updated' : 'created',
          recentChangedPatients: arrayUnion({
            id: patientId,
            action: isEdit ? 'updated' : 'created',
            ts: Date.now()
          })
        };
        if (!isEdit) {
          syncPayload.patientsCount = increment(1);
        }
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true });
        if (typeof this._lastSeenPatientsVersion === 'number') {
          this._lastSeenPatientsVersion++;
          try { idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment patientsVersion:', verErr);
      }

      // Update in-memory cache and sessionStorage in place (0 additional reads)
      if (this._patientsCache) {
        const idx = this._patientsCache.findIndex(p => p.id === patientId);
        if (idx !== -1) {
          this._patientsCache[idx] = { ...this._patientsCache[idx], ...dataToSave };
        } else {
          this._patientsCache.unshift(dataToSave);
        }
        this._patientsLastFetch = Date.now();
      }
      try {
        if (this._patientsCache) {
          idbCache.set('ascpt_cached_patients', this._patientsCache);
          idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
        }
      } catch (_) {}

      return { status: isEdit ? 'updated' : 'created', id: patientId };
    } catch (err) {
      console.error('Firestore savePatient error:', err);
      throw new Error('فشل حفظ بيانات المريض في قاعدة البيانات.');
    }
  }

  async deletePatient(patientId) {
    this.ensureConnected();
    try {
      await deleteDoc(doc(firestoreDb, 'patients', patientId));
      try {
        this._suppressNextOwnPatientsVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          patientsVersion: increment(1),
          patientsCount: increment(-1),
          lastChangedPatientId: patientId,
          lastChangedPatientAction: 'deleted',
          recentChangedPatients: arrayUnion({
            id: patientId,
            action: 'deleted',
            ts: Date.now()
          })
        }, { merge: true });
        if (typeof this._lastSeenPatientsVersion === 'number') {
          this._lastSeenPatientsVersion++;
          try { idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment patientsVersion:', verErr);
      }
      if (this._patientsCache) {
        this._patientsCache = this._patientsCache.filter(p => p.id !== patientId);
        this._patientsLastFetch = Date.now();
        try {
          idbCache.set('ascpt_cached_patients', this._patientsCache);
          idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
        } catch (_) {}
      }
      return true;
    } catch (err) {
      console.error('Firestore deletePatient error:', err);
      throw new Error('فشل حذف ملف المريض من قاعدة البيانات.');
    }
  }

  // ================= 2. Sessions Management (Zero-Cost Scoped Architecture) =================
  async getSessions(filterDate = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Specific Day Scoped Query (e.g. today 'YYYY-MM-DD') -> Reads only that single day's docs (~20 docs vs 2,000)!
    if (filterDate && filterDate.length === 10) {
      const todayStr = getLocalDateStr();
      const isToday = (filterDate === todayStr);
      const cached = this._sessionsByDateCache.get(filterDate);
      // Today's log is live: do not return stale in-memory day data.
      if (!forceRefresh && !isToday && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      // Zero-Cost: For historical days, extract from an in-memory parent-month cache.
      // Today's log must query its own day data; a stale month snapshot can otherwise hide
      // sessions created or synced after the month cache was built.
      const monthKey = filterDate.substring(0, 7);
      if (!forceRefresh && !isToday && this._sessionsByDateCache && this._sessionsByDateCache.has(monthKey)) {
        const monthCached = this._sessionsByDateCache.get(monthKey);
        if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
          const list = (monthCached.data || []).filter(s => s.date === filterDate);
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
          return [...sorted];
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
      if (!forceRefresh) {
        try {
          const idbMonthData = await idbCache.get('ascpt_sessions_month_' + monthKey);
          if (Array.isArray(idbMonthData) && idbMonthData.length > 0) {
            const list = idbMonthData.filter(s => s.date === filterDate);
            const todayStr = getLocalDateStr();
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

      return this._runInflight('getSessions_' + filterDate + '_' + Boolean(forceRefresh), async () => {
        try {
          const q = query(
            collection(firestoreDb, 'sessions'),
            where('date', '==', filterDate)
          );
          const snap = await getDocs(q);
          const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: Date.now() });
          list.forEach(s => this._sessionDocCache.set(s.id, s));
          try {
            await idbCache.set('ascpt_sessions_date_' + filterDate, sorted);
          } catch (_) {}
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
      const cached = this._sessionsByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
        return [...cached.data];
      }

      // Check persistent IndexedDB disk cache for month (0 Firestore reads across tab/device reloads)
      if (!forceRefresh) {
        try {
          const idbMonthData = await idbCache.get('ascpt_sessions_month_' + filterDate);
          if (Array.isArray(idbMonthData)) {
            const sorted = this._filterAndSortSessions(idbMonthData, filterDate);
            this._sessionsByDateCache.set(filterDate, { data: sorted, time: now });
            sorted.forEach(s => this._sessionDocCache.set(s.id, s));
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
          const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
          const sorted = this._filterAndSortSessions(list, filterDate);
          this._sessionsByDateCache.set(filterDate, { data: sorted, time: Date.now() });
          list.forEach(s => this._sessionDocCache.set(s.id, s));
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
    const cacheKey = `doc_${docUid || docName}_${monthStr || 'all'}`;
    if (!this._sessionsByDoctorCache) this._sessionsByDoctorCache = new Map();
    const cached = this._sessionsByDoctorCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.MONTH_CACHE_TTL)) {
      return [...cached.data];
    }

    // Zero-Cost Check: If parent month is already cached in memory, filter locally in 0 reads!
    if (monthStr && this._sessionsByDateCache && this._sessionsByDateCache.has(monthStr)) {
      const monthCached = this._sessionsByDateCache.get(monthStr);
      if (monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
        const list = (monthCached.data || []).filter(s => isDoctorMatch(s, docUid, docName));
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
          const list = idbMonthData.filter(s => isDoctorMatch(s, docUid, docName));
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
          this._sessionsByDoctorCache.set(cacheKey, { data: idbDocSessions, time: now });
          idbDocSessions.forEach(s => this._sessionDocCache.set(s.id, s));
          return [...idbDocSessions];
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
            'الدكتورة ' + cleanDoc,
            'الدكتوره ' + cleanDoc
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

        if (monthStr) {
          list = list.filter(s => s.date && s.date.startsWith(monthStr));
        }

        // Name-variant queries above are intentionally kept for historical
        // sessions, but every result must pass the same doctor attribution
        // rule before it reaches the dashboard.
        list = list.filter(s => isDoctorMatch(s, docUid, docName));

        const sorted = this._filterAndSortSessions(list, null);
        this._sessionsByDoctorCache.set(cacheKey, { data: sorted, time: Date.now() });
        sorted.forEach(s => this._sessionDocCache.set(s.id, s));
        try {
          await idbCache.set('ascpt_doc_sessions_' + cacheKey, sorted);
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
    const sTrim = (startDate || '').trim();
    const eTrim = (endDate || '').trim();
    if (!sTrim && !eTrim) {
      return [];
    }

    const cacheKey = `range_${sTrim}_${eTrim}`;
    const cached = this._sessionsByDateCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
      return [...cached.data];
    }

    // Zero-Cost: If range falls within an already-cached month, extract in 0 reads!
    if (sTrim && eTrim && sTrim.length >= 7 && eTrim.length >= 7 && sTrim.slice(0, 7) === eTrim.slice(0, 7)) {
      const monthKey = sTrim.slice(0, 7);
      const monthCached = this._sessionsByDateCache.get(monthKey);
      if (!forceRefresh && monthCached && (now - monthCached.time < this.MONTH_CACHE_TTL)) {
        const list = (monthCached.data || []).filter(s => s.date >= sTrim && s.date <= eTrim);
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
    if (monthStr) {
      if (docUid) {
        try { idbCache.remove("ascpt_doc_sessions_doc_" + docUid + "_" + monthStr); } catch (_) {}
      }
      if (docName) {
        try { idbCache.remove("ascpt_doc_sessions_doc_" + docName + "_" + monthStr); } catch (_) {}
      }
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

      // Retroactive Invalidation Guard:
      // If localVersion is missing or differs from cloud version, trigger refresh
      if (localVersion === null || localVersion !== currentVersion) {
        try { idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}
        this.invalidateDoctorSessionsCache();
        if (this._sessionsByPatientCache) this._sessionsByPatientCache.clear();
        if (this._sessionsByDateCache) this._sessionsByDateCache.clear();
        this._sessionsCache = null;
        const curToday = getLocalDateStr();
        const curMonth = curToday.substring(0, 7);
        try {
          idbCache.remove('ascpt_sessions_date_' + curToday);
          idbCache.remove('ascpt_sessions_month_' + curMonth);
        } catch (_) {}
        this._dispatchSessionsChange({
          action: 'retroactive_refresh',
          version: currentVersion
        });
        return;
      }
      return;
    }

    if (this._lastSeenSessionsVersion === currentVersion) {
      return;
    }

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

    if (targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
      await this._applySessionDelta(action, targetId, sDate, sMonth, sDocUid, sDocName, isHomeVisit, currentVersion, null, true, sPatientId, sPatientName);
    } else {
      // Gap / batch / unknown: Invalidate in-memory caches to allow on-demand fresh queries
      if (this._sessionsByDateCache) this._sessionsByDateCache.clear();
      if (this._sessionsByDoctorCache) this._sessionsByDoctorCache.clear();
      if (this._sessionsByPatientCache) this._sessionsByPatientCache.clear();
      this._sessionsCache = null;
      this._dispatchSessionsChange({
        action: action || 'reload',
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
    try { idbCache.set('ascpt_sessions_cached_version', currentVersion); } catch (_) {}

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
          try { idbCache.set('ascpt_sessions_date_' + sDate, dEntry.data); } catch (_) {}
        }
      } else if (sDate) {
        try {
          const idbDay = await idbCache.get('ascpt_sessions_date_' + sDate);
          if (Array.isArray(idbDay)) {
            const filtered = idbDay.filter(s => s.id !== targetId);
            idbCache.set('ascpt_sessions_date_' + sDate, filtered);
          }
        } catch (_) {}
      }

      // 2. Evict from month cache & IDB
      if (sMonth && this._sessionsByDateCache.has(sMonth)) {
        const mEntry = this._sessionsByDateCache.get(sMonth);
        if (Array.isArray(mEntry.data)) {
          mEntry.data = mEntry.data.filter(s => s.id !== targetId);
          mEntry.time = now;
          try { idbCache.set('ascpt_sessions_month_' + sMonth, mEntry.data); } catch (_) {}
        }
      } else if (sMonth) {
        try {
          const idbMonth = await idbCache.get('ascpt_sessions_month_' + sMonth);
          if (Array.isArray(idbMonth)) {
            const filtered = idbMonth.filter(s => s.id !== targetId);
            idbCache.set('ascpt_sessions_month_' + sMonth, filtered);
          }
        } catch (_) {}
      }

      // 3. Fallback: Sweep all cached date/month entries
      for (const [key, entry] of this._sessionsByDateCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => s.id === targetId)) {
          entry.data = entry.data.filter(s => s.id !== targetId);
          entry.time = now;
          if (key.length === 10) {
            try { idbCache.set('ascpt_sessions_date_' + key, entry.data); } catch (_) {}
          } else if (key.length === 7) {
            try { idbCache.set('ascpt_sessions_month_' + key, entry.data); } catch (_) {}
          }
        }
      }

      // 4. Evict from Home Visits cache & IDB
      if (this._homeVisitsCache) {
        this._homeVisitsCache = this._homeVisitsCache.filter(s => s.id !== targetId);
        try { idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache); } catch (_) {}
      } else {
        try {
          const idbHV = await idbCache.get('ascpt_cached_home_visits');
          if (Array.isArray(idbHV) && idbHV.some(s => s.id === targetId)) {
            const filtered = idbHV.filter(s => s.id !== targetId);
            idbCache.set('ascpt_cached_home_visits', filtered);
          }
        } catch (_) {}
      }

      // 5. Evict from Doctor caches & IDB
      if (this._sessionsByDoctorCache) {
        for (const [key, entry] of this._sessionsByDoctorCache.entries()) {
          if (Array.isArray(entry.data) && entry.data.some(s => s.id === targetId)) {
            entry.data = entry.data.filter(s => s.id !== targetId);
            entry.time = now;
            try { idbCache.set('ascpt_doc_sessions_' + key, entry.data); } catch (_) {}
          }
        }
      }

      // 6. Evict from Patient caches & IDB
      if (delPid && this._sessionsByPatientCache.has(delPid)) {
        const pEntry = this._sessionsByPatientCache.get(delPid);
        if (Array.isArray(pEntry.data)) {
          pEntry.data = pEntry.data.filter(s => s.id !== targetId);
          pEntry.time = now;
          try { idbCache.set('ascpt_patient_sessions_' + delPid, { data: pEntry.data, time: now }); } catch (_) {}
        }
      } else if (delPid) {
        try {
          const idbPEntry = await idbCache.get('ascpt_patient_sessions_' + delPid);
          const idbList = Array.isArray(idbPEntry) ? idbPEntry : idbPEntry?.data;
          if (Array.isArray(idbList)) {
            const filtered = idbList.filter(s => s.id !== targetId);
            idbCache.set('ascpt_patient_sessions_' + delPid, { data: filtered, time: now });
          }
        } catch (_) {}
      }
      for (const [pKey, pEntry] of this._sessionsByPatientCache.entries()) {
        if (Array.isArray(pEntry.data) && pEntry.data.some(s => s.id === targetId)) {
          pEntry.data = pEntry.data.filter(s => s.id !== targetId);
          pEntry.time = now;
          try { idbCache.set('ascpt_patient_sessions_' + pKey, { data: pEntry.data, time: now }); } catch (_) {}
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
        try { idbCache.set('ascpt_sessions_date_' + expDate, dEntry.data); } catch (_) {}
      }
    } else if (expDate) {
      try {
        const idbDay = await idbCache.get('ascpt_sessions_date_' + expDate);
        if (Array.isArray(idbDay)) {
          const filtered = idbDay.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], expDate);
          idbCache.set('ascpt_sessions_date_' + expDate, sorted);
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
        try { idbCache.set('ascpt_sessions_month_' + expMonth, mEntry.data); } catch (_) {}
      }
    } else if (expMonth) {
      try {
        const idbMonth = await idbCache.get('ascpt_sessions_month_' + expMonth);
        if (Array.isArray(idbMonth)) {
          const filtered = idbMonth.filter(s => s.id !== targetId);
          const sorted = this._filterAndSortSessions([...filtered, docData], expMonth);
          idbCache.set('ascpt_sessions_month_' + expMonth, sorted);
        }
      } catch (_) {}
    }

    // 3. Patch Home Visits cache & IDB
    if (docIsHomeVisit) {
      if (this._homeVisitsCache) {
        const filtered = this._homeVisitsCache.filter(s => s.id !== targetId);
        this._homeVisitsCache = this._filterAndSortSessions([...filtered, docData], null);
        try { idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache); } catch (_) {}
      } else {
        try {
          const idbHV = await idbCache.get('ascpt_cached_home_visits');
          if (Array.isArray(idbHV)) {
            const filtered = idbHV.filter(s => s.id !== targetId);
            const sorted = this._filterAndSortSessions([...filtered, docData], null);
            idbCache.set('ascpt_cached_home_visits', sorted);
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
          try { idbCache.set('ascpt_doc_sessions_' + key, entry.data); } catch (_) {}
        }
      }
    }

    // 5. Patch Patient caches & IDB
    if (expPid) {
      if (this._sessionsByPatientCache.has(expPid)) {
        const pEntry = this._sessionsByPatientCache.get(expPid);
        if (Array.isArray(pEntry.data)) {
          const filtered = pEntry.data.filter(s => s.id !== targetId);
          pEntry.data = this._filterAndSortSessions([...filtered, docData], null);
          pEntry.time = now;
          try { idbCache.set('ascpt_patient_sessions_' + expPid, { data: pEntry.data, time: now }); } catch (_) {}
        }
      } else {
        try {
          const idbPEntry = await idbCache.get('ascpt_patient_sessions_' + expPid);
          const idbList = Array.isArray(idbPEntry) ? idbPEntry : idbPEntry?.data;
          if (Array.isArray(idbList)) {
            const filtered = idbList.filter(s => s.id !== targetId);
            const sorted = this._filterAndSortSessions([...filtered, docData], null);
            idbCache.set('ascpt_patient_sessions_' + expPid, { data: sorted, time: now });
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
        const isEvictionOrReload = change.action === 'deleted' || change.action === 'retroactive_refresh' || change.action === 'reload' || change.action === 'batch_saved' || change.action === 'batch_deleted';
        if (affectsTargetDate || isEvictionOrReload) {
          try {
            const updated = await this.getSessions(targetDate);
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
    let sessions = [...sessionsList];
    if (filterDate) {
      if (filterDate.length === 7) {
        sessions = sessions.filter(s => s.date && s.date.startsWith(filterDate));
      } else {
        sessions = sessions.filter(s => s.date === filterDate);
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

    if (rawDataToSave.doctor) {
      rawDataToSave.doctor = formatDoctorName(rawDataToSave.doctor);
    }

    if (!isEdit) {
      rawDataToSave.recordedAt = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
      rawDataToSave.recordedBy = currentUser?.name || 'استقبال المركز';
      rawDataToSave.createdAt = new Date().toISOString();
    }

    // Canonicalize the stored program identity so historical records never depend on a display name.
    const rawProgramRef = [
      rawDataToSave.programId,
      rawDataToSave.programType,
      rawDataToSave.sessionPricingType
    ].find(v => typeof v === 'string' && v.trim() !== '');
    const resolvedProgram = rawProgramRef ? this.getClinicalProgramById(rawProgramRef) : null;
    if (resolvedProgram?.id) {
      rawDataToSave.programId = resolvedProgram.id;
    }

    const dataToSave = cleanFirestoreData(rawDataToSave);

    try {
      await setDoc(doc(firestoreDb, 'sessions', sessionId), dataToSave, { merge: true });

      const sDate = dataToSave.date || '';
      const sMonth = sDate && sDate.length >= 7 ? sDate.substring(0, 7) : '';
      const sDocUid = dataToSave.doctorUid || '';
      const sDocName = dataToSave.doctor || '';
      this.invalidateDoctorSessionsCache(sDocUid, sDocName, sMonth);

      // Update local and scoped caches in place (0 reads)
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
            idbCache.set('ascpt_sessions_date_' + sDate, this._filterAndSortSessions([...filtered, dataToSave], sDate));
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
      } else if (sMonth) {
        try {
          const idbMonth = await idbCache.get('ascpt_sessions_month_' + sMonth);
          if (Array.isArray(idbMonth)) {
            const filtered = idbMonth.filter(s => s.id !== sessionId);
            idbCache.set('ascpt_sessions_month_' + sMonth, this._filterAndSortSessions([...filtered, dataToSave], sMonth));
          }
        } catch (_) {}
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



      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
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
        }, { merge: true });
        if (typeof this._lastSeenSessionsVersion === 'number') {
          this._lastSeenSessionsVersion++;
          try { idbCache.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion:', verErr);
      }

      return dataToSave;
    } catch (err) {
      console.error('Firestore saveSession error:', err);
      const codeStr = err?.code ? `[${err.code}] ` : '';
      const msgStr = err?.message || String(err);
      throw new Error(`فشل حفظ حركة الجلسة في قاعدة البيانات: ${codeStr}${msgStr}`.trim());
    }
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
      await batch.commit();
      this._sessionsLastFetch = Date.now();
      this.invalidateDoctorSessionsCache();
      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        const batchHomeVisits = preparedSessions.filter(s => Boolean(s.isHomeVisit || s.visitType === 'home'));
        const batchDoctorUids = [...new Set(batchHomeVisits.map(s => s.doctorUid).filter(Boolean))];
        const batchDoctorNames = [...new Set(batchHomeVisits.map(s => s.doctor).filter(Boolean))];
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          sessionsVersion: increment(1),
          lastChangedSessionAction: 'batch_saved',
          lastChangedSessionIsHomeVisit: batchHomeVisits.length > 0,
          lastChangedSessionHomeVisitOnly: batchHomeVisits.length === preparedSessions.length && preparedSessions.length > 0,
          lastChangedSessionDoctorUids: batchDoctorUids,
          lastChangedSessionDoctorNames: batchDoctorNames,
          lastChangedSessionTimestamp: Date.now()
        }, { merge: true });
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion for batch:', verErr);
      }
      if (this._homeVisitsCache) {
        try {
          idbCache.set('ascpt_cached_home_visits', this._homeVisitsCache);
          idbCache.set('ascpt_home_visits_last_sync', new Date().toISOString());
        } catch (_) {}
      }

      // Patch date and month caches in-place (0 reads)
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

      return preparedSessions;
    } catch (err) {
      console.error('Firestore saveBatchSessions error:', err);
      throw new Error('فشل حفظ حزمة الجلسات في قاعدة البيانات.');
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
          cachedDoc = await this.getSessionById(sessionId);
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

      await deleteDoc(doc(firestoreDb, 'sessions', sessionId));
      this.invalidateDoctorSessionsCache(sDocUid, sDocName, sMonth);

      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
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
        }, { merge: true });
        if (typeof this._lastSeenSessionsVersion === 'number') {
          this._lastSeenSessionsVersion++;
          try { idbCache.set('ascpt_sessions_cached_version', this._lastSeenSessionsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment sessionsVersion on delete:', verErr);
      }
      this._sessionDocCache.delete(sessionId);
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
      }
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
      for (const [pId, entry] of this._sessionsByPatientCache.entries()) {
        if (Array.isArray(entry.data) && entry.data.some(s => s.id === sessionId)) {
          entry.data = entry.data.filter(s => s.id !== sessionId);
          entry.time = Date.now();
          try {
            idbCache.remove('ascpt_patient_sessions_' + pId);
          } catch (_) {}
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
      return true;
    } catch (err) {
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
      await batch.commit();

      this.invalidateDoctorSessionsCache();
      try {
        this._suppressNextOwnSessionsVersionEvent = true;
        await setDoc(doc(firestoreDb, "meta", "syncVersion"), {
          sessionsVersion: increment(1),
          lastChangedSessionAction: "batch_deleted",
          lastChangedSessionTimestamp: Date.now()
        }, { merge: true });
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
      return true;
    } catch (err) {
      console.error('Firestore deleteBatchSessions error:', err);
      throw new Error('فشل حذف الجلسات من قاعدة البيانات.');
    }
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
      await batch.commit();

      // Update in-memory caches
      if (this._homeVisitsCache) {
        const idSet = new Set(sessionIds);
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
        const idSet = new Set(sessionIds);
        this._sessionsCache.forEach(s => {
          if (idSet.has(s.id)) {
            s.isPreSettled = true;
            s.settledAt = nowIso;
            s.settledBy = settledBy;
          }
        });
      }
      const idSet = new Set(sessionIds);
      for (const entry of this._sessionsByDateCache.values()) {
        if (Array.isArray(entry.data)) {
          entry.data.forEach(s => {
            if (idSet.has(s.id)) {
              s.isSettled = true;
              s.settledAt = nowIso;
              s.settledBy = settledBy;
            }
          });
        }
      }
      this._sessionsByPatientCache.clear();
      return true;
    } catch (err) {
      console.error('Firestore settleBatchSessions error:', err);
      throw new Error('فشل تسجيل تسوية الجلسات في قاعدة البيانات.');
    }
  }



  // ================= 3. Expenses Management (Zero-Cost Scoped, IndexedDB-First & Real-Time Delta Sync) =================
  async getExpenses(filterDate = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Single Day Scoped Query (YYYY-MM-DD)
    if (filterDate && filterDate.length === 10) {
      const cached = this._expensesByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      // Zero-Cost: If parent month is already cached in memory, extract day expenses in 0 reads!
      const monthKey = filterDate.substring(0, 7);
      if (!forceRefresh && this._expensesByDateCache && this._expensesByDateCache.has(monthKey)) {
        const monthCached = this._expensesByDateCache.get(monthKey);
        if (monthCached && (now - monthCached.time < this.CACHE_TTL)) {
          const list = (monthCached.data || []).filter(e => e.date === filterDate);
          const sorted = this._filterExpenses(list, filterDate);
          this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
          return [...sorted];
        }
      }

      // Zero-Cost: Check IndexedDB persistent local cache for direct day (0 Firestore reads!)
      let idbDayExpenses = null;
      try {
        idbDayExpenses = await idbCache.get('ascpt_cached_expenses_' + filterDate);
      } catch (_) {}
      if (!forceRefresh && Array.isArray(idbDayExpenses)) {
        this._expensesByDateCache.set(filterDate, { data: idbDayExpenses, time: now });
        return [...idbDayExpenses];
      }

      // Zero-Cost: Check IndexedDB persistent local cache for parent month (0 Firestore reads!)
      let idbMonthExpenses = null;
      try {
        idbMonthExpenses = await idbCache.get('ascpt_cached_expenses_' + monthKey);
      } catch (_) {}
      if (!forceRefresh && Array.isArray(idbMonthExpenses)) {
        this._expensesByDateCache.set(monthKey, { data: idbMonthExpenses, time: now });
        const list = idbMonthExpenses.filter(e => e.date === filterDate);
        const sorted = this._filterExpenses(list, filterDate);
        this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
        try { await idbCache.set('ascpt_cached_expenses_' + filterDate, sorted); } catch (_) {}
        return [...sorted];
      }

      try {
        const q = query(
          collection(firestoreDb, 'expenses'),
          where('date', '==', filterDate)
        );
        const snap = await getDocs(q);
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        const sorted = this._filterExpenses(list, filterDate);
        this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
        try {
          await idbCache.set('ascpt_cached_expenses_' + filterDate, sorted);
        } catch (_) {}
        return [...sorted];
      } catch (err) {
        if (cached) return [...cached.data];
        console.warn('Firestore getExpenses by date notice:', err.message);
        return [];
      }
    }

    // 2. Single Month Scoped Query (YYYY-MM)
    if (filterDate && filterDate.length === 7) {
      const cached = this._expensesByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      // Check IndexedDB persistent local cache (Zero Firestore reads!)
      let idbExpenses = null;
      try {
        idbExpenses = await idbCache.get('ascpt_cached_expenses_' + filterDate);
      } catch (_) {}

      if (!forceRefresh && Array.isArray(idbExpenses)) {
        this._expensesByDateCache.set(filterDate, { data: idbExpenses, time: now });
        return [...idbExpenses];
      }

      try {
        const q = query(
          collection(firestoreDb, 'expenses'),
          where('date', '>=', filterDate + '-01'),
          where('date', '<=', filterDate + '-31')
        );
        const snap = await getDocs(q);
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        const sorted = this._filterExpenses(list, filterDate);
        this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
        try {
          await idbCache.set('ascpt_cached_expenses_' + filterDate, sorted);
        } catch (_) {}
        return [...sorted];
      } catch (err) {
        if (cached) return [...cached.data];
        console.warn('Firestore getExpenses by month notice:', err.message);
        return [];
      }
    }

    // 3. Unbounded Query (Only for full backup)
    if (!forceRefresh && this._expensesCache && (now - this._expensesLastFetch < this.CACHE_TTL)) {
      return this._filterExpenses(this._expensesCache, filterDate);
    }
    try {
      const q = query(collection(firestoreDb, 'expenses'), orderBy('date', 'desc'));
      const snap = await getDocs(q);
      const expenses = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      this._expensesCache = expenses;
      this._expensesLastFetch = now;
      return this._filterExpenses(expenses, filterDate);
    } catch (err) {
      if (this._expensesCache) {
        return this._filterExpenses(this._expensesCache, filterDate);
      }
      console.warn('Firestore getExpenses notice:', err.message);
      return [];
    }
  }

  _filterExpenses(expensesList, filterDate) {
    let expenses = [...expensesList];
    if (filterDate) {
      if (filterDate.length === 7) {
        return expenses.filter(e => e.date && e.date.startsWith(filterDate));
      }
      return expenses.filter(e => e.date === filterDate);
    }
    return expenses;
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
      await setDoc(doc(firestoreDb, 'expenses', expenseId), dataToSave, { merge: true });
      const expDate = dataToSave.date;
      const monthStr = expDate ? expDate.substring(0, 7) : null;
      const now = Date.now();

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
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true });
        if (typeof this._lastSeenExpensesVersion === 'number') {
          this._lastSeenExpensesVersion++;
          try { idbCache.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment expensesVersion:', verErr);
      }

      // In-place patch for day cache (0 reads)
      if (expDate && this._expensesByDateCache.has(expDate)) {
        const dayEntry = this._expensesByDateCache.get(expDate);
        const dayList = [...(dayEntry.data || [])];
        const idx = dayList.findIndex(e => e.id === expenseId);
        if (idx !== -1) {
          dayList[idx] = { ...dayList[idx], ...dataToSave };
        } else {
          dayList.unshift(dataToSave);
        }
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

      // In-place patch for month cache & IndexedDB (0 reads)
      if (monthStr) {
        let monthList = null;
        if (this._expensesByDateCache.has(monthStr)) {
          const monthEntry = this._expensesByDateCache.get(monthStr);
          monthList = [...(monthEntry.data || [])];
        } else {
          try {
            monthList = await idbCache.get('ascpt_cached_expenses_' + monthStr);
          } catch (_) {}
          if (!Array.isArray(monthList)) monthList = null;
        }

        if (monthList) {
          const idx = monthList.findIndex(e => e.id === expenseId);
          if (idx !== -1) {
            monthList[idx] = { ...monthList[idx], ...dataToSave };
          } else {
            monthList.unshift(dataToSave);
          }
          this._expensesByDateCache.set(monthStr, { data: monthList, time: now });
          try {
            idbCache.set('ascpt_cached_expenses_' + monthStr, monthList);
          } catch (_) {}
        }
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
      return dataToSave;
    } catch (err) {
      console.error('Firestore saveExpense error:', err);
      throw new Error('فشل حفظ المصروف في قاعدة البيانات.');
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

      await deleteDoc(doc(firestoreDb, 'expenses', expenseId));

      const now = Date.now();
      const expDate = targetExpense?.date;
      const monthStr = expDate ? expDate.substring(0, 7) : null;

      // Bump meta/syncVersion for real-time synchronization across all devices & roles
      try {
        this._suppressNextOwnExpensesVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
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
        }, { merge: true });
        if (typeof this._lastSeenExpensesVersion === 'number') {
          this._lastSeenExpensesVersion++;
          try { idbCache.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment expensesVersion:', verErr);
      }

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
      return true;
    } catch (err) {
      console.error('Firestore deleteExpense error:', err);
      throw new Error('فشل حذف المصروف.');
    }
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
      try { localVersion = await idbCache.get('ascpt_insurance_claims_cached_version'); } catch (_) {}
      this._lastSeenInsuranceClaimsVersion = currentVersion;
      if (localVersion !== currentVersion) {
        await this._clearInsuranceClaimsPageCache();
      }
      try { await idbCache.set('ascpt_insurance_claims_cached_version', currentVersion); } catch (_) {}
      return;
    }

    if (typeof this._lastSeenInsuranceClaimsVersion === 'number' &&
        currentVersion <= this._lastSeenInsuranceClaimsVersion) {
      return;
    }

    this._lastSeenInsuranceClaimsVersion = currentVersion;
    await this._clearInsuranceClaimsPageCache();
    try { await idbCache.set('ascpt_insurance_claims_cached_version', currentVersion); } catch (_) {}
    const action = data.lastChangedInsuranceClaimAction || 'updated';
    const targetId = data.lastChangedInsuranceClaimId || null;
    if (!targetId) return;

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

    if (typeof this._lastSeenInsuranceSettlementsVersion === 'number' &&
        currentVersion <= this._lastSeenInsuranceSettlementsVersion) {
      return;
    }

    this._lastSeenInsuranceSettlementsVersion = currentVersion;
    const action = data.lastChangedInsuranceSettlementAction || 'updated';
    const targetId = data.lastChangedInsuranceSettlementId || null;
    const changedDate = data.lastChangedInsuranceSettlementDate || null;
    const previousDate = data.lastChangedInsuranceSettlementPreviousDate || null;
    const changedMonth = data.lastChangedInsuranceSettlementMonth ||
      (changedDate && changedDate.length >= 7 ? changedDate.substring(0, 7) : null);
    const previousMonth = previousDate && previousDate.length >= 7 ? previousDate.substring(0, 7) : null;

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

    if (!targetId) return;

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
        const recentList = data.recentChangedExpenses.slice(-15);
        for (const item of recentList) {
          if (item && item.id) {
            await this._applyExpenseDelta(item.action, item.id, item.date, item.month, currentVersion, null, false);
          }
        }
        this._dispatchExpensesChange({ action: 'batch', version: currentVersion });
        return;
      }

      try { idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}
      return;
    }

    // Subsequent Live Version Events:
    if (typeof this._lastSeenExpensesVersion === 'number' && currentVersion <= this._lastSeenExpensesVersion) {
      return;
    }

    const action = data ? data.lastChangedExpenseAction : null;
    const targetId = data ? data.lastChangedExpenseId : null;
    const targetDate = data ? data.lastChangedExpenseDate : null;
    const targetMonth = data ? data.lastChangedExpenseMonth : null;

    if (targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
      await this._applyExpenseDelta(action, targetId, targetDate, targetMonth, currentVersion);
    } else {
      // Gap / unknown: Invalidate in-memory caches to allow on-demand fresh queries
      this._expensesByDateCache.clear();
      this._expensesCache = null;
      this._lastSeenExpensesVersion = currentVersion;
      try { idbCache.set('ascpt_expenses_cached_version', currentVersion); } catch (_) {}
      this._dispatchExpensesChange({ action: 'reload', version: currentVersion });
    }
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
          if (idx !== -1) monthList[idx] = { ...monthList[idx], ...docData };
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

  invalidateUsersCache() {
    this._usersCache = null;
    this._usersLastFetch = 0;
    try {
      if (typeof idbCache !== 'undefined') {
        idbCache.remove('ascpt_cached_users').catch(() => {});
        idbCache.remove('ascpt_users_last_sync').catch(() => {});
      }
    } catch (_) {}
  }

  // ================= 4. Users & Doctors Directory (Zero-Cost Local Caching) =================
  async getUsers(forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    if (!forceRefresh && this._usersCache && (now - this._usersLastFetch < this.USERS_CACHE_TTL)) {
      return [...this._usersCache];
    }

    if (!forceRefresh) {
      try {
        const idbUsers = await idbCache.get('ascpt_cached_users');
        const cachedVersion = await idbCache.get('ascpt_users_cached_version');
        const lastSync = await idbCache.get('ascpt_users_last_sync');
        const syncTime = parseInt(lastSync, 10);
        const versionMatches = (
          typeof this._lastSeenUsersVersion === 'number' &&
          typeof cachedVersion === 'number' &&
          cachedVersion === this._lastSeenUsersVersion
        );
        const withinTtl = Number.isFinite(syncTime) && now - syncTime < this.USERS_CACHE_TTL;
        if (Array.isArray(idbUsers) && idbUsers.length > 0 && (versionMatches || withinTtl)) {
          this._usersCache = idbUsers;
          this._usersLastFetch = now;
          return [...idbUsers];
        }
      } catch (_) {}
    }

    return this._runInflight('getUsers_' + Boolean(forceRefresh), async () => {
      try {
        const snap = await getDocs(collection(firestoreDb, 'users'));
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        this._usersCache = list;
        this._usersLastFetch = Date.now();
        try {
          await idbCache.set('ascpt_cached_users', list);
          await idbCache.set('ascpt_users_last_sync', String(Date.now()));
          if (typeof this._lastSeenUsersVersion === 'number') {
            await idbCache.set('ascpt_users_cached_version', this._lastSeenUsersVersion);
          }
        } catch (_) {}
        return [...list];
      } catch (err) {
        if (this._usersCache) return [...this._usersCache];
        console.error('Firestore getUsers error:', err);
        return [];
      }
    });
  }

  async getDoctorsList(forceRefresh = false) {
    this.ensureConnected();
    try {
      const users = await this.getUsers(forceRefresh);
      const doctorMap = new Map();

      users
        .filter(u => (u.role === 'doctor' || u.role === 'admin') && u.active !== false && u.name)
        .forEach(u => {
          const norm = u.name.trim().replace(/\s+/g, ' ');
          const uid = u.uid || u.id;
          if (norm && uid && !doctorMap.has(uid)) {
            doctorMap.set(uid, {
              uid,
              name: formatDoctorName(norm),
              role: u.role,
              shift: u.shift || (u.role === 'doctor' ? 'sat_mon_wed' : 'all'),
              seniorityLevel: u.seniorityLevel || 'junior',
              createdAt: u.createdAt || null,
              createdAtRaw: u.createdAtRaw || null,
              regularSessionRate: typeof u.regularSessionRate === 'number' ? u.regularSessionRate : 0,
              scoliosisRate: typeof u.scoliosisRate === 'number' ? u.scoliosisRate : 0,
              hemiplegiaRate: typeof u.hemiplegiaRate === 'number' ? u.hemiplegiaRate : 0,
              quadriplegiaRate: typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0),
              pediatricRate: typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0),
              specialSessionRate: typeof u.specialSessionRate === 'number' ? u.specialSessionRate : 0,
              customProgramRates: (u.customProgramRates && typeof u.customProgramRates === 'object') ? u.customProgramRates : {},
              rates: {
                regularRate: typeof u.regularSessionRate === 'number' ? u.regularSessionRate : 0,
                scoliosisRate: typeof u.scoliosisRate === 'number' ? u.scoliosisRate : 0,
                hemiplegiaRate: typeof u.hemiplegiaRate === 'number' ? u.hemiplegiaRate : 0,
                quadriplegiaRate: typeof u.quadriplegiaRate === 'number' ? u.quadriplegiaRate : (typeof u.pediatricRate === 'number' ? u.pediatricRate : 0),
                specialProgramRate: typeof u.specialSessionRate === 'number' ? u.specialSessionRate : 0,
                examinationRate: typeof u.examinationRate === 'number' ? u.examinationRate : 0
              }
            });
          }
        });

      if (doctorMap.size === 0 && CLINIC_CONFIG.director?.name) {
        const dirNorm = CLINIC_CONFIG.director.name.trim().replace(/\s+/g, ' ');
        doctorMap.set('director', { uid: 'director', name: formatDoctorName(dirNorm), role: 'admin', shift: 'all' });
      }

      return sortDoctorsByRank(Array.from(doctorMap.values()));
    } catch (err) {
      console.error('Firestore getDoctorsList error:', err);
      return CLINIC_CONFIG.director?.name ? [{ uid: 'director', name: formatDoctorName(CLINIC_CONFIG.director.name), role: 'admin', shift: 'all' }] : [];
    }
  }

  async getDoctors(forceRefresh = false) {
    const list = await this.getDoctorsList(forceRefresh);
    return list.map(d => d.name);
  }

  // ================= 5. Audit Trail =================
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
      await setDoc(doc(firestoreDb, 'audit_logs', logId), logData);
      if (this._auditCache) {
        this._auditCache.unshift(logData);
        if (this._auditCache.length > 100) this._auditCache.pop();
        this._auditLastFetch = Date.now();
      }
    } catch (err) {
      console.warn('Audit logging notice:', err.message);
    }
  }

  // ================= 6. Clinical Options =================
  getClinicalOptions(category) {
    const defaults = {
      modality: [
        'TENS (كهرباء تسكينية)',
        'Ultrasound (موجات صوتية)',
        'كمادات ساخنة (Hot Pack)',
        'كمادات باردة / ثلج (Cryotherapy)',
        'الشد الفقري (Traction)',
        'ليزر علاجي (Laser Therapy)',
        'موجات تصادمية (Shockwave)',
        'أشعة تحت الحمراء (Infrared)',
        'كؤوس هواء (Cupping)'
      ],
      procedure: [
        'تحريك المفاصل (Joint Mobilization)',
        'تحرير اللفافة العضلية (Myofascial Release)',
        'تدليك علاجي عميق (Deep Tissue Massage)',
        'إطالات عضلية (Muscle Stretching)',
        'الإبر الجافة (Dry Needling)',
        'الأشرطة اللاصقة الحركية (Kinesio Taping)'
      ],
      exercise: [
        'تمارين التقوية العضلية (Strengthening)',
        'تمارين المدى الحركي (Range of Motion)',
        'تمارين التوازن والاتزان الحركي (Balance & Proprioception)',
        'تمارين عضلات الجذع (Core Stability)',
        'تمارين تصحيح القوام (Postural Correction)',
        'برنامج التمارين المنزلية (Home Exercise Program)'
      ],
      body_parts: [
        'الرقبة',
        'أسفل الظهر',
        'الكتف',
        'الركبة',
        'الكاحل والقدم',
        'الكوع والرسغ',
        'مفصل الفخذ / الحوض',
        'عضو آخر'
      ],
      expense_categories: [
        'مستلزمات وأدوات طبية',
        'صيانة أجهزة وزيوت',
        'فواتير وكهرباء ومياه',
        'أدوات ومواد نظافة',
        'ضيافة وبوفيه',
        'أجور ومرتبات',
        'إيجار المركز',
        'مطبوعات وأدوات مكتبية',
        'مصروفات نثرية / أخرى'
      ]
    };

    const aliasMap = {
      modality: ['modalities'],
      modalities: ['modality'],
      procedure: ['procedures'],
      procedures: ['procedure'],
      exercise: ['exercises'],
      exercises: ['exercise'],
      body_parts: ['bodyParts'],
      bodyParts: ['body_parts'],
      expense_categories: ['expenseCategories'],
      expenseCategories: ['expense_categories']
    };

    if (this.clinicalOptionsCache) {
      if (Array.isArray(this.clinicalOptionsCache[category]) && this.clinicalOptionsCache[category].length > 0) {
        return this.clinicalOptionsCache[category];
      }
      for (const alias of (aliasMap[category] || [])) {
        if (Array.isArray(this.clinicalOptionsCache[alias]) && this.clinicalOptionsCache[alias].length > 0) {
          return this.clinicalOptionsCache[alias];
        }
      }
      if (Array.isArray(this.clinicalOptionsCache[category])) {
        return this.clinicalOptionsCache[category];
      }
    }

    try {
      const stored = localStorage.getItem('ascpt_cached_clinical_options');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') {
          this.clinicalOptionsCache = { ...(this.clinicalOptionsCache || {}), ...parsed };
          if (Array.isArray(this.clinicalOptionsCache[category]) && this.clinicalOptionsCache[category].length > 0) {
            return this.clinicalOptionsCache[category];
          }
          for (const alias of (aliasMap[category] || [])) {
            if (Array.isArray(this.clinicalOptionsCache[alias]) && this.clinicalOptionsCache[alias].length > 0) {
              return this.clinicalOptionsCache[alias];
            }
          }
          if (Array.isArray(this.clinicalOptionsCache[category])) {
            return this.clinicalOptionsCache[category];
          }
        }
      }
    } catch (_) {}

    return defaults[category] || [];
  }

  async syncAndSeedCloudOptions(forceRefresh = false) {
    if (!this.isCloud) return;
    if (this._optionsLoaded && !forceRefresh) return;

    this.ensureConnected();

    // Fast-path: immediate memory hydration from local storage if valid and not forcing refresh
    if (!forceRefresh) {
      try {
        const storedClinical = localStorage.getItem('ascpt_cached_clinical_options');
        const storedIns = localStorage.getItem('ascpt_cached_insurance_companies');
        const storedPrograms = localStorage.getItem('ascpt_cached_clinical_programs');
        if (storedClinical && !this.clinicalOptionsCache) {
          this.clinicalOptionsCache = JSON.parse(storedClinical);
        }
        if (storedIns && !this.insuranceCompaniesCache) {
          this.insuranceCompaniesCache = JSON.parse(storedIns);
        }
        if (storedPrograms && !this.clinicalProgramsCache) {
          this.clinicalProgramsCache = JSON.parse(storedPrograms);
        }
        if (storedClinical && storedIns && storedPrograms) {
          this._optionsLoaded = true;
          return;
        }
      } catch (_) {}
    }

    return this._runInflight('syncAndSeedCloudOptions_' + Boolean(forceRefresh), async () => {

    const defaults = {
      modality: [
        'TENS (كهرباء تسكينية)',
        'Ultrasound (موجات صوتية)',
        'كمادات ساخنة (Hot Pack)',
        'كمادات باردة / ثلج (Cryotherapy)',
        'الشد الفقري (Traction)',
        'ليزر علاجي (Laser Therapy)',
        'موجات تصادمية (Shockwave)',
        'أشعة تحت الحمراء (Infrared)',
        'كؤوس هواء (Cupping)'
      ],
      procedure: [
        'تحريك المفاصل (Joint Mobilization)',
        'تحرير اللفافة العضلية (Myofascial Release)',
        'تدليك علاجي عميق (Deep Tissue Massage)',
        'إطالات عضلية (Muscle Stretching)',
        'الإبر الجافة (Dry Needling)',
        'الأشرطة اللاصقة الحركية (Kinesio Taping)'
      ],
      exercise: [
        'تمارين التقوية العضلية (Strengthening)',
        'تمارين المدى الحركي (Range of Motion)',
        'تمارين التوازن والاتزان الحركي (Balance & Proprioception)',
        'تمارين عضلات الجذع (Core Stability)',
        'تمارين تصحيح القوام (Postural Correction)',
        'برنامج التمارين المنزلية (Home Exercise Program)'
      ],
      body_parts: [
        'الرقبة',
        'أسفل الظهر',
        'الكتف',
        'الركبة',
        'الكاحل والقدم',
        'الكوع والرسغ',
        'مفصل الفخذ / الحوض',
        'عضو آخر'
      ],
      expense_categories: [
        'مستلزمات وأدوات طبية',
        'صيانة أجهزة وزيوت',
        'فواتير وكهرباء ومياه',
        'أدوات ومواد نظافة',
        'ضيافة وبوفيه',
        'أجور ومرتبات',
        'إيجار المركز',
        'مطبوعات وأدوات مكتبية',
        'مصروفات نثرية / أخرى'
      ]
    };

    const insuranceDefaults = CLINIC_CONFIG.defaultInsuranceCompanies || {
      direct: ['أكسا (AXA)', 'أليانز (Allianz)', 'ميتلايف (MetLife)', 'بوبا (Bupa)', 'عناية الرعاية الصحية (Enaya)'],
      indirect: ['نكست كير (NextCare)', 'مصر للتأمين', 'ايجي كير', 'المهندس للتأمين']
    };

    this.clinicalOptionsCache = this.clinicalOptionsCache || {};
    this.insuranceCompaniesCache = this.insuranceCompaniesCache || {};

    let anyClinicalFetched = false;
    let anyInsFetched = false;
    let anyProgramsFetched = false;

    const extractList = (data, docId) => {
      if (!data || typeof data !== 'object') return null;
      const candidates = [
        data.items,
        data.companies,
        data.list,
        data.options,
        data.values,
        data[docId],
        data.modalities,
        data.procedures,
        data.exercises
      ];
      for (const cand of candidates) {
        if (Array.isArray(cand)) {
          return cand
            .map(item => (typeof item === 'object' && item !== null && item.name ? item.name : String(item).trim()))
            .filter(Boolean);
        }
      }
      return null;
    };

    const isIdenticalToDefault = (list, defArray) => {
      if (!Array.isArray(list) || !Array.isArray(defArray)) return false;
      if (list.length !== defArray.length) return false;
      return list.every((item, i) => item === defArray[i]);
    };

    // 1. Seed & Sync Clinical Options: Query whole collection 'clinical_options'
    try {
      const snap = await getDocs(collection(firestoreDb, 'clinical_options'));
      snap.forEach(d => {
        const docId = d.id;
        if (docId === 'programs' || docId === 'clinical_programs') {
          const pData = d.data();
          let items = Array.isArray(pData?.items) ? pData.items : (Array.isArray(pData?.programs) ? pData.programs : null);
          if (items && items.length > 0) {
            items = items.filter(p => p.id !== 'quadriplegia' && p.code !== 'quadriplegia');
            anyProgramsFetched = true;
            this.clinicalProgramsCache = items;
            try {
              localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(items));
            } catch (_) {}
          }
          return;
        }
        const list = extractList(d.data(), docId);
        if (list) {
          anyClinicalFetched = true;
          let canonical = docId;
          if (docId === 'modalities' || docId === 'modality') canonical = 'modality';
          else if (docId === 'procedures' || docId === 'procedure') canonical = 'procedure';
          else if (docId === 'exercises' || docId === 'exercise') canonical = 'exercise';
          else if (docId === 'bodyParts' || docId === 'body_parts') canonical = 'body_parts';
          else if (docId === 'expenseCategories' || docId === 'expense_categories') canonical = 'expense_categories';

          const existing = this.clinicalOptionsCache[canonical];
          const def = defaults[canonical];
          if (!existing || (isIdenticalToDefault(existing, def) && !isIdenticalToDefault(list, def)) || list.length > 0) {
            this.clinicalOptionsCache[canonical] = list;
            if (canonical === 'modality') this.clinicalOptionsCache['modalities'] = list;
            if (canonical === 'procedure') this.clinicalOptionsCache['procedures'] = list;
            if (canonical === 'exercise') this.clinicalOptionsCache['exercises'] = list;
          }
        }
      });
    } catch (err) {
      console.warn('[ASCPT Cloud Options] Collection fetch notice for clinical_options:', err.message);
    }

    // Fallback: If collection getDocs was empty or failed, attempt targeted getDoc
    if (!anyClinicalFetched) {
      const cats = ['modality', 'modalities', 'procedure', 'procedures', 'exercise', 'exercises', 'body_parts', 'expense_categories'];
      await Promise.all(cats.map(async (cat) => {
        try {
          const snap = await getDoc(doc(firestoreDb, 'clinical_options', cat));
          if (snap.exists()) {
            const list = extractList(snap.data(), cat);
            if (list) {
              const canonical = (cat === 'modalities') ? 'modality' : (cat === 'procedures') ? 'procedure' : (cat === 'exercises') ? 'exercise' : cat;
              this.clinicalOptionsCache[canonical] = list;
              if (canonical === 'modality') this.clinicalOptionsCache['modalities'] = list;
              if (canonical === 'procedure') this.clinicalOptionsCache['procedures'] = list;
              if (canonical === 'exercise') this.clinicalOptionsCache['exercises'] = list;
              anyClinicalFetched = true;
            }
          }
        } catch (_) {}
      }));
    }

    if (!anyProgramsFetched) {
      try {
        const snap = await getDoc(doc(firestoreDb, 'clinical_options', 'programs'));
        if (snap.exists()) {
          const pData = snap.data();
          const items = Array.isArray(pData?.items) ? pData.items : (Array.isArray(pData?.programs) ? pData.programs : null);
          if (items && items.length > 0) {
            anyProgramsFetched = true;
            this.clinicalProgramsCache = items;
          }
        }
      } catch (_) {}
    }

    // 2. Seed & Sync Insurance Companies: Query whole collection 'insurance_companies'
    try {
      const snap = await getDocs(collection(firestoreDb, 'insurance_companies'));
      snap.forEach(d => {
        const docId = d.id;
        const list = extractList(d.data(), docId);
        if (list) {
          anyInsFetched = true;
          let canonical = docId;
          if (docId === 'direct' || docId === 'direct_companies' || docId === 'directCompanies' || docId === 'مباشر') {
            canonical = 'direct';
          } else if (docId === 'indirect' || docId === 'indirect_companies' || docId === 'indirectCompanies' || docId === 'غير مباشر') {
            canonical = 'indirect';
          }

          const existing = this.insuranceCompaniesCache[canonical];
          const def = insuranceDefaults[canonical];
          if (!existing || (isIdenticalToDefault(existing, def) && !isIdenticalToDefault(list, def)) || list.length > 0) {
            this.insuranceCompaniesCache[canonical] = list;
            this.insuranceCompaniesCache[docId] = list;
          }
        }
      });
    } catch (err) {
      console.warn('[ASCPT Cloud Options] Collection fetch notice for insurance_companies:', err.message);
    }

    // Fallback: If collection getDocs was empty or failed, attempt targeted getDoc
    if (!anyInsFetched) {
      const cTypes = ['direct', 'direct_companies', 'indirect', 'indirect_companies'];
      await Promise.all(cTypes.map(async (cType) => {
        try {
          const snap = await getDoc(doc(firestoreDb, 'insurance_companies', cType));
          if (snap.exists()) {
            const list = extractList(snap.data(), cType);
            if (list) {
              const canonical = cType.startsWith('direct') ? 'direct' : 'indirect';
              this.insuranceCompaniesCache[canonical] = list;
              anyInsFetched = true;
            }
          }
        } catch (_) {}
      }));
    }

    // Only commit to localStorage and mark loaded if we successfully communicated with Firestore
    if (anyClinicalFetched || anyInsFetched || anyProgramsFetched) {
      try {
        if (anyClinicalFetched) {
          localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache));
        }
        if (anyInsFetched) {
          localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache));
        }
        if (anyProgramsFetched) {
          localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(this.clinicalProgramsCache));
        }
      } catch (_) {}
      this._optionsLoaded = true;
    }
    });
  }

  async reloadCloudOptions() {
    try {
      localStorage.removeItem('ascpt_cached_clinical_options');
      localStorage.removeItem('ascpt_cached_insurance_companies');
      localStorage.removeItem('ascpt_cached_clinical_programs');
    } catch (_) {}
    this.clinicalOptionsCache = null;
    this.insuranceCompaniesCache = null;
    this.clinicalProgramsCache = null;
    this._optionsLoaded = false;
    return this.syncAndSeedCloudOptions(true);
  }

  async syncClinicalOptionsFromFirestore() {
    await this.syncAndSeedCloudOptions(true);
  }

  async addClinicalOption(category, name) {
    this.ensureConnected();
    const cleanName = name.trim();
    const currentList = this.getClinicalOptions(category);
    if (!currentList.includes(cleanName)) {
      const updatedList = [...currentList, cleanName];
      this.clinicalOptionsCache = this.clinicalOptionsCache || {};
      this.clinicalOptionsCache[category] = updatedList;

      const aliasMap = {
        modality: 'modalities',
        modalities: 'modality',
        procedure: 'procedures',
        procedures: 'procedure',
        exercise: 'exercises',
        exercises: 'exercise',
        body_parts: 'bodyParts',
        bodyParts: 'body_parts',
        expense_categories: 'expenseCategories',
        expenseCategories: 'expense_categories'
      };
      if (aliasMap[category]) {
        this.clinicalOptionsCache[aliasMap[category]] = updatedList;
      }

      try {
        localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache));
      } catch (_) {}
      try {
        await setDoc(doc(firestoreDb, 'clinical_options', category), { items: updatedList, options: updatedList }, { merge: true });
        if (aliasMap[category]) {
          await setDoc(doc(firestoreDb, 'clinical_options', aliasMap[category]), { items: updatedList, options: updatedList }, { merge: true });
        }
        this._suppressNextOwnOptionsVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          optionsVersion: increment(1),
          lastChangedOptionCategory: category,
          lastChangedOptionType: 'clinical_options',
          lastSyncTimestamp: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn('Firestore addClinicalOption error:', err);
      }
      return updatedList;
    }
    return currentList;
  }

  async deleteClinicalOption(category, name) {
    this.ensureConnected();
    const cleanName = name.trim();
    const currentList = this.getClinicalOptions(category);
    const updatedList = currentList.filter(item => item !== cleanName);
    this.clinicalOptionsCache = this.clinicalOptionsCache || {};
    this.clinicalOptionsCache[category] = updatedList;

    const aliasMap = {
      modality: 'modalities',
      modalities: 'modality',
      procedure: 'procedures',
      procedures: 'procedure',
      exercise: 'exercises',
      exercises: 'exercise',
      body_parts: 'bodyParts',
      bodyParts: 'body_parts',
      expense_categories: 'expenseCategories',
      expenseCategories: 'expense_categories'
    };
    if (aliasMap[category]) {
      this.clinicalOptionsCache[aliasMap[category]] = updatedList;
    }

    try {
      localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache));
    } catch (_) {}
    try {
      await setDoc(doc(firestoreDb, 'clinical_options', category), { items: updatedList, options: updatedList }, { merge: true });
      if (aliasMap[category]) {
        await setDoc(doc(firestoreDb, 'clinical_options', aliasMap[category]), { items: updatedList, options: updatedList }, { merge: true });
      }
      this._suppressNextOwnOptionsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        optionsVersion: increment(1),
        lastChangedOptionCategory: category,
        lastChangedOptionType: 'clinical_options',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.warn('Firestore deleteClinicalOption error:', err);
    }
    return updatedList;
  }

  // ================= 7. Insurance Companies =================
  getInsuranceCompanies(contractType = 'direct') {
    const defaults = CLINIC_CONFIG.defaultInsuranceCompanies || {
      direct: ['أكسا (AXA)', 'أليانز (Allianz)', 'ميتلايف (MetLife)', 'بوبا (Bupa)', 'عناية الرعاية الصحية (Enaya)'],
      indirect: ['نكست كير (NextCare)', 'مصر للتأمين', 'ايجي كير', 'المهندس للتأمين']
    };

    const aliasMap = {
      direct: ['direct_companies', 'directCompanies', 'مباشر'],
      indirect: ['indirect_companies', 'indirectCompanies', 'غير مباشر']
    };

    if (this.insuranceCompaniesCache) {
      if (Array.isArray(this.insuranceCompaniesCache[contractType]) && this.insuranceCompaniesCache[contractType].length > 0) {
        return this.insuranceCompaniesCache[contractType];
      }
      for (const alias of (aliasMap[contractType] || [])) {
        if (Array.isArray(this.insuranceCompaniesCache[alias]) && this.insuranceCompaniesCache[alias].length > 0) {
          return this.insuranceCompaniesCache[alias];
        }
      }
      if (Array.isArray(this.insuranceCompaniesCache[contractType])) {
        return this.insuranceCompaniesCache[contractType];
      }
    }

    try {
      const stored = localStorage.getItem('ascpt_cached_insurance_companies');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') {
          this.insuranceCompaniesCache = { ...(this.insuranceCompaniesCache || {}), ...parsed };
          if (Array.isArray(this.insuranceCompaniesCache[contractType]) && this.insuranceCompaniesCache[contractType].length > 0) {
            return this.insuranceCompaniesCache[contractType];
          }
          for (const alias of (aliasMap[contractType] || [])) {
            if (Array.isArray(this.insuranceCompaniesCache[alias]) && this.insuranceCompaniesCache[alias].length > 0) {
              return this.insuranceCompaniesCache[alias];
            }
          }
          if (Array.isArray(this.insuranceCompaniesCache[contractType])) {
            return this.insuranceCompaniesCache[contractType];
          }
        }
      }
    } catch (_) {}

    return defaults[contractType] || [];
  }

  getAllInsuranceCompaniesWithTypes() {
    const direct = this.getInsuranceCompanies('direct');
    const indirect = this.getInsuranceCompanies('indirect');
    const res = [];
    direct.forEach(name => res.push({ name, contractType: 'direct', label: `${name} (تعاقد مباشر)` }));
    indirect.forEach(name => res.push({ name, contractType: 'indirect', label: `${name} (تعاقد غير مباشر)` }));
    return res;
  }

  getInsuranceCompaniesList() {
    return this.getAllInsuranceCompaniesWithTypes();
  }

  async syncInsuranceCompaniesFromFirestore() {
    await this.syncAndSeedCloudOptions(true);
  }

  async addInsuranceCompany(contractType, name) {
    this.ensureConnected();
    const cleanName = name.trim();
    const currentList = this.getInsuranceCompanies(contractType);
    if (!currentList.includes(cleanName)) {
      const updatedList = [...currentList, cleanName];
      this.insuranceCompaniesCache = this.insuranceCompaniesCache || {};
      this.insuranceCompaniesCache[contractType] = updatedList;

      const aliasMap = {
        direct: ['direct_companies', 'directCompanies', 'مباشر'],
        indirect: ['indirect_companies', 'indirectCompanies', 'غير مباشر']
      };
      (aliasMap[contractType] || []).forEach(alias => {
        this.insuranceCompaniesCache[alias] = updatedList;
      });

      try {
        localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache));
      } catch (_) {}
      try {
        await setDoc(doc(firestoreDb, 'insurance_companies', contractType), { companies: updatedList, items: updatedList }, { merge: true });
        for (const alias of (aliasMap[contractType] || [])) {
          await setDoc(doc(firestoreDb, 'insurance_companies', alias), { companies: updatedList, items: updatedList }, { merge: true });
        }
        this._suppressNextOwnOptionsVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          optionsVersion: increment(1),
          lastChangedOptionCategory: contractType,
          lastChangedOptionType: 'insurance_companies',
          lastSyncTimestamp: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn('Firestore addInsuranceCompany error:', err);
      }
      return updatedList;
    }
    return currentList;
  }

  async deleteInsuranceCompany(contractType, name) {
    this.ensureConnected();
    const cleanName = name.trim();
    const currentList = this.getInsuranceCompanies(contractType);
    const updatedList = currentList.filter(item => item !== cleanName);
    this.insuranceCompaniesCache = this.insuranceCompaniesCache || {};
    this.insuranceCompaniesCache[contractType] = updatedList;

    const aliasMap = {
      direct: ['direct_companies', 'directCompanies', 'مباشر'],
      indirect: ['indirect_companies', 'indirectCompanies', 'غير مباشر']
    };
    (aliasMap[contractType] || []).forEach(alias => {
      this.insuranceCompaniesCache[alias] = updatedList;
    });

    try {
      localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache));
    } catch (_) {}
    try {
      await setDoc(doc(firestoreDb, 'insurance_companies', contractType), { companies: updatedList, items: updatedList }, { merge: true });
      for (const alias of (aliasMap[contractType] || [])) {
        await setDoc(doc(firestoreDb, 'insurance_companies', alias), { companies: updatedList, items: updatedList }, { merge: true });
      }
      this._suppressNextOwnOptionsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        optionsVersion: increment(1),
        lastChangedOptionCategory: contractType,
        lastChangedOptionType: 'insurance_companies',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.warn('Firestore deleteInsuranceCompany error:', err);
    }
    return updatedList;
  }

  // ================= 8. Clinical Programs & Dynamic Pricing =================
  getClinicalPrograms(includeInactive = false) {
    let list = this.clinicalProgramsCache;
    if (!Array.isArray(list) || list.length === 0) {
      try {
        const stored = localStorage.getItem('ascpt_cached_clinical_programs');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            list = parsed;
            this.clinicalProgramsCache = list;
          }
        }
      } catch (_) {}
    }

    const defaultPrograms = CLINIC_CONFIG.defaultClinicalPrograms || DEFAULT_CLINICAL_PROGRAMS || [];

    if (!Array.isArray(list) || list.length === 0) {
      list = defaultPrograms.map(p => ({ ...p }));
      this.clinicalProgramsCache = list;
    }

    // Filter out obsolete/deprecated quadriplegia program if present
    if (Array.isArray(list)) {
      const hadQuad = list.some(p => p.id === 'quadriplegia' || p.code === 'quadriplegia');
      if (hadQuad) {
        list = list.filter(p => p.id !== 'quadriplegia' && p.code !== 'quadriplegia');
        this.clinicalProgramsCache = list;
        try {
          localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(list));
        } catch (_) {}
      }
    }

    // Ensure core 'regular' program is always present
    if (!list.some(p => p.id === 'regular' || p.code === 'regular')) {
      const regDef = defaultPrograms.find(p => p.id === 'regular') || {
        id: 'regular',
        code: 'regular',
        name: 'تأهيل عام / عظام',
        shortName: 'تأهيل عام / عظام',
        defaultPatientPrice: 0,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
        defaultDoctorRate: 40,
        icon: 'fa-solid fa-bone',
        active: true,
        isBuiltIn: true,
        order: 1
      };
      list.unshift({ ...regDef });
      try {
        localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(list));
      } catch (_) {}
    }

    // Canonical lifecycle rule: only the core regular program is basic.
    // It must always remain active and built-in; every other program is custom/removable.
    list = list.map((p) => {
      if (!p || typeof p !== 'object') return p;
      // Program identity is canonical: only the actual regular ID is the core program.
      // Never promote another program to regular just because an old/legacy code field matches.
      const isCore = p.id === 'regular';
      return isCore
        ? { ...p, id: 'regular', code: 'regular', active: true, isBuiltIn: true, order: 1 }
        : { ...p, isBuiltIn: false };
    });

    // Sort by order ascending
    const sorted = [...list].sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));

    if (includeInactive) {
      return sorted;
    }
    return sorted.filter(p => p.active !== false);
  }

  getClinicalProgramById(idOrCode) {
    if (!idOrCode || typeof idOrCode !== 'string') return null;
    const clean = idOrCode.trim().toLowerCase();
    const programs = this.getClinicalPrograms(true);

    // 1. Exact id or code match
    let match = programs.find(p => (p.id && p.id.toLowerCase() === clean) || (p.code && p.code.toLowerCase() === clean));
    if (match) return match;

    // 2. Known legacy aliases & normalizations
    if (clean === 'pediatric' || clean === 'أطفال') {
      return programs.find(p => p.id === 'quadriplegia' || p.code === 'quadriplegia') || null;
    }
    if (clean === 'general' || clean === 'عادي' || clean === 'عظام' || clean.includes('تأهيل عام') || clean.includes('عام / عظام')) {
      return programs.find(p => p.id === 'regular' || p.code === 'regular') || {
        id: 'regular',
        code: 'regular',
        name: 'تأهيل عام / عظام',
        shortName: 'تأهيل عام',
        defaultDoctorRate: 40,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
        isBuiltIn: true
      };
    }
    if (clean === 'اعوجاج' || clean === 'جنف' || clean.includes('scoliosis') || clean.includes('اعوجاج')) {
      return programs.find(p => p.id === 'scoliosis' || p.code === 'scoliosis') || {
        id: 'scoliosis',
        code: 'scoliosis',
        name: 'برنامج اعوجاج العمود الفقري (Scoliosis)',
        shortName: 'Scoliosis',
        defaultDoctorRate: 80,
        juniorDoctorRate: 80,
        seniorDoctorRate: 80
      };
    }
    if (clean === 'شلل نصفي' || clean === 'تأهيل عصبي' || clean.includes('hemiplegia') || clean.includes('شلل نصفي') || clean.includes('جلطة')) {
      return programs.find(p => p.id === 'hemiplegia' || p.code === 'hemiplegia') || {
        id: 'hemiplegia',
        code: 'hemiplegia',
        name: 'برنامج الشلل النصفي والجلطات (Hemiplegia)',
        shortName: 'Hemiplegia',
        defaultDoctorRate: 80,
        juniorDoctorRate: 80,
        seniorDoctorRate: 80
      };
    }
    if (clean === 'شلل رباعي' || clean.includes('quadriplegia')) {
      return programs.find(p => p.id === 'quadriplegia' || p.code === 'quadriplegia') || null;
    }

    // 3. Exact display-name / alias match. Program IDs remain stable when names change.
    const normalizedInput = normalizeArabic(idOrCode);
    const exactDisplayMatch = programs.find(p => {
      const names = [
        p.name,
        p.shortName,
        ...(Array.isArray(p.aliases) ? p.aliases : [])
      ].filter(v => typeof v === 'string' && v.trim() !== '');
      return names.some(v => normalizeArabic(v) === normalizedInput);
    });
    if (exactDisplayMatch) return exactDisplayMatch;

    // 4. Match by display-name / alias substring for legacy records.
    return programs.find(p => {
      const names = [
        p.name,
        p.shortName,
        ...(Array.isArray(p.aliases) ? p.aliases : [])
      ].filter(v => typeof v === 'string' && v.trim() !== '');
      return names.some(v => normalizeArabic(v).includes(normalizedInput));
    }) || null;
  }

  /**
   * Resolves the effective rate for a doctor for a given program.
   * Priority 1: Explicit custom rate > 0 in doctor's profile.
   * Priority 2: Fallback to program catalog rate based on doctor's seniority (junior vs senior).
   * @param {Object} docObj - Doctor profile/user object
   * @param {string} programIdOrCode - e.g. 'regular', 'scoliosis', 'hemiplegia', 'quadriplegia', 'special'
   * @returns {number} Session rate in EGP
   */
  resolveDoctorRate(docObj, programIdOrCode) {
    if (!docObj) docObj = {};
    const rawCode = (programIdOrCode || 'regular').trim();
    const cleanCode = rawCode.toLowerCase();

    // 1. Resolve clinical program from catalog first to get canonical ID
    const prog = this.getClinicalProgramById(cleanCode) || this.getClinicalProgramById(rawCode);
    const canonicalId = prog ? (prog.id || cleanCode).toLowerCase() : cleanCode;

    // 2. First Priority: Check explicit custom rates on doctor profile (customProgramRates)
    if (docObj.customProgramRates && typeof docObj.customProgramRates === 'object') {
      if (typeof docObj.customProgramRates[canonicalId] === 'number' && docObj.customProgramRates[canonicalId] > 0) {
        return docObj.customProgramRates[canonicalId];
      }
      if (typeof docObj.customProgramRates[cleanCode] === 'number' && docObj.customProgramRates[cleanCode] > 0) {
        return docObj.customProgramRates[cleanCode];
      }
    }

    // 3. Check explicit built-in rate fields on docObj
    let customRate = 0;
    if (canonicalId === 'regular') {
      if (typeof docObj.regularSessionRate === 'number' && docObj.regularSessionRate > 0) {
        customRate = docObj.regularSessionRate;
      } else if (docObj.rates && typeof docObj.rates.regularRate === 'number' && docObj.rates.regularRate > 0) {
        customRate = docObj.rates.regularRate;
      }
    } else if (canonicalId === 'scoliosis') {
      if (typeof docObj.scoliosisRate === 'number' && docObj.scoliosisRate > 0) {
        customRate = docObj.scoliosisRate;
      } else if (docObj.rates && typeof docObj.rates.scoliosisRate === 'number' && docObj.rates.scoliosisRate > 0) {
        customRate = docObj.rates.scoliosisRate;
      }
    } else if (canonicalId === 'hemiplegia') {
      if (typeof docObj.hemiplegiaRate === 'number' && docObj.hemiplegiaRate > 0) {
        customRate = docObj.hemiplegiaRate;
      } else if (docObj.rates && typeof docObj.rates.hemiplegiaRate === 'number' && docObj.rates.hemiplegiaRate > 0) {
        customRate = docObj.rates.hemiplegiaRate;
      }
    } else if (canonicalId === 'quadriplegia' || canonicalId === 'pediatric') {
      if (typeof docObj.quadriplegiaRate === 'number' && docObj.quadriplegiaRate > 0) {
        customRate = docObj.quadriplegiaRate;
      } else if (typeof docObj.pediatricRate === 'number' && docObj.pediatricRate > 0) {
        customRate = docObj.pediatricRate;
      } else if (docObj.rates && typeof docObj.rates.quadriplegiaRate === 'number' && docObj.rates.quadriplegiaRate > 0) {
        customRate = docObj.rates.quadriplegiaRate;
      }
    } else if (canonicalId === 'special' || canonicalId === 'custom_special') {
      if (typeof docObj.specialSessionRate === 'number' && docObj.specialSessionRate > 0) {
        customRate = docObj.specialSessionRate;
      } else if (docObj.rates && typeof docObj.rates.specialProgramRate === 'number' && docObj.rates.specialProgramRate > 0) {
        customRate = docObj.rates.specialProgramRate;
      }
    }

    if (customRate > 0) {
      return customRate;
    }

    // 4. Default Fallback: Fetch program from clinical catalog and resolve by doctor seniorityLevel
    if (prog) {
      const isSenior = (docObj.seniorityLevel === 'senior' || docObj.seniority === 'senior');
      if (isSenior) {
        if (typeof prog.seniorDoctorRate === 'number' && prog.seniorDoctorRate > 0) {
          return prog.seniorDoctorRate;
        }
        if (typeof prog.defaultDoctorRate === 'number' && prog.defaultDoctorRate > 0) {
          return prog.defaultDoctorRate;
        }
        if (typeof prog.juniorDoctorRate === 'number' && prog.juniorDoctorRate > 0) {
          return prog.juniorDoctorRate;
        }
      } else {
        // Default to Junior / Practitioner
        if (typeof prog.juniorDoctorRate === 'number' && prog.juniorDoctorRate > 0) {
          return prog.juniorDoctorRate;
        }
        if (typeof prog.defaultDoctorRate === 'number' && prog.defaultDoctorRate > 0) {
          return prog.defaultDoctorRate;
        }
        if (typeof prog.seniorDoctorRate === 'number' && prog.seniorDoctorRate > 0) {
          return prog.seniorDoctorRate;
        }
      }
    }

    // 5. Ultimate Fallback for known built-in programs if catalog didn't specify rates
    const isSenior = (docObj.seniorityLevel === 'senior' || docObj.seniority === 'senior');
    if (canonicalId === 'regular') return isSenior ? 50 : 40;
    if (canonicalId === 'scoliosis') return 80;
    if (canonicalId === 'hemiplegia') return 60;
    if (canonicalId === 'quadriplegia' || canonicalId === 'pediatric') return 60;
    if (canonicalId === 'special' || canonicalId === 'custom_special') {
      return (typeof docObj.specialSessionRate === 'number' && docObj.specialSessionRate > 0) ? docObj.specialSessionRate : 0;
    }

    return 0;
  }

  /**
   * Resolves the clinical program identifier for a session using session, patient, and clinical records.
   * @param {Object} session - The session object
   * @param {Object} [patient] - The patient object
   * @returns {string} The canonical program ID (e.g. 'regular', 'scoliosis', 'hemiplegia', 'quadriplegia', or custom ID)
   */
  resolveSessionProgram(session, patient) {
    if (!session) return 'regular';

    // A stored session program is authoritative historical data. Never reinterpret an explicitly stored program
    // from patient diagnosis/name; if the stored ID is stale/unknown, safely fall back
    // to legacy programType/sessionPricingType before using patient context.
    // to legacy programType/sessionPricingType before using patient context.
    const rawStored = [
      session.programId,
      session.programType,
      session.sessionPricingType,
      session.program
    ].find(v => typeof v === 'string' && v.trim() !== '');

    const rawStoredRefs = [
      rawStored,
      session.programType,
      session.sessionPricingType,
      session.program
    ].filter(v => typeof v === 'string' && v.trim() !== '');

    for (const storedRef of rawStoredRefs) {
      let pType = storedRef.trim().toLowerCase();
      if (pType === 'pediatric' || pType === 'أطفال') pType = 'quadriplegia';

      const match = this.getClinicalProgramById(pType);
      if (match) return match.id;

      if (pType === 'عادي' || pType === 'عظام') return 'regular';
      if (session.isSpecial && pType === 'special') return 'special';
    }

    // Preserve an unknown historical identifier only after all stored references
    // have been checked, so a stale programId cannot hide a valid legacy reference.
    if (rawStoredRefs.length > 0) return rawStoredRefs[0].trim().toLowerCase();

    // Legacy sessions that predate programId/programType can still be resolved
    // from the patient record for backward compatibility. This path is only used
    // when the session itself has no stored program identifier.
    if (patient) {
      const patientProg = (patient.clinicalProgram || patient.programType || patient.clinicalSheet?.programType || '').toLowerCase().trim();
      if (patientProg) {
        const match = this.getClinicalProgramById(patientProg);
        if (match) return match.id;
      }

      const diag = (((patient?.clinicalSheet?.diagnosis || "") + " " + (patient?.affectedArea || "") + " " + (session?.notes || ""))).toLowerCase();
      if (diag.includes('scoliosis') || diag.includes('اعوجاج') || diag.includes('جنف')) return 'scoliosis';
      if (diag.includes('hemiplegia') || diag.includes('شلل نصفي') || diag.includes('جلطة') || diag.includes('عصبي')) return 'hemiplegia';
      if (diag.includes('quadriplegia') || diag.includes('pediatric') || diag.includes('شلل رباعي') || diag.includes('أطفال') || diag.includes('ضمور')) return 'quadriplegia';
    }

    if (session.isSpecial) return 'special';
    return 'regular';
  }

  /**
   * Calculates the doctor dues for a single session.
   * @param {Object} docObj - The doctor profile object
   * @param {Object} session - The session object
   * @param {Object} [patient] - The patient object
   * @returns {number} The dues amount in EGP
   */
  calculateDoctorSessionDues(docObj, session, patient) {
    if (!session) return 0;
    if (session.status === 'cancelled') return 0;

    const isExaminingDoc = isDoctorExamining(docObj?.name || '', docObj);

    if (session.entryType === 'examination') {
      if (isExaminingDoc) {
        return typeof docObj?.examinationRate === 'number'
          ? docObj.examinationRate
          : (docObj?.rates && typeof docObj.rates.examinationRate === 'number' ? docObj.rates.examinationRate : 0);
      }
      return 0;
    }

    const count = session.bodyPartsCount || (Array.isArray(session.bodyParts) && session.bodyParts.length) || 1;
    const progId = this.resolveSessionProgram(session, patient);
    const rate = this.resolveDoctorRate(docObj, progId);
    return count * rate;
  }

  async migrateClinicalProgramReferences(forceRefresh = false) {
    this.ensureConnected();

    const MIGRATION_VERSION = 1;
    try {
      const programsSnap = await getDoc(doc(firestoreDb, 'clinical_options', 'programs'));
      const currentVersion = Number(programsSnap.data()?.clinicalProgramReferenceMigrationVersion || 0);
      if (!forceRefresh && currentVersion >= MIGRATION_VERSION) {
        return { updatedPatients: 0, updatedSessions: 0, skipped: true };
      }

      const [patients, sessions] = await Promise.all([
        this.getPatients(true),
        this.getSessions(null, true)
      ]);

      const resolve = (value) => {
        if (typeof value !== 'string' || !value.trim()) return null;
        const match = this.getClinicalProgramById(value);
        return match?.id || null;
      };

      const patientUpdates = [];
      (patients || []).forEach((patient) => {
        const patientRef = resolve(
          patient.programId ||
          patient.programType ||
          patient.clinicalSheet?.programId ||
          patient.clinicalSheet?.programType
        );
        const sheetRef = resolve(
          patient.clinicalSheet?.programId ||
          patient.clinicalSheet?.programType
        );

        const update = {};
        if (patientRef && patient.programId !== patientRef) {
          update.programId = patientRef;
        }
        if (sheetRef && patient.clinicalSheet?.programId !== sheetRef) {
          update['clinicalSheet.programId'] = sheetRef;
        }

        if (Object.keys(update).length > 0 && patient.id) {
          patientUpdates.push({ id: patient.id, update });
        }
      });

      const sessionUpdates = [];
      (sessions || []).forEach((session) => {
        const resolved = resolve(
          session.programId ||
          session.programType ||
          session.sessionPricingType
        );
        if (resolved && session.programId !== resolved && session.id) {
          sessionUpdates.push({ id: session.id, update: { programId: resolved } });
        }
      });

      const runBatches = async (collectionName, updates) => {
        for (let i = 0; i < updates.length; i += 400) {
          const batch = writeBatch(firestoreDb);
          updates.slice(i, i + 400).forEach(({ id, update }) => {
            batch.update(doc(firestoreDb, collectionName, id), update);
          });
          await batch.commit();
        }
      };

      await runBatches('patients', patientUpdates);
      await runBatches('sessions', sessionUpdates);

      if (patientUpdates.length || sessionUpdates.length) {
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          ...(patientUpdates.length ? { patientsVersion: increment(patientUpdates.length) } : {}),
          ...(sessionUpdates.length ? { sessionsVersion: increment(sessionUpdates.length) } : {}),
          lastClinicalProgramMigrationAt: new Date().toISOString()
        }, { merge: true });
      }

      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        clinicalProgramReferenceMigrationVersion: MIGRATION_VERSION,
        clinicalProgramReferenceMigrationAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }, { merge: true });

      this.invalidateAllCaches();

      return {
        updatedPatients: patientUpdates.length,
        updatedSessions: sessionUpdates.length,
        skipped: false
      };
    } catch (err) {
      console.warn('Clinical program reference migration notice:', err);
      return { updatedPatients: 0, updatedSessions: 0, skipped: false, error: true };
    }
  }

  async saveClinicalProgram(programData) {
    this.ensureConnected();
    if (!programData || typeof programData !== 'object') {
      throw new Error('بيانات البرنامج العلاجي غير صالحة.');
    }

    const name = (programData.name || '').trim();
    if (!name) {
      throw new Error('اسم البرنامج العلاجي مطلوب.');
    }

    const currentPrograms = this.getClinicalPrograms(true);
    let id = (programData.id || programData.code || '').trim().toLowerCase();

    // Generate slug/id if new
    if (!id) {
      id = 'prog_' + Date.now().toString(36);
    }

    const existingIndex = currentPrograms.findIndex(p => p.id === id || p.code === id);
    const existing = existingIndex >= 0 ? currentPrograms[existingIndex] : null;

    const juniorDoctorRate = Math.max(
      0,
      parseFloat(
        programData.juniorDoctorRate !== undefined
          ? programData.juniorDoctorRate
          : (programData.defaultDoctorRate !== undefined ? programData.defaultDoctorRate : (existing?.juniorDoctorRate ?? existing?.defaultDoctorRate ?? 0))
      ) || 0
    );

    const seniorDoctorRate = Math.max(
      0,
      parseFloat(
        programData.seniorDoctorRate !== undefined
          ? programData.seniorDoctorRate
          : (programData.defaultDoctorRate !== undefined ? programData.defaultDoctorRate : (existing?.seniorDoctorRate ?? existing?.defaultDoctorRate ?? 0))
      ) || 0
    );

    const updatedProgram = {
      id,
      code: existing?.code || id,
      name,
      shortName: (programData.shortName || name).trim(),
      defaultPatientPrice: Math.max(0, parseFloat(programData.defaultPatientPrice) || 0),
      juniorDoctorRate,
      seniorDoctorRate,
      defaultDoctorRate: juniorDoctorRate,
      icon: (programData.icon || existing?.icon || 'fa-solid fa-notes-medical').trim(),
      active: (id === 'regular') ? true : (programData.active !== undefined ? Boolean(programData.active) : (existing?.active !== false)),
      isBuiltIn: id === 'regular',
      order: programData.order !== undefined ? Number(programData.order) : (existing?.order || currentPrograms.length + 1),
      aliases: Array.from(new Set([
        ...(Array.isArray(existing?.aliases) ? existing.aliases : []),
        ...(existing?.name && existing.name.trim() !== name ? [existing.name] : []),
        ...(existing?.shortName && existing.shortName.trim() !== (programData.shortName || name).trim() ? [existing.shortName] : []),
        ...(Array.isArray(programData.aliases) ? programData.aliases : [])
      ].filter(v => typeof v === 'string' && v.trim() !== '' && v.trim() !== name)))
    };

    let newPrograms;
    if (existingIndex >= 0) {
      newPrograms = [...currentPrograms];
      newPrograms[existingIndex] = updatedProgram;
    } else {
      newPrograms = [...currentPrograms, updatedProgram];
    }

    this.clinicalProgramsCache = newPrograms;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
    } catch (_) {}

    try {
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        programsVersion: increment(1),
        lastChangedProgramId: id,
        lastChangedProgramAction: existingIndex >= 0 ? 'updated' : 'created',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.warn('Firestore saveClinicalProgram error:', err.message);
    }

    return updatedProgram;
  }

  async toggleClinicalProgramStatus(programId, active) {
    this.ensureConnected();
    const cleanId = (programId || '').trim().toLowerCase();
    if (cleanId === 'regular') {
      throw new Error('لا يمكن تعطيل البرنامج العام الأساسي.');
    }

    const currentPrograms = this.getClinicalPrograms(true);
    const targetIndex = currentPrograms.findIndex(p => p.id === cleanId || p.code === cleanId);
    if (targetIndex === -1) {
      throw new Error('البرنامج العلاجي غير موجود.');
    }

    const newPrograms = [...currentPrograms];
    newPrograms[targetIndex] = {
      ...newPrograms[targetIndex],
      active: Boolean(active)
    };

    this.clinicalProgramsCache = newPrograms;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
    } catch (_) {}

    try {
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        programsVersion: increment(1),
        lastChangedProgramId: cleanId,
        lastChangedProgramAction: active ? 'activated' : 'deactivated',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.warn('Firestore toggleClinicalProgramStatus error:', err.message);
    }

    return newPrograms[targetIndex];
  }

  async deleteClinicalProgram(programId) {
    this.ensureConnected();
    const cleanId = (programId || '').trim().toLowerCase();
    if (cleanId === 'regular') {
      throw new Error('لا يمكن حذف البرنامج العام الأساسي للمركز.');
    }

    const currentPrograms = this.getClinicalPrograms(true);
    const targetProgram = currentPrograms.find(p => p.id === cleanId || p.code === cleanId);
    if (!targetProgram) {
      throw new Error('البرنامج العلاجي غير موجود.');
    }

    // Archive instead of physically removing the catalog record.
    // Historical sessions keep resolving their stored program ID to the last-known metadata.
    const newPrograms = currentPrograms.map(p => (
      p.id === cleanId || p.code === cleanId
        ? { ...p, active: false, deletedAt: new Date().toISOString() }
        : p
    ));
    this.clinicalProgramsCache = newPrograms;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
    } catch (_) {}

    try {
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        programsVersion: increment(1),
        lastChangedProgramId: cleanId,
        lastChangedProgramAction: 'deleted',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.warn('Firestore deleteClinicalProgram error:', err.message);
    }

    return targetProgram;
  }

    // ================= 10. Insurance Renewal Letters (append-only archive & Scoped Cache) =================
  async addInsuranceLetter(letterData) {
    this.ensureConnected();
    const ref = doc(collection(firestoreDb, 'insurance_letters'));
    const payload = {
      ...letterData,
      id: ref.id,
      createdAt: new Date().toISOString()
    };
    await setDoc(ref, payload);

    // Update scoped letters cache in-place (0 reads)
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

    return payload;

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
        if (Array.isArray(local) && local.length > 0) {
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
      const existing = settlementData.id ? await getDoc(doc(firestoreDb, 'insurance_settlements', settlementId)) : null;
      await setDoc(doc(firestoreDb, 'insurance_settlements', settlementId), dataToSave);

      // Patch this device immediately; other devices receive the version pulse below.
      this._patchInsuranceSettlementCaches(
        dataToSave,
        settlementId,
        dataToSave.settlementDate,
        dataToSave.settlementDate?.substring(0, 7),
        existing?.exists() ? 'updated' : 'created'
      );

      this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceSettlementsVersion: increment(1),
        lastChangedInsuranceSettlementId: settlementId,
        lastChangedInsuranceSettlementAction: existing?.exists() ? 'updated' : 'created',
        lastChangedInsuranceSettlementDate: dataToSave.settlementDate || null,
        lastChangedInsuranceSettlementPreviousDate: existing?.exists() ? (existing.data()?.settlementDate || null) : null,
        lastChangedInsuranceSettlementMonth: dataToSave.settlementDate ? dataToSave.settlementDate.substring(0, 7) : null,
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });

      await this._clearInsuranceClaimsPageCache();
      return dataToSave;
    } catch (err) {
      console.error('Save insurance settlement error:', err);
      throw err;
    }
  }


  async saveInsuranceSettlementWithClaim(settlementData, currentUser, claimId = null, claimUpdate = null) {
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
      const settlementRef = doc(firestoreDb, 'insurance_settlements', settlementId);
      const existing = settlementData.id ? await getDoc(settlementRef) : null;
      const batch = writeBatch(firestoreDb);

      // Settlement and linked claim are committed atomically.
      batch.set(settlementRef, dataToSave);
      if (claimId && claimUpdate && typeof claimUpdate === 'object') {
        batch.set(doc(firestoreDb, 'insurance_claims', claimId), {
          ...claimUpdate,
          settlementId
        }, { merge: true });
      }

      await batch.commit();

      this._patchInsuranceSettlementCaches(
        dataToSave,
        settlementId,
        dataToSave.settlementDate,
        dataToSave.settlementDate?.substring(0, 7),
        existing?.exists() ? 'updated' : 'created'
      );

      this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
      const syncData = {
        insuranceSettlementsVersion: increment(1),
        lastChangedInsuranceSettlementId: settlementId,
        lastChangedInsuranceSettlementAction: existing?.exists() ? 'updated' : 'created',
        lastChangedInsuranceSettlementDate: dataToSave.settlementDate || null,
        lastChangedInsuranceSettlementPreviousDate: existing?.exists() ? (existing.data()?.settlementDate || null) : null,
        lastChangedInsuranceSettlementMonth: dataToSave.settlementDate ? dataToSave.settlementDate.substring(0, 7) : null,
        lastSyncTimestamp: new Date().toISOString()
      };

      if (claimId && claimUpdate && typeof claimUpdate === 'object') {
        this._suppressNextOwnInsuranceClaimsVersionEvent = true;
        syncData.insuranceClaimsVersion = increment(1);
        syncData.lastChangedInsuranceClaimId = claimId;
        syncData.lastChangedInsuranceClaimAction = 'updated';
      }

      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncData, { merge: true });
      return dataToSave;
    } catch (err) {
      console.error('Save insurance settlement with claim error:', err);
      throw err;
    }
  }

  async deleteInsuranceSettlement(settlementId) {
    this.ensureConnected();
    let existing = null;
    try {
      existing = await getDoc(doc(firestoreDb, 'insurance_settlements', settlementId));
    } catch (_) {}
    await deleteDoc(doc(firestoreDb, 'insurance_settlements', settlementId));

    const oldDate = existing?.exists() ? existing.data()?.settlementDate : null;
    const oldMonth = oldDate ? oldDate.substring(0, 7) : null;
    this._patchInsuranceSettlementCaches(null, settlementId, oldDate, oldMonth, 'deleted');

    this._suppressNextOwnInsuranceSettlementsVersionEvent = true;
    await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
      insuranceSettlementsVersion: increment(1),
      lastChangedInsuranceSettlementId: settlementId,
      lastChangedInsuranceSettlementAction: 'deleted',
      lastChangedInsuranceSettlementDate: oldDate,
      lastChangedInsuranceSettlementPreviousDate: oldDate,
      lastChangedInsuranceSettlementMonth: oldMonth,
      lastSyncTimestamp: new Date().toISOString()
    }, { merge: true });
  }

  // ================= 8.ب. Cash Safe Drawer Handoffs (سجل تسليم عهدة النقدية) =================
  async getCashHandoff(dateStr) {
    if (!dateStr) return null;
    this.ensureConnected();
    const now = Date.now();
    if (!this._cashHandoffCache) this._cashHandoffCache = new Map();
    const cached = this._cashHandoffCache.get(dateStr);
    if (cached && (now - cached.time < this.CACHE_TTL)) return cached.data;

    try {
      const local = await idbCache.get('ascpt_cash_handoff_' + dateStr);
      if (local) {
        this._cashHandoffCache.set(dateStr, { data: local, time: now });
        return local;
      }
    } catch (_) {}

    return this._runInflight('cash_handoff_' + dateStr, async () => {
      try {
        const snap = await getDoc(doc(firestoreDb, 'cash_handoffs', dateStr));
        const data = snap.exists() ? snap.data() : null;
        this._cashHandoffCache.set(dateStr, { data, time: Date.now() });
        try {
          if (data) await idbCache.set('ascpt_cash_handoff_' + dateStr, data);
          else await idbCache.remove('ascpt_cash_handoff_' + dateStr);
        } catch (_) {}
        return data;
      } catch (err) {
        console.warn('Get cash handoff notice:', err.message);
        try {
          const local = await idbCache.get('ascpt_cash_handoff_' + dateStr);
          if (local) return local;
          const ls = localStorage.getItem('ascpt_cash_handoff_' + dateStr);
          return ls ? JSON.parse(ls) : null;
        } catch (_) {
          return null;
        }
      }
    });
  }

  async saveCashHandoff(handoffData, currentUser) {
    this.ensureConnected();
    const now = new Date();
    const dateStr = handoffData.date || (now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0"));
    const dataToSave = {
      ...handoffData,
      date: dateStr,
      time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      handedBy: currentUser?.name || 'الاستقبال',
      handedByUid: currentUser?.uid || '',
      updatedAt: new Date().toISOString()
    };
    try {
      await setDoc(doc(firestoreDb, 'cash_handoffs', dateStr), dataToSave);
      if (!this._cashHandoffCache) this._cashHandoffCache = new Map();
      this._cashHandoffCache.set(dateStr, { data: dataToSave, time: Date.now() });
      try {
        await idbCache.set('ascpt_cash_handoff_' + dateStr, dataToSave);
        localStorage.setItem('ascpt_cash_handoff_' + dateStr, JSON.stringify(dataToSave));
      } catch (_) {}
      try {
        this._suppressNextOwnCashHandoffVersionEvent = true;
        await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          cashHandoffsVersion: increment(1),
          lastChangedCashHandoffDate: dateStr,
          lastChangedCashHandoffAction: 'updated',
          lastSyncTimestamp: new Date().toISOString()
        }, { merge: true });
      } catch (verErr) {
        this._suppressNextOwnCashHandoffVersionEvent = false;
        console.warn('Failed to increment cashHandoffsVersion:', verErr);
      }
      return dataToSave;
    } catch (err) {
      console.error('Save cash handoff notice:', err);
      try {
        await idbCache.set('ascpt_cash_handoff_' + dateStr, dataToSave);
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
          orderBy('createdAt', 'desc')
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

  _insuranceClaimsPageCacheKey(pageNumber) {
    return 'ascpt_insurance_claims_page_' + String(Math.max(1, Number(pageNumber) || 1));
  }

  async _clearInsuranceClaimsPageCache() {
    try {
      const manifest = await idbCache.get('ascpt_insurance_claims_page_manifest');
      const pages = Array.isArray(manifest) ? manifest : [];
      await Promise.all(pages.map(page => idbCache.remove(this._insuranceClaimsPageCacheKey(page))));
      await idbCache.remove('ascpt_insurance_claims_page_manifest');
    } catch (_) {}
  }

  async _cacheInsuranceClaimsPage(pageNumber, payload) {
    const key = this._insuranceClaimsPageCacheKey(pageNumber);
    try {
      await idbCache.set(key, payload);
      const manifest = await idbCache.get('ascpt_insurance_claims_page_manifest');
      const pages = Array.isArray(manifest) ? manifest : [];
      const page = Math.max(1, Number(pageNumber) || 1);
      if (!pages.includes(page)) {
        pages.push(page);
        await idbCache.set('ascpt_insurance_claims_page_manifest', pages);
      }
    } catch (_) {}
  }

  async getInsuranceClaimsPage(pageSize = 10, cursor = null, pageNumber = 1, forceRefresh = false) {
    const safePageSize = Math.max(1, Math.min(50, Number(pageSize) || 10));
    const safePageNumber = Math.max(1, Number(pageNumber) || 1);

    if (!forceRefresh) {
      try {
        const cached = await idbCache.get(this._insuranceClaimsPageCacheKey(safePageNumber));
        if (cached && Array.isArray(cached.claims) && cached.pageSize === safePageSize) {
          return {
            claims: cached.claims,
            nextCursor: cursor || null,
            hasMore: Boolean(cached.hasMore)
          };
        }
      } catch (_) {}
    }

    if (!this.isCloud) {
      throw new Error('قاعدة البيانات السحابية غير متصلة.');
    }

    try {
      const constraints = [
        collection(firestoreDb, 'insurance_claims'),
        orderBy('createdAt', 'desc'),
        limit(safePageSize + 1)
      ];
      if (cursor) {
        constraints.splice(2, 0, startAfter(cursor));
      }

      const snap = await getDocs(query(...constraints));
      const pageDocs = snap.docs.slice(0, safePageSize);
      const claims = pageDocs.map((d) => ({ ...d.data(), id: d.id }));
      const nextCursor = snap.docs.length > safePageSize
        ? pageDocs[pageDocs.length - 1] || null
        : null;
      const result = {
        claims,
        nextCursor,
        hasMore: Boolean(nextCursor)
      };

      await this._cacheInsuranceClaimsPage(safePageNumber, {
        pageSize: safePageSize,
        claims,
        hasMore: result.hasMore,
        cachedAt: new Date().toISOString()
      });

      return result;
    } catch (err) {
      console.warn('Firestore getInsuranceClaimsPage error:', err.message);
      try {
        const cached = await idbCache.get(this._insuranceClaimsPageCacheKey(safePageNumber));
        if (cached && Array.isArray(cached.claims)) {
          return {
            claims: cached.claims,
            nextCursor: cursor || null,
            hasMore: Boolean(cached.hasMore)
          };
        }
      } catch (_) {}
      throw err;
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
        ? await getDoc(doc(firestoreDb, 'insurance_claims', claimId))
        : null;

      // Enforce claim-code uniqueness at the data layer so duplicate codes
      // cannot be created by another UI flow or concurrent client.
      const normalizedClaimCode = String(dataToSave.claimCode || '').trim().toUpperCase();
      if (normalizedClaimCode) {
        const duplicateSnapshot = await getDocs(query(
          collection(firestoreDb, 'insurance_claims'),
          where('claimCode', '==', normalizedClaimCode),
          limit(2)
        ));
        const duplicate = duplicateSnapshot.docs.some(snapshot => snapshot.id !== claimId);
        if (duplicate) {
          throw new Error('رقم المطالبة مستخدم بالفعل. يرجى استخدام رقم مطالبة مختلف.');
        }
        dataToSave.claimCode = normalizedClaimCode;
      }

      await setDoc(doc(firestoreDb, 'insurance_claims', claimId), dataToSave, { merge: true });

      this._suppressNextOwnInsuranceClaimsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceClaimsVersion: increment(1),
        lastChangedInsuranceClaimId: claimId,
        lastChangedInsuranceClaimAction: existing?.exists() ? 'updated' : 'created',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });

      await this._clearInsuranceClaimsPageCache();
      return dataToSave;
    } catch (err) {
      console.error('Save insurance claim error:', err);
      throw err;
    }
  }

  async updateInsuranceClaim(claimId, updateData) {
    this.ensureConnected();
    try {
      await setDoc(doc(firestoreDb, 'insurance_claims', claimId), updateData, { merge: true });

      this._suppressNextOwnInsuranceClaimsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        insuranceClaimsVersion: increment(1),
        lastChangedInsuranceClaimId: claimId,
        lastChangedInsuranceClaimAction: 'updated',
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });

      await this._clearInsuranceClaimsPageCache();
      return true;
    } catch (err) {
      console.error('Update insurance claim error:', err);
      throw err;
    }
  }

  async deleteInsuranceClaim(claimId) {
    this.ensureConnected();
    await deleteDoc(doc(firestoreDb, 'insurance_claims', claimId));

    this._suppressNextOwnInsuranceClaimsVersionEvent = true;
    await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
      insuranceClaimsVersion: increment(1),
      lastChangedInsuranceClaimId: claimId,
      lastChangedInsuranceClaimAction: 'deleted',
      lastSyncTimestamp: new Date().toISOString()
    }, { merge: true });
    await this._clearInsuranceClaimsPageCache();
  }

  // ================= 9. Weekly Appointments Schedule & Custom Slots (Persistent Local Caching) =================
  async getAppointmentSlots(forceRefresh = false) {
    // Fast path: localStorage
    if (!forceRefresh) {
      try {
        const local = localStorage.getItem('ascpt_cached_appointment_slots');
        if (local) {
          const parsed = JSON.parse(local);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (_) {}
    }

    this.ensureConnected();
    try {
      const docRef = doc(firestoreDb, 'clinical_options', 'appointment_slots');
      const snap = await getDoc(docRef);
      if (snap.exists() && Array.isArray(snap.data().slots) && snap.data().slots.length > 0) {
        const slots = snap.data().slots;
        try { localStorage.setItem('ascpt_cached_appointment_slots', JSON.stringify(slots)); } catch (_) {}
        return slots;
      }
    } catch (e) {
      console.warn('getAppointmentSlots notice:', e.message);
    }
    const defaults = [
      { key: '15:30', label: '٣:٣٠ م' },
      { key: '16:30', label: '٤:٣٠ م' },
      { key: '17:30', label: '٥:٣٠ م' },
      { key: '18:30', label: '٦:٣٠ م' },
      { key: '19:00', label: '٧:٠٠ م' }
    ];
    try { localStorage.setItem('ascpt_cached_appointment_slots', JSON.stringify(defaults)); } catch (_) {}
    return defaults;
  }

  async saveAppointmentSlots(slots) {
    this.ensureConnected();
    const docRef = doc(firestoreDb, 'clinical_options', 'appointment_slots');
    await setDoc(docRef, { slots }, { merge: true });
    try { localStorage.setItem('ascpt_cached_appointment_slots', JSON.stringify(slots)); } catch (_) {}
    return slots;
  }

  async updateAppointmentSlot(oldKey, newKey, newLabel) {
    this.ensureConnected();
    let slots = await this.getAppointmentSlots();
    slots = slots.map(s => s.key === oldKey ? { key: newKey, label: newLabel } : s);
    slots.sort((a, b) => a.key.localeCompare(b.key));
    await this.saveAppointmentSlots(slots);

    if (oldKey !== newKey) {
      try {
        const appts = await this.getAppointments();
        const affected = appts.filter(a => a.timeSlot === oldKey);
        for (const a of affected) {
          await setDoc(doc(firestoreDb, 'appointments', a.id), { timeSlot: newKey }, { merge: true });
        }
        if (this._appointmentsCache) {
          this._appointmentsCache = this._appointmentsCache.map(a => a.timeSlot === oldKey ? { ...a, timeSlot: newKey } : a);
        }
        try {
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
          localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
        } catch (_) {}
      } catch (err) {
        console.warn('Update affected appts notice:', err.message);
      }
    }
    return slots;
  }

  async deleteAppointmentSlot(slotKey) {
    this.ensureConnected();
    let slots = await this.getAppointmentSlots();
    slots = slots.filter(s => s.key !== slotKey);
    await this.saveAppointmentSlots(slots);

    try {
      const appts = await this.getAppointments();
      const affected = appts.filter(a => a.timeSlot === slotKey);
      for (const a of affected) {
        await deleteDoc(doc(firestoreDb, 'appointments', a.id));
      }
      if (this._appointmentsCache) {
        this._appointmentsCache = this._appointmentsCache.filter(a => a.timeSlot !== slotKey);
      }
      try {
        localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
        localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
      } catch (_) {}
    } catch (err) {
      console.warn('Delete affected appts notice:', err.message);
    }
    return slots;
  }

  async addAppointmentSlot(newKey, newLabel) {
    this.ensureConnected();
    let slots = await this.getAppointmentSlots();
    if (!slots.some(s => s.key === newKey)) {
      slots.push({ key: newKey, label: newLabel });
      slots.sort((a, b) => a.key.localeCompare(b.key));
      await this.saveAppointmentSlots(slots);
    }
    return slots;
  }

    // ================= 9. Weekly Appointments Schedule =================
  // Fixed recurring weekly template (not tied to specific calendar dates)
  async getAppointments(forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Fast in-memory cache check (valid for 30 minutes if not force-refresh)
    if (!forceRefresh && this._appointmentsCache && (now - this._appointmentsLastFetch < this.APPT_CACHE_TTL)) {
      return [...this._appointmentsCache];
    }

    // 2. Persistent IndexedDB & LocalStorage cache check (Zero Firestore reads)
    if (!forceRefresh) {
      let cached = null;
      try {
        cached = await idbCache.get('ascpt_cached_appointments');
      } catch (_) {}
      if (!cached) {
        try {
          const local = localStorage.getItem('ascpt_cached_appointments');
          if (local) cached = JSON.parse(local);
        } catch (_) {}
      }
      if (Array.isArray(cached) && cached.length > 0) {
        this._appointmentsCache = cached;
        this._appointmentsLastFetch = now;
        return [...cached];
      }
    }

    // 3. Query Firestore with Inflight Request Deduplication
    return this._runInflight('getAppointments_' + Boolean(forceRefresh), async () => {
      try {
        const snap = await getDocs(collection(firestoreDb, 'appointments'));
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this._appointmentsCache = list;
        this._appointmentsLastFetch = Date.now();
        try {
          await idbCache.set('ascpt_cached_appointments', list);
          await idbCache.set('ascpt_appointments_last_sync', String(Date.now()));
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(list));
          localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
        } catch (_) {}
        return [...list];
      } catch (e) {
        console.warn('getAppointments network error, using local fallback:', e.message);
        if (this._appointmentsCache) return [...this._appointmentsCache];
        try {
          let fallback = await idbCache.get('ascpt_cached_appointments');
          if (!fallback) {
            const local = localStorage.getItem('ascpt_cached_appointments');
            if (local) fallback = JSON.parse(local);
          }
          if (Array.isArray(fallback)) {
            this._appointmentsCache = fallback;
            this._appointmentsLastFetch = Date.now();
            return [...fallback];
          }
        } catch (_) {}
        return [];
      }
    });
  }

  // Real-time zero-cost sync for clinic appointments via meta/syncVersion trigger doc
  _dispatchAppointmentsChange(appointmentsList) {
    if (this._appointmentsListeners) {
      this._appointmentsListeners.forEach(cb => {
        try {
          if (typeof cb === 'function') cb(appointmentsList);
        } catch (cbErr) {
          console.warn('Appointments sync listener notice:', cbErr);
        }
      });
    }
  }

  async _handleAppointmentsSyncPulse(data) {
    const currentVersion = (data && typeof data.appointmentsVersion === 'number') ? data.appointmentsVersion : 0;

    // 1. Skip the writer's own echo (already patched synchronously in-memory)
    if (this._suppressNextOwnAppointmentsVersionEvent) {
      this._suppressNextOwnAppointmentsVersionEvent = false;
      this._lastSeenAppointmentsVersion = currentVersion;
      return;
    }

    if (!this._appointmentsPulseInitialized) {
      this._appointmentsPulseInitialized = true;
      let localVersion = null;
      try {
        const rawVer = localStorage.getItem('ascpt_appointments_cached_version');
        if (rawVer) localVersion = parseInt(rawVer, 10);
      } catch (_) {}

      this._lastSeenAppointmentsVersion = currentVersion;

      // If local version matches current remote version and cache exists, we are already synchronized! (0 reads)
      if (localVersion === currentVersion && Array.isArray(this._appointmentsCache) && this._appointmentsCache.length > 0) {
        return;
      }

      // If single sequential version difference (+1) while app was asleep, do a single doc delta-fetch (1 read)!
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1) {
        const action = data ? data.lastChangedAppointmentAction : null;
        const targetId = data ? data.lastChangedAppointmentId : null;
        if (targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(this._appointmentsCache)) {
          if (action === 'deleted') {
            this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
            this._appointmentsLastFetch = Date.now();
            try {
              localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
              localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
            } catch (_) {}
            this._dispatchAppointmentsChange([...this._appointmentsCache]);
            return;
          }
          try {
            const aSnap = await getDoc(doc(firestoreDb, 'appointments', targetId));
            if (aSnap.exists()) {
              const docData = { id: aSnap.id, ...aSnap.data() };
              const idx = this._appointmentsCache.findIndex(a => a.id === targetId);
              if (idx !== -1) {
                this._appointmentsCache[idx] = { ...this._appointmentsCache[idx], ...docData };
              } else {
                this._appointmentsCache.push(docData);
              }
              this._appointmentsLastFetch = Date.now();
              try {
                localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
                localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
              } catch (_) {}
              this._dispatchAppointmentsChange([...this._appointmentsCache]);
              return;
            }
          } catch (_) {}
        }
      }

      // If we already have appointments loaded from disk/cache, protect the local cache! (0 reads)
      if (Array.isArray(this._appointmentsCache) && this._appointmentsCache.length > 0) {
        if (localVersion === null) {
          try {
            await idbCache.set('ascpt_appointments_cached_version', currentVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
          } catch (_) {}
        }
        return;
      }

      // Try to populate from IndexedDB/localStorage first without touching network
      if (!this._appointmentsCache || this._appointmentsCache.length === 0) {
        try {
          const fromIdb = await idbCache.get('ascpt_cached_appointments');
          if (Array.isArray(fromIdb) && fromIdb.length > 0) {
            this._appointmentsCache = fromIdb;
            this._appointmentsLastFetch = Date.now();
            if (localVersion === null) {
              try {
                await idbCache.set('ascpt_appointments_cached_version', currentVersion);
                localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
              } catch (_) {}
            }
            return;
          }
        } catch (_) {}
      }

      // Only fall back to full collection refresh if local cache is genuinely empty AND someone is actively listening
      if ((!this._appointmentsCache || this._appointmentsCache.length === 0) && this._appointmentsListeners && this._appointmentsListeners.size > 0) {
        try {
          const list = await this.getAppointments(true);
          try {
            await idbCache.set('ascpt_appointments_cached_version', currentVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchAppointmentsChange(list);
        } catch (_) {}
      }
      return;
    }

    if (this._lastSeenAppointmentsVersion === currentVersion) {
      return;
    }

    const isSequential = (typeof this._lastSeenAppointmentsVersion === 'number' && currentVersion === this._lastSeenAppointmentsVersion + 1);
    const action = data ? data.lastChangedAppointmentAction : null;
    const targetId = data ? data.lastChangedAppointmentId : null;

    this._lastSeenAppointmentsVersion = currentVersion;

    // 2. Delta-fetch optimization: single-doc read (created/updated) or 0-read (deleted)
    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(this._appointmentsCache)) {
      if (action === 'deleted') {
        this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
        this._appointmentsLastFetch = Date.now();
        try {
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
          localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
        } catch (_) {}
        this._dispatchAppointmentsChange([...this._appointmentsCache]);
        return;
      }

      try {
        const aSnap = await getDoc(doc(firestoreDb, 'appointments', targetId));
        if (aSnap.exists()) {
          const docData = { id: aSnap.id, ...aSnap.data() };
          const idx = this._appointmentsCache.findIndex(a => a.id === targetId);
          if (idx !== -1) {
            this._appointmentsCache[idx] = { ...this._appointmentsCache[idx], ...docData };
          } else {
            this._appointmentsCache.push(docData);
          }
          this._appointmentsLastFetch = Date.now();
          try {
            localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
            localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
          } catch (_) {}
          this._dispatchAppointmentsChange([...this._appointmentsCache]);
          return;
        } else {
          this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
          this._appointmentsLastFetch = Date.now();
          try {
            localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
            localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
          } catch (_) {}
          this._dispatchAppointmentsChange([...this._appointmentsCache]);
          return;
        }
      } catch (docErr) {
        console.warn('subscribeToAppointments delta-fetch single doc notice, falling back to full refresh:', docErr);
      }
    }

    // 3. Gap fallback: version jump > 1 or missing cache AND someone is actively listening
    if (this._appointmentsListeners && this._appointmentsListeners.size > 0) {
      try {
        const list = await this.getAppointments(true);
        this._dispatchAppointmentsChange(list);
      } catch (err) {
        console.warn('subscribeToAppointments refetch notice:', err);
      }
    }
  }

  subscribeToAppointments(callback) {
    if (!this.isCloud) return () => {};
    if (!this._appointmentsListeners) {
      this._appointmentsListeners = new Set();
    }
    if (typeof callback === 'function') {
      this._appointmentsListeners.add(callback);
    }

    // On first attach, load from cache if available (Zero Firestore reads)
    this.getAppointments(false)
      .then((list) => {
        if (typeof callback === 'function') callback(list);
      })
      .catch((err) => {
        console.warn('subscribeToAppointments initial fetch notice:', err);
      });

    this._ensureSyncBusStarted();

    return () => {
      if (this._appointmentsListeners) {
        this._appointmentsListeners.delete(callback);
      }
      this._maybeStopSyncBus();
    };
  }

  async addAppointment(apptData) {
    this.ensureConnected();
    const ref = doc(collection(firestoreDb, 'appointments'));
    const payload = {
      ...apptData,
      id: ref.id,
      createdAt: new Date().toISOString()
    };
    if (payload.doctorName) payload.doctorName = formatDoctorName(payload.doctorName);
    if (payload.doctor) payload.doctor = formatDoctorName(payload.doctor);
    await setDoc(ref, payload);
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentId: ref.id,
        lastChangedAppointmentAction: 'created'
      }, { merge: true });
      if (typeof this._lastSeenAppointmentsVersion === 'number') {
        this._lastSeenAppointmentsVersion++;
        try { localStorage.setItem('ascpt_appointments_cached_version', String(this._lastSeenAppointmentsVersion)); } catch (_) {}
      }
    } catch (verErr) {
      console.warn('Failed to increment appointmentsVersion:', verErr);
    }

    // Update in-memory cache and localStorage synchronously
    if (!this._appointmentsCache) {
      this._appointmentsCache = [];
    }
    this._appointmentsCache.push(payload);
    this._appointmentsLastFetch = Date.now();
    try {
      idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
      idbCache.set('ascpt_appointments_last_sync', String(Date.now()));
      localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
      localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
    } catch (_) {}
    return payload;
  }

  async updateAppointment(apptId, updates) {
    this.ensureConnected();
    const ref = doc(firestoreDb, 'appointments', apptId);
    const payload = {
      ...updates,
      updatedAt: new Date().toISOString()
    };
    if (payload.doctorName) payload.doctorName = formatDoctorName(payload.doctorName);
    if (payload.doctor) payload.doctor = formatDoctorName(payload.doctor);
    await updateDoc(ref, payload);
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentId: apptId,
        lastChangedAppointmentAction: 'updated'
      }, { merge: true });
    } catch (verErr) {
      console.warn('Failed to increment appointmentsVersion:', verErr);
    }

    // Update in-memory cache and localStorage synchronously
    if (this._appointmentsCache) {
      const idx = this._appointmentsCache.findIndex(a => a.id === apptId);
      if (idx !== -1) {
        this._appointmentsCache[idx] = { ...this._appointmentsCache[idx], ...payload };
      }
    }
    this._appointmentsLastFetch = Date.now();
    try {
      if (this._appointmentsCache) {
        idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
        idbCache.set('ascpt_appointments_last_sync', String(Date.now()));
        localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
        localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
      }
    } catch (_) {}
    return { id: apptId, ...payload };
  }

  async updateAppointmentStatus(apptId, status, meta = {}) {
    return await this.updateAppointment(apptId, {
      status,
      ...meta,
      statusUpdatedAt: new Date().toISOString()
    });
  }

  async deleteAppointment(apptId) {
    this.ensureConnected();
    await deleteDoc(doc(firestoreDb, 'appointments', apptId));
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentId: apptId,
        lastChangedAppointmentAction: 'deleted'
      }, { merge: true });
    } catch (verErr) {
      console.warn('Failed to increment appointmentsVersion:', verErr);
    }

    // Update in-memory cache and localStorage synchronously
    if (this._appointmentsCache) {
      this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== apptId);
    }
    this._appointmentsLastFetch = Date.now();
    try {
      localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
      localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
    } catch (_) {}
  }

  // ================= 9.1 Shift Overrides (Temporary Doctor Coverage) =================
  async getShiftOverrides(dateStr = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    if (dateStr) {
      if (!this._shiftOverridesByDateCache) this._shiftOverridesByDateCache = new Map();
      const cached = this._shiftOverridesByDateCache.get(dateStr);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      if (!forceRefresh) {
        try {
          const local = await idbCache.get('ascpt_shift_overrides_date_' + dateStr);
          if (Array.isArray(local)) {
            this._shiftOverridesByDateCache.set(dateStr, { data: local, time: now });
            return [...local];
          }
        } catch (_) {}
      }

      if (!forceRefresh && this._shiftOverridesCache && (now - this._shiftOverridesLastFetch < this.CACHE_TTL)) {
        const filtered = this._shiftOverridesCache.filter((o) => o.date === dateStr);
        this._shiftOverridesByDateCache.set(dateStr, { data: filtered, time: now });
        return [...filtered];
      }

      try {
        const q = query(
          collection(firestoreDb, 'shift_overrides'),
          where('date', '==', dateStr)
        );
        const snap = await getDocs(q);
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this._shiftOverridesByDateCache.set(dateStr, { data: list, time: now });
        if (this._shiftOverridesCache) {
          const others = this._shiftOverridesCache.filter((o) => o.date !== dateStr);
          this._shiftOverridesCache = [...others, ...list];
        }
        await idbCache.set('ascpt_shift_overrides_date_' + dateStr, list);
        return [...list];
      } catch (err) {
        if (cached) return [...cached.data];
        console.warn('getShiftOverrides targeted query notice:', err.message);
        return [];
      }
    }

    if (!forceRefresh) {
      try {
        const local = await idbCache.get('ascpt_cached_shift_overrides');
        if (Array.isArray(local)) {
          this._shiftOverridesCache = local;
          this._shiftOverridesLastFetch = now;
          return [...local];
        }
      } catch (_) {}
    }

    if (!forceRefresh && this._shiftOverridesCache && (now - this._shiftOverridesLastFetch < this.CACHE_TTL)) {
      return [...this._shiftOverridesCache];
    }

    try {
      const snap = await getDocs(collection(firestoreDb, 'shift_overrides'));
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      this._shiftOverridesCache = all;
      this._shiftOverridesLastFetch = now;
      await idbCache.set('ascpt_cached_shift_overrides', all);
      return all;
    } catch (err) {
      if (this._shiftOverridesCache) return [...this._shiftOverridesCache];
      console.warn('getShiftOverrides notice:', err.message);
      return [];
    }
  }

  async addShiftOverride(overrideData) {
    this.ensureConnected();
    const docId = `${overrideData.doctorUid}_${overrideData.date}`;
    const ref = doc(firestoreDb, 'shift_overrides', docId);
    const payload = {
      ...overrideData,
      id: docId,
      createdAt: new Date().toISOString()
    };
    if (payload.doctorName) payload.doctorName = formatDoctorName(payload.doctorName);
    await setDoc(ref, payload);
    try {
      this._suppressNextOwnShiftOverridesVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        shiftOverridesVersion: increment(1),
        lastChangedShiftOverrideId: docId,
        lastChangedShiftOverrideAction: 'created',
        lastChangedShiftOverrideDate: payload.date,
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (verErr) {
      this._suppressNextOwnShiftOverridesVersionEvent = false;
      console.warn('Failed to increment shiftOverridesVersion:', verErr);
    }
    if (this._shiftOverridesCache) {
      const idx = this._shiftOverridesCache.findIndex(o => o.id === docId);
      if (idx !== -1) {
        this._shiftOverridesCache[idx] = payload;
      } else {
        this._shiftOverridesCache.push(payload);
      }
      this._shiftOverridesLastFetch = Date.now();
      try { await idbCache.set('ascpt_cached_shift_overrides', this._shiftOverridesCache); } catch (_) {}
    }
    if (this._shiftOverridesByDateCache?.has(payload.date)) {
      const next = this._shiftOverridesCache
        ? this._shiftOverridesCache.filter(o => o.date === payload.date)
        : [payload];
      this._shiftOverridesByDateCache.set(payload.date, { data: next, time: Date.now() });
      try { await idbCache.set('ascpt_shift_overrides_date_' + payload.date, next); } catch (_) {}
    }
    return payload;
  }

  async deleteShiftOverride(overrideId, overrideDate = null) {
    this.ensureConnected();
    const existing = this._shiftOverridesCache?.find(o => o.id === overrideId) || null;
    const changedDate = existing?.date || overrideDate || null;
    await deleteDoc(doc(firestoreDb, 'shift_overrides', overrideId));
    try {
      this._suppressNextOwnShiftOverridesVersionEvent = true;
      await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        shiftOverridesVersion: increment(1),
        lastChangedShiftOverrideId: overrideId,
        lastChangedShiftOverrideAction: 'deleted',
        lastChangedShiftOverrideDate: changedDate,
        lastSyncTimestamp: new Date().toISOString()
      }, { merge: true });
    } catch (verErr) {
      this._suppressNextOwnShiftOverridesVersionEvent = false;
      console.warn('Failed to increment shiftOverridesVersion:', verErr);
    }
    if (this._shiftOverridesCache) {
      this._shiftOverridesCache = this._shiftOverridesCache.filter(o => o.id !== overrideId);
      this._shiftOverridesLastFetch = Date.now();
      try { await idbCache.set('ascpt_cached_shift_overrides', this._shiftOverridesCache); } catch (_) {}
    }
    if (changedDate && this._shiftOverridesByDateCache?.has(changedDate)) {
      const next = this._shiftOverridesByDateCache.get(changedDate).data.filter(o => o.id !== overrideId);
      this._shiftOverridesByDateCache.set(changedDate, { data: next, time: Date.now() });
      try { await idbCache.set('ascpt_shift_overrides_date_' + changedDate, next); } catch (_) {}
    }
  }

  // ================= 8. Backup & Restore =================
  // NOTE: `users` and `audit_logs` are intentionally excluded from backups.
  // Staff accounts must only ever be created/changed through the vetted
  // admin API (api/admin/users.js), never by restoring arbitrary JSON, and
  // restoring old audit entries would corrupt the audit trail's true
  // chronological order.
  async createFullBackup() {
    this.ensureConnected();

    // Full backup must not use the UI-scoped insurance getters because both
    // claims and settlements intentionally cap the default "all" query at 100.
    // Read the authoritative collections directly so every record is exported.
    const [
      patients,
      sessions,
      expenses,
      appointments,
      insuranceLetters,
      insuranceClaimsSnap,
      insuranceSettlementsSnap
    ] = await Promise.all([
      this.getPatients(),
      this.getSessions(),
      this.getExpenses(),
      this.getAppointments(),
      this.getInsuranceLetters(),
      getDocs(collection(firestoreDb, 'insurance_claims')),
      getDocs(collection(firestoreDb, 'insurance_settlements'))
    ]);

    const insuranceClaims = insuranceClaimsSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    insuranceClaims.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const insuranceSettlements = insuranceSettlementsSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    insuranceSettlements.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const clinicalOptionsSnap = await getDocs(collection(firestoreDb, 'clinical_options'));
    const clinicalOptions = {};
    clinicalOptionsSnap.forEach((d) => { clinicalOptions[d.id] = d.data(); });

    const insuranceSnap = await getDocs(collection(firestoreDb, 'insurance_companies'));
    const insuranceCompanies = {};
    insuranceSnap.forEach((d) => { insuranceCompanies[d.id] = d.data(); });

    return {
      backupVersion: 2,
      clinicName: CLINIC_CONFIG?.brandName || CLINIC_CONFIG?.abbreviation || 'عيادة',
      timestamp: new Date().toISOString(),
      counts: {
        patients: patients.length,
        sessions: sessions.length,
        expenses: expenses.length,
        appointments: appointments.length,
        insuranceLetters: insuranceLetters.length,
        insuranceClaims: insuranceClaims.length,
        insuranceSettlements: insuranceSettlements.length
      },
      patients,
      sessions,
      expenses,
      appointments,
      insuranceLetters,
      insuranceClaims,
      insuranceSettlements,
      clinicalOptions,
      insuranceCompanies
    };
  }

  async restoreFromBackup(data) {
    this.ensureConnected();
    if (!data || typeof data !== 'object') {
      throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف.');
    }

    const restoreCollection = async (collectionName, items, { createOnly = false } = {}) => {
      if (!Array.isArray(items) || items.length === 0) return;

      // Some collections are intentionally immutable after creation.
      // For those collections, a restore must recreate missing documents but
      // must never turn an existing document into an update operation.
      let existingIds = null;
      if (createOnly) {
        const existingSnap = await getDocs(collection(firestoreDb, collectionName));
        existingIds = new Set(existingSnap.docs.map((d) => d.id));
      }

      let batch = writeBatch(firestoreDb);
      let opsInBatch = 0;
      try {
        for (const item of items) {
          if (!item || !item.id) continue; // skip malformed entries defensively

          if (createOnly && existingIds.has(item.id)) {
            continue;
          }

          batch.set(doc(firestoreDb, collectionName, item.id), item, { merge: true });
          opsInBatch++;

          if (opsInBatch >= 450) { // stay safely under Firestore's 500-op batch limit
            await batch.commit();
            batch = writeBatch(firestoreDb);
            opsInBatch = 0;
          }
        }

        if (opsInBatch > 0) {
          await batch.commit();
        }
      } catch (err) {
        console.error(`Restore failed for collection ${collectionName}:`, err);
        throw new Error(`فشل استعادة ${collectionName}: ${err?.message || err}`);
      }
    };

    await restoreCollection('patients', data.patients);
    await restoreCollection('sessions', data.sessions);
    await restoreCollection('expenses', data.expenses);
    await restoreCollection('appointments', data.appointments);
    await restoreCollection('insurance_letters', data.insuranceLetters, { createOnly: true });
    await restoreCollection('insurance_claims', data.insuranceClaims);
    await restoreCollection('insurance_settlements', data.insuranceSettlements);

    if (data.clinicalOptions && typeof data.clinicalOptions === 'object') {
      for (const [category, value] of Object.entries(data.clinicalOptions)) {
        await setDoc(doc(firestoreDb, 'clinical_options', category), value, { merge: true });
      }
    }

    if (data.insuranceCompanies && typeof data.insuranceCompanies === 'object') {
      for (const [type, value] of Object.entries(data.insuranceCompanies)) {
        await setDoc(doc(firestoreDb, 'insurance_companies', type), value, { merge: true });
      }
    }

    // Force a fresh read next time options/companies are needed, since the
    // in-memory caches may now be stale relative to what was just restored.
    this.invalidateAllCaches();
    this.clinicalOptionsCache = null;
    this.insuranceCompaniesCache = null;
    this._optionsLoaded = false;
    await this.syncAndSeedCloudOptions(true);
  }

  // ================= 11. Patient Medical Imaging & Lab Reports (v1.4.81) =================
  async getPatientImages(patientId) {
    this.ensureConnected();
    if (!patientId) return [];
    try {
      const imageMap = new Map();

      // 1. Primary: Fetch from dedicated Subcollection 'patients/{patientId}/images'
      try {
        const snap = await getDocs(collection(firestoreDb, 'patients', patientId, 'images'));
        snap.docs.forEach((d) => {
          imageMap.set(d.id, { id: d.id, ...d.data() });
        });
      } catch (subErr) {
        console.warn('Subcollection images fetch notice:', subErr.message);
      }

      // 2. Legacy fallback: Read from parent patient document (imagingFiles or clinicalSheet.images)
      try {
        const cachedP = (this._patientsCache || []).find(p => p.id === patientId);
        let pData = cachedP;
        if (!pData) {
          const pSnap = await getDoc(doc(firestoreDb, 'patients', patientId));
          if (pSnap.exists()) pData = pSnap.data();
        }
        if (pData) {
          if (Array.isArray(pData.imagingFiles)) {
            pData.imagingFiles.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) {
                imageMap.set(img.id, img);
              }
            });
          }
          if (pData.clinicalSheet && Array.isArray(pData.clinicalSheet.images)) {
            pData.clinicalSheet.images.forEach((img) => {
              if (img && img.id && !imageMap.has(img.id)) {
                imageMap.set(img.id, img);
              }
            });
          }
        }
      } catch (docErr) {
        console.warn('Patient document imagingFiles fetch notice:', docErr.message);
      }

      return Array.from(imageMap.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } catch (err) {
      console.error('getPatientImages error:', err);
      return [];
    }
  }

  async addPatientImage(patientId, imageData) {
    this.ensureConnected();
    if (!patientId) throw new Error('patientId is required');

    const imageId = 'img_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
    const payload = {
      id: imageId,
      patientId,
      title: imageData.title || 'أشعة / تحليل',
      category: imageData.category || 'other',
      notes: imageData.notes || '',
      dataUrl: imageData.dataUrl,
      createdAt: new Date().toISOString(),
      createdBy: imageData.createdBy || '',
      createdByUid: imageData.createdByUid || ''
    };

    // 1. Primary: Save directly to subcollection 'patients/{patientId}/images/{imageId}'
    // This perfectly matches Firestore Security Rule: match /images/{imageId} { allow read, write: if isUserActive(); }
    // and completely prevents hitting the 1MB Firestore document limit on the main patient record!
    try {
      const imgDocRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      await setDoc(imgDocRef, payload);
      return payload;
    } catch (err) {
      console.warn('Subcollection image write notice, attempting fallback to document array:', err.message);
      // 2. Fallback: If subcollection write fails, try updating patient document directly
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const currentList = Array.isArray(pSnap.data().imagingFiles) ? pSnap.data().imagingFiles : [];
          const updatedList = [payload, ...currentList].slice(0, 20);
          await updateDoc(pRef, {
            imagingFiles: updatedList,
            lastUpdatedAt: new Date().toISOString(),
            lastUpdatedBy: imageData.createdBy || 'طاقم المركز'
          });
          return payload;
        }
      } catch (fallbackErr) {
        console.error('addPatientImage fallback error:', fallbackErr);
      }
      throw err;
    }
  }

  async updatePatientImage(patientId, imageId, updates) {
    this.ensureConnected();
    if (!patientId || !imageId || !updates) return false;

    let updated = false;

    // 1. Try updating in subcollection 'patients/{patientId}/images/{imageId}'
    try {
      const imgRef = doc(firestoreDb, 'patients', patientId, 'images', imageId);
      const imgSnap = await getDoc(imgRef);
      if (imgSnap.exists()) {
        await updateDoc(imgRef, {
          ...updates,
          lastUpdatedAt: new Date().toISOString()
        });
        updated = true;
      }
    } catch (subErr) {
      console.warn('Subcollection image update notice:', subErr.message);
    }

    // 2. Also check / update in parent patient document imagingFiles (for legacy records)
    try {
      const pRef = doc(firestoreDb, 'patients', patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        const pData = pSnap.data();
        if (Array.isArray(pData.imagingFiles)) {
          const list = [...pData.imagingFiles];
          const idx = list.findIndex((img) => img.id === imageId);
          if (idx !== -1) {
            list[idx] = { ...list[idx], ...updates, lastUpdatedAt: new Date().toISOString() };
            await updateDoc(pRef, { imagingFiles: list, lastUpdatedAt: new Date().toISOString() });
            updated = true;
          }
        }
      }
    } catch (docErr) {
      console.warn('Patient document imagingFiles update notice:', docErr.message);
    }

    return updated;
  }

  async deletePatientImage(patientId, imageId) {
    this.ensureConnected();
    if (!patientId || !imageId) return;

    try {
      // 1. Delete from subcollection
      try {
        await deleteDoc(doc(firestoreDb, 'patients', patientId, 'images', imageId));
      } catch (subErr) {
        console.warn('Subcollection image delete notice:', subErr.message);
      }

      // 2. Also remove from patient document imagingFiles if it was saved there (legacy cleanup)
      try {
        const pRef = doc(firestoreDb, 'patients', patientId);
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          const currentList = Array.isArray(pSnap.data().imagingFiles) ? pSnap.data().imagingFiles : [];
          if (currentList.some((img) => img.id === imageId)) {
            const updatedList = currentList.filter((img) => img.id !== imageId);
            await updateDoc(pRef, {
              imagingFiles: updatedList,
              lastUpdatedAt: new Date().toISOString()
            });
          }
        }
      } catch (docErr) {
        console.warn('Patient document imagingFiles delete notice:', docErr.message);
      }
    } catch (err) {
      console.error('deletePatientImage error:', err);
      throw err;
    }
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
