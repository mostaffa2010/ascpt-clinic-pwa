// ========================================================
// ASCPT - Database Patients Management & Sync Module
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
import { idbCache, cleanFirestoreData } from './db.js';
import { formatDoctorName } from './utils.js';

export class DbPatientsManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get PATIENTS_CACHE_TTL() {
    return this.db.PATIENTS_CACHE_TTL;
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

  get _patientsCache() {
    return this.db._patientsCache;
  }
  set _patientsCache(val) {
    this.db._patientsCache = val;
  }

  get _patientsLastFetch() {
    return this.db._patientsLastFetch;
  }
  set _patientsLastFetch(val) {
    this.db._patientsLastFetch = val;
  }

  get _remotePatientsCount() {
    return this.db._remotePatientsCount;
  }
  set _remotePatientsCount(val) {
    this.db._remotePatientsCount = val;
  }

  get _patientsListeners() {
    return this.db._patientsListeners;
  }
  set _patientsListeners(val) {
    this.db._patientsListeners = val;
  }

  get _patientsPulseInitialized() {
    return this.db._patientsPulseInitialized;
  }
  set _patientsPulseInitialized(val) {
    this.db._patientsPulseInitialized = val;
  }

  get _lastSeenPatientsVersion() {
    return this.db._lastSeenPatientsVersion;
  }
  set _lastSeenPatientsVersion(val) {
    this.db._lastSeenPatientsVersion = val;
  }

  get _suppressNextOwnPatientsVersionEvent() {
    return this.db._suppressNextOwnPatientsVersionEvent;
  }
  set _suppressNextOwnPatientsVersionEvent(val) {
    this.db._suppressNextOwnPatientsVersionEvent = val;
  }

  get clinicalOptionsCache() {
    return this.db.clinicalOptionsCache;
  }
  set clinicalOptionsCache(val) {
    this.db.clinicalOptionsCache = val;
  }

  get insuranceCompaniesCache() {
    return this.db.insuranceCompaniesCache;
  }
  set insuranceCompaniesCache(val) {
    this.db.insuranceCompaniesCache = val;
  }

  addClinicalOption(category, item) {
    return this.db.addClinicalOption(category, item);
  }

  addInsuranceCompany(contractType, name) {
    return this.db.addInsuranceCompany(contractType, name);
  }

  saveSession(sessionData, currentUser) {
    return this.db.saveSession(sessionData, currentUser);
  }

  logAudit(actionType, description, user) {
    return this.db.logAudit(actionType, description, user);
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

  // Local cache bookkeeping for a saved patient (memory + IndexedDB).
  // Shared by online save and offline-queue paths so lists update instantly.
  _applySavedPatientToCaches(patientId, dataToSave) {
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
  }

  _removePatientFromCaches(patientId) {
    if (this._patientsCache) {
      this._patientsCache = this._patientsCache.filter(p => p.id !== patientId);
      this._patientsLastFetch = Date.now();
      try {
        idbCache.set('ascpt_cached_patients', this._patientsCache);
        idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
      } catch (_) {}
    }
  }

  async savePatient(patientData, currentUser) {
    this.ensureConnected();
    const isEdit = Boolean(patientData.id);
    const patientId = patientData.id || doc(collection(firestoreDb, 'patients')).id;

    const rawDataToSave = {
      ...patientData,
      id: patientId,
      lastUpdatedAt: new Date().toISOString(),
      lastUpdatedBy: currentUser?.name || 'طاقم المركز'
    };

    if (rawDataToSave.doctor) rawDataToSave.doctor = formatDoctorName(rawDataToSave.doctor);
    if (rawDataToSave.examiningDoctor) rawDataToSave.examiningDoctor = formatDoctorName(rawDataToSave.examiningDoctor);
    if (rawDataToSave.lastTreatingDoctor) rawDataToSave.lastTreatingDoctor = formatDoctorName(rawDataToSave.lastTreatingDoctor);

    if (!isEdit) {
      rawDataToSave.createdAt = new Date().toISOString();
      rawDataToSave.createdBy = currentUser?.name || 'استقبال المركز';
    }

    const dataToSave = cleanFirestoreData(rawDataToSave);

    try {
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'patients', patientId), dataToSave, { merge: true }), 2500, 2500);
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
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true }), 3000);
        if (typeof this._lastSeenPatientsVersion === 'number') {
          this._lastSeenPatientsVersion++;
          try { idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment patientsVersion:', verErr);
      }

      // Update in-memory cache and sessionStorage in place (0 additional reads)
      this._applySavedPatientToCaches(patientId, dataToSave);

      return { status: isEdit ? 'updated' : 'created', id: patientId };
    } catch (err) {
      // Offline safety net (phase 2: reception): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'patient-save', docId: patientId, input: patientData, userName: currentUser?.name || '' });
          this._applySavedPatientToCaches(patientId, { ...dataToSave });
          return { status: isEdit ? 'updated' : 'created', id: patientId, _queuedOffline: true };
        } catch (_) {}
      }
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
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          patientsVersion: increment(1),
          patientsCount: increment(-1),
          lastChangedPatientId: patientId,
          lastChangedPatientAction: 'deleted',
          recentChangedPatients: arrayUnion({
            id: patientId,
            action: 'deleted',
            ts: Date.now()
          })
        }, { merge: true }), 3000);
        if (typeof this._lastSeenPatientsVersion === 'number') {
          this._lastSeenPatientsVersion++;
          try { idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment patientsVersion:', verErr);
      }
      if (this._patientsCache) {
        this._removePatientFromCaches(patientId);
      }
      return true;
    } catch (err) {
      // Offline safety net: queue the delete, hide locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'patient-delete', docId: patientId, input: {}, userName: '' });
          this._removePatientFromCaches(patientId);
          return { deleted: true, id: patientId, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore deletePatient error:', err);
      throw new Error('فشل حذف ملف المريض من قاعدة البيانات.');
    }
  }

}
