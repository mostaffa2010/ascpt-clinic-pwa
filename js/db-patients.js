// ========================================================
// ASCPT - Database Patients Module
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
  limit,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { withOfflineStallGuard, shouldQueueOffline, enqueueOp, isOfflineNow, peekOfflineQueue, removeOfflineOp } from './offline-queue.js';
import { cleanFirestoreData, idbCache } from './db.js';
import { cleanDoctorName, formatDoctorName, normalizeArabic } from './utils.js';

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

  // ================= 1. Patients Management =================
  // Targeted Single-Patient Fetch (Zero-Cost for Doctor Dashboard / Sheet)
  async getPatient(patientId) {
    if (!patientId) return null;
    this.ensureConnected();

    // 1. Check in-memory cache first (0 reads)
    if (this._patientsCache && Array.isArray(this._patientsCache)) {
      const found = this._patientsCache.find(p => p.id === patientId || String(p.id) === String(patientId));
      if (found) return { ...found };
    }

    // 2. Check IndexedDB persistent cache (0 reads)
    try {
      const cached = await idbCache.get('ascpt_cached_patients');
      if (Array.isArray(cached)) {
        const found = cached.find(p => p.id === patientId || String(p.id) === String(patientId));
        if (found) return { ...found };
      }
    } catch (_) {}

    // 3. Targeted 1-doc read from Firestore
    try {
      const snap = await getDoc(doc(firestoreDb, 'patients', String(patientId)));
      if (snap.exists()) {
        const data = { ...snap.data(), id: snap.id };
        if (this._patientsCache && Array.isArray(this._patientsCache)) {
          const idx = this._patientsCache.findIndex(p => p.id === data.id);
          if (idx === -1) this._patientsCache.unshift(data);
          else this._patientsCache[idx] = data;
        }
        return data;
      }
    } catch (err) {
      console.warn('getPatient targeted fetch notice:', err.message);
    }
    return null;
  }

  // Zero-Cost Local Harvesting: Extracts insurance companies & clinical options directly from loaded patients in memory
  _harvestOptionsFromPatients(patientsList) {
    if (!Array.isArray(patientsList) || patientsList.length === 0) return;
    try {
      let insChanged = false;
      let optChanged = false;
      for (const p of patientsList) {
        const cName = (p.insuranceCompany || p.insuranceName || '').trim();
        if (cName && cName !== 'نقدي' && cName !== 'تعاقد نقدي') {
          const cType = p.contractType === 'indirect' ? 'indirect' : 'direct';
          if (!Array.isArray(this.insuranceCompaniesCache[cType])) {
            this.insuranceCompaniesCache[cType] = [];
          }
          const exists = this.insuranceCompaniesCache[cType].some(existing => normalizeArabic(existing) === normalizeArabic(cName));
          if (!exists) {
            this.insuranceCompaniesCache[cType].push(cName);
            insChanged = true;
          }
        }
        const sheet = p.clinicalSheet;
        if (sheet) {
          ['modalities', 'procedures', 'exercises'].forEach(cat => {
            if (Array.isArray(sheet[cat])) {
              sheet[cat].forEach(val => {
                const v = (val || '').trim();
                if (v && !this.clinicalOptionsCache[cat].includes(v)) {
                  this.clinicalOptionsCache[cat].push(v);
                  optChanged = true;
                }
              });
            }
          });
        }
      }
      if (insChanged) {
        try { localStorage.setItem('ascpt_cached_insurance_companies', JSON.stringify(this.insuranceCompaniesCache)); } catch (_) {}
      }
      if (optChanged) {
        try { localStorage.setItem('ascpt_cached_clinical_options', JSON.stringify(this.clinicalOptionsCache)); } catch (_) {}
      }
    } catch (_) {}
  }

  async getPatients(forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Check in-memory cache first (Zero Firestore reads)
    if (!forceRefresh && this._patientsCache && this._patientsCache.length > 0 && (now - this._patientsLastFetch < this.PATIENTS_CACHE_TTL)) {
      return [...this._patientsCache];
    }

    // 2. Check IndexedDB persistent cache (Unlimited size, Zero Firestore reads across reloads/tabs!)
    if (!forceRefresh) {
      try {
        const cached = await idbCache.get('ascpt_cached_patients');
        if (Array.isArray(cached) && cached.length > 0) {
          // Verify cached list is not truncated compared to known remote count
          const expectedCount = this._remotePatientsCount || 0;
          if (!expectedCount || cached.length >= expectedCount) {
            this._patientsCache = cached;
            this._patientsLastFetch = now;
            this._harvestOptionsFromPatients(cached);
            return [...this._patientsCache];
          }
        }
      } catch (_) {}
    }

    // 3. Query Firestore with Inflight Request Deduplication
    // Offline fast-lane: serve any cached snapshot immediately (even stale/partial) so UI never stalls.
    if (isOfflineNow()) {
      if (this._patientsCache) return [...this._patientsCache];
      try {
        const off = await idbCache.get('ascpt_cached_patients');
        if (Array.isArray(off)) {
          this._patientsCache = off;
          this._patientsLastFetch = now;
          return [...off];
        }
      } catch (_) {}
    }
    return this._runInflight('getPatients_' + Boolean(forceRefresh), async () => {
      try {
        // Fetch ALL patients without artificial limit so no older patient is ever hidden (replaces legacy this._remotePatientsCount > 500 cap)
        const snap = await getDocs(collection(firestoreDb, 'patients'));
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        // Sort in-memory by createdAt or lastUpdatedAt descending
        list.sort((a, b) => {
          const tA = a.createdAt || a.lastUpdatedAt || '';
          const tB = b.createdAt || b.lastUpdatedAt || '';
          return tB.localeCompare(tA);
        });
        this._patientsCache = list;
        this._patientsLastFetch = Date.now();
        this._remotePatientsCount = list.length;
        this._harvestOptionsFromPatients(list);

        try {
          await idbCache.set('ascpt_cached_patients', list);
          await idbCache.set('ascpt_patients_last_sync', new Date().toISOString());
          if (typeof this._lastSeenPatientsVersion === 'number') {
            await idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion);
          }
        } catch (_) {}

        return [...list];
      } catch (err) {
        if (this._patientsCache) return [...this._patientsCache];
        try {
          const fallback = await idbCache.get('ascpt_cached_patients');
          if (Array.isArray(fallback)) {
            this._patientsCache = fallback;
            return [...fallback];
          }
        } catch (_) {}
        console.error('Firestore getPatients error:', err);
        return [];
      }
    });
  }

  /**
   * Returns total count of patients in the clinic (from SyncBus metadata or full cache).
   */
  async getRemotePatientsCount() {
    if (typeof this._remotePatientsCount === 'number' && this._remotePatientsCount > 0) {
      return this._remotePatientsCount;
    }
    if (Array.isArray(this._patientsCache)) {
      return this._patientsCache.length;
    }
    return 0;
  }

  /**
   * Targeted Cloud Search for patients older than the initial 400-patient window.
   * Only called on-demand when a local search yields 0 matches (1–5 reads max).
   */
  async searchPatientInCloud(searchTerm) {
    if (!searchTerm || typeof searchTerm !== 'string') return [];
    const trimmed = searchTerm.trim();
    if (trimmed.length < 2) return [];
    this.ensureConnected();

    const foundMap = new Map();

    // 1. If search looks like a phone number (digits), query by phone
    const digitsOnly = trimmed.replace(/\s+/g, '');
    if (/^\d{4,}$/.test(digitsOnly)) {
      try {
        const phoneSnap = await getDocs(query(
          collection(firestoreDb, 'patients'),
          where('phone', '>=', digitsOnly),
          where('phone', '<=', digitsOnly + '\uf8ff'),
          limit(10)
        ));
        phoneSnap.docs.forEach(d => foundMap.set(d.id, { ...d.data(), id: d.id }));
      } catch (_) {}
    } else {
      // Exact phone or name prefix fallback
      try {
        const exactPhoneSnap = await getDocs(query(collection(firestoreDb, 'patients'), where('phone', '==', trimmed), limit(5)));
        exactPhoneSnap.docs.forEach(d => foundMap.set(d.id, { ...d.data(), id: d.id }));
      } catch (_) {}

      if (foundMap.size === 0 && (trimmed.startsWith('0') || /^\d+$/.test(trimmed))) {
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

    // Hydrate in-memory cache from IndexedDB first if empty so startup & live delta sync always work
    if (!Array.isArray(this._patientsCache) || this._patientsCache.length === 0) {
      try {
        const fromIdb = await idbCache.get('ascpt_cached_patients');
        if (Array.isArray(fromIdb) && fromIdb.length > 0) {
          this._patientsCache = fromIdb;
          this._patientsLastFetch = Date.now();
          this._harvestOptionsFromPatients(fromIdb);
        }
      } catch (_) {}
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
      // Works for 'created', 'updated' (including clinicalSheet edits where count stays equal!), and 'deleted'.
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1 && Array.isArray(this._patientsCache) && this._patientsCache.length > 0) {
        const action = data ? data.lastChangedPatientAction : null;
        const targetId = data ? data.lastChangedPatientId : null;
        if (targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
          if (action === 'deleted') {
            this._patientsCache = this._patientsCache.filter(p => p.id !== targetId);
            this._patientsLastFetch = Date.now();
            try {
              await idbCache.set('ascpt_cached_patients', this._patientsCache);
              await idbCache.set('ascpt_patients_cached_version', currentVersion);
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
                await idbCache.set('ascpt_cached_patients', this._patientsCache);
                await idbCache.set('ascpt_patients_cached_version', currentVersion);
              } catch (_) {}
              this._dispatchPatientsChange([...this._patientsCache]);
              return;
            }
          } catch (_) {}
        }
      }

      // Missed small batch of updates while asleep? (e.g. 2 to 10 patients added/updated/deleted)
      if (Array.isArray(data?.recentChangedPatients) && typeof localVersion === 'number' && currentVersion > localVersion && currentVersion <= localVersion + 10 && Array.isArray(this._patientsCache) && this._patientsCache.length > 0) {
        try {
          const versionJump = currentVersion - localVersion;
          const recentList = data.recentChangedPatients.slice(-Math.max(versionJump, 10));
          const dedupedById = new Map();
          recentList.forEach(item => {
            if (item && item.id) dedupedById.set(item.id, item);
          });
          if (dedupedById.size > 0 && dedupedById.size <= 10) {
            const toDeleteIds = [];
            const toFetchIds = [];
            for (const [id, item] of dedupedById.entries()) {
              if (item.action === 'deleted') toDeleteIds.push(id);
              else toFetchIds.push(id);
            }
            let anyChanged = false;
            if (toDeleteIds.length > 0) {
              this._patientsCache = this._patientsCache.filter(p => !toDeleteIds.includes(p.id));
              anyChanged = true;
            }
            if (toFetchIds.length > 0) {
              const fetchedSnaps = await Promise.all(toFetchIds.map(id => getDoc(doc(firestoreDb, 'patients', id))));
              for (const s of fetchedSnaps) {
                if (s.exists()) {
                  const docData = { id: s.id, ...s.data() };
                  const idx = this._patientsCache.findIndex(p => p.id === s.id);
                  if (idx !== -1) {
                    this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
                  } else {
                    this._patientsCache.unshift(docData);
                  }
                  anyChanged = true;
                }
              }
            }
            if (anyChanged) {
              this._patientsCache.sort((a, b) => {
                const tA = a.createdAt || a.lastUpdatedAt || '';
                const tB = b.createdAt || b.lastUpdatedAt || '';
                return tB.localeCompare(tA);
              });
              this._patientsLastFetch = Date.now();
              try {
                await idbCache.set('ascpt_cached_patients', this._patientsCache);
                await idbCache.set('ascpt_patients_cached_version', currentVersion);
              } catch (_) {}
              this._dispatchPatientsChange([...this._patientsCache]);
              return;
            }
          }
        } catch (_) {}
      }

      // If localVersion is missing or differs by more than 10 (or delta was unavailable), refresh from cloud!
      if (localVersion !== currentVersion || !countMatches || !this._patientsCache || this._patientsCache.length === 0) {
        try {
          const list = await this.getPatients(true);
          try {
            await idbCache.set('ascpt_patients_cached_version', currentVersion);
          } catch (_) {}
          this._dispatchPatientsChange(list);
          return;
        } catch (_) {}
      }
      return;
    }

    if (this._lastSeenPatientsVersion === currentVersion) {
      return;
    }

    const prevVersion = this._lastSeenPatientsVersion;
    const isSequential = (typeof prevVersion === 'number' && currentVersion === prevVersion + 1);
    const versionJump = (typeof prevVersion === 'number' && currentVersion > prevVersion) ? (currentVersion - prevVersion) : 0;
    const action = data ? data.lastChangedPatientAction : null;
    const targetId = data ? data.lastChangedPatientId : null;

    this._lastSeenPatientsVersion = currentVersion;

    if (targetId && this.db?._lettersCache) {
      try { this.db._lettersCache.delete(targetId); } catch (_) {}
    }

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

    // Small batch delta (2 to 10 patients added/updated/deleted while tab in background)
    if (Array.isArray(data?.recentChangedPatients) && versionJump > 1 && versionJump <= 10 && Array.isArray(this._patientsCache)) {
      try {
        const recentList = data.recentChangedPatients.slice(-Math.max(versionJump, 10));
        const dedupedById = new Map();
        recentList.forEach(item => {
          if (item && item.id) dedupedById.set(item.id, item);
        });
        if (dedupedById.size > 0 && dedupedById.size <= 10) {
          const toDeleteIds = [];
          const toFetchIds = [];
          for (const [id, item] of dedupedById.entries()) {
            if (item.action === 'deleted') toDeleteIds.push(id);
            else toFetchIds.push(id);
          }
          let anyChanged = false;
          if (toDeleteIds.length > 0) {
            this._patientsCache = this._patientsCache.filter(p => !toDeleteIds.includes(p.id));
            anyChanged = true;
          }
          if (toFetchIds.length > 0) {
            const fetchedSnaps = await Promise.all(toFetchIds.map(id => getDoc(doc(firestoreDb, 'patients', id))));
            for (const s of fetchedSnaps) {
              if (s.exists()) {
                const docData = { id: s.id, ...s.data() };
                const idx = this._patientsCache.findIndex(p => p.id === s.id);
                if (idx !== -1) {
                  this._patientsCache[idx] = { ...this._patientsCache[idx], ...docData };
                } else {
                  this._patientsCache.unshift(docData);
                }
                anyChanged = true;
              }
            }
          }
          if (anyChanged) {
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

    // 3. Gap fallback: refresh cache and notify active listeners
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
  _applySavedPatientToCaches(arg1, arg2) {
    const patientId = (typeof arg1 === 'string') ? arg1 : arg1?.id;
    const dataToSave = (typeof arg1 === 'object' && arg1 !== null) ? arg1 : arg2;
    if (!patientId || !dataToSave) return;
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
        this._dispatchPatientsChange([...this._patientsCache]);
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
        this._dispatchPatientsChange([...this._patientsCache]);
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

    // Strip stale clinicalSheet when a receptionist saves demographic/billing/cycle updates,
    // while allowing intentional saves from the clinical sheet (_isClinicalSheetSave).
    const isIntentionalSheetSave = Boolean(rawDataToSave._isClinicalSheetSave);
    delete rawDataToSave._isClinicalSheetSave;
    if (isEdit && currentUser?.role === 'receptionist' && !isIntentionalSheetSave && 'clinicalSheet' in rawDataToSave) {
      delete rawDataToSave.clinicalSheet;
    }

    if (rawDataToSave.doctor) rawDataToSave.doctor = formatDoctorName(rawDataToSave.doctor);
    if (rawDataToSave.examiningDoctor) rawDataToSave.examiningDoctor = formatDoctorName(rawDataToSave.examiningDoctor);
    if (rawDataToSave.lastTreatingDoctor) rawDataToSave.lastTreatingDoctor = formatDoctorName(rawDataToSave.lastTreatingDoctor);

    if (!isEdit) {
      rawDataToSave.createdAt = new Date().toISOString();
      rawDataToSave.createdBy = currentUser?.name || 'استقبال المركز';
    }

    const dataToSave = cleanFirestoreData(rawDataToSave);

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

    let syncVersionBumped = false;
    const writePromise = setDoc(doc(firestoreDb, 'patients', patientId), dataToSave, { merge: true });

    try {
      await withOfflineStallGuard(writePromise, 4500, 4500);
      try {
        this._suppressNextOwnPatientsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true }), 4500);
        syncVersionBumped = true;
        if (typeof this._lastSeenPatientsVersion === 'number') {
          this._lastSeenPatientsVersion++;
          try { idbCache.set('ascpt_patients_cached_version', this._lastSeenPatientsVersion); } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment patientsVersion:', verErr);
      }

      // Update in-memory cache and IndexedDB in place (0 additional reads)
      this._applySavedPatientToCaches(patientId, dataToSave);

      return { status: isEdit ? 'updated' : 'created', id: patientId };
    } catch (err) {
      // Offline safety net (phase 2: reception): queue + show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'patient-save', docId: patientId, input: patientData, userName: currentUser?.name || '' });
          this._applySavedPatientToCaches(patientId, { ...dataToSave });
          // If the in-flight Firestore write actually completes in the background after a slow Wi-Fi stall,
          // bump meta/syncVersion and dequeue the duplicate offline op so other devices sync immediately.
          writePromise.then(async () => {
            if (!syncVersionBumped) {
              syncVersionBumped = true;
              try {
                const qList = peekOfflineQueue(null) || [];
                const matchOp = qList.find(op => op && op.kind === 'patient-save' && op.docId === patientId);
                const qId = matchOp && (matchOp.qId || matchOp.id);
                if (qId) removeOfflineOp(null, qId);
              } catch (_) {}
              try {
                this._suppressNextOwnPatientsVersionEvent = true;
                await setDoc(doc(firestoreDb, 'meta', 'syncVersion'), syncPayload, { merge: true });
              } catch (_) {}
            }
          }).catch(() => {});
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
      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'patients', patientId)), 4500);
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
        }, { merge: true }), 4500);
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
