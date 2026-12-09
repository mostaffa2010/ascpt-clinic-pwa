// ========================================================
// ASCPT - Database Appointments & Shift Overrides Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  increment
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { withOfflineStallGuard, shouldQueueOffline, enqueueOp, isOfflineNow } from './offline-queue.js';
import { idbCache } from './db.js';
import { formatDoctorName } from './utils.js';

export class DbAppointmentsManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get APPT_CACHE_TTL() {
    return this.db.APPT_CACHE_TTL;
  }

  get CACHE_TTL() {
    return this.db.CACHE_TTL;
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

  get _appointmentsCache() {
    return this.db._appointmentsCache;
  }
  set _appointmentsCache(val) {
    this.db._appointmentsCache = val;
  }

  get _appointmentsLastFetch() {
    return this.db._appointmentsLastFetch;
  }
  set _appointmentsLastFetch(val) {
    this.db._appointmentsLastFetch = val;
  }

  get _appointmentsListeners() {
    return this.db._appointmentsListeners;
  }
  set _appointmentsListeners(val) {
    this.db._appointmentsListeners = val;
  }

  get _appointmentsPulseInitialized() {
    return this.db._appointmentsPulseInitialized;
  }
  set _appointmentsPulseInitialized(val) {
    this.db._appointmentsPulseInitialized = val;
  }

  get _lastSeenAppointmentsVersion() {
    return this.db._lastSeenAppointmentsVersion;
  }
  set _lastSeenAppointmentsVersion(val) {
    this.db._lastSeenAppointmentsVersion = val;
  }

  get _suppressNextOwnAppointmentsVersionEvent() {
    return this.db._suppressNextOwnAppointmentsVersionEvent;
  }
  set _suppressNextOwnAppointmentsVersionEvent(val) {
    this.db._suppressNextOwnAppointmentsVersionEvent = val;
  }

  get _shiftOverridesCache() {
    return this.db._shiftOverridesCache;
  }
  set _shiftOverridesCache(val) {
    this.db._shiftOverridesCache = val;
  }

  get _shiftOverridesLastFetch() {
    return this.db._shiftOverridesLastFetch;
  }
  set _shiftOverridesLastFetch(val) {
    this.db._shiftOverridesLastFetch = val;
  }

  get _shiftOverridesByDateCache() {
    return this.db._shiftOverridesByDateCache;
  }
  set _shiftOverridesByDateCache(val) {
    this.db._shiftOverridesByDateCache = val;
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
      { key: '15:30', label: '3:30 م' },
      { key: '16:30', label: '4:30 م' },
      { key: '17:30', label: '5:30 م' },
      { key: '18:30', label: '6:30 م' },
      { key: '19:00', label: '7:00 م' }
    ];
    try { localStorage.setItem('ascpt_cached_appointment_slots', JSON.stringify(defaults)); } catch (_) {}
    return defaults;
  }

  async saveAppointmentSlots(slots, slotMeta = {}) {
    this.ensureConnected();
    const docRef = doc(firestoreDb, 'clinical_options', 'appointment_slots');
    await setDoc(docRef, { slots }, { merge: true });
    try { localStorage.setItem('ascpt_cached_appointment_slots', JSON.stringify(slots)); } catch (_) {}
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentAction: 'slots_updated',
        lastChangedSlotOldKey: slotMeta.oldKey || null,
        lastChangedSlotNewKey: slotMeta.newKey || null,
        lastChangedDeletedSlotKey: slotMeta.deletedKey || null
      }, { merge: true }), 4500);
      if (typeof this._lastSeenAppointmentsVersion === 'number') {
        this._lastSeenAppointmentsVersion++;
        try {
          await idbCache.set('ascpt_appointments_cached_version', this._lastSeenAppointmentsVersion);
          localStorage.setItem('ascpt_appointments_cached_version', String(this._lastSeenAppointmentsVersion));
        } catch (_) {}
      }
    } catch (_) {}
    return slots;
  }

  async updateAppointmentSlot(oldKey, newKey, newLabel) {
    this.ensureConnected();
    let slots = await this.getAppointmentSlots();
    slots = slots.map(s => s.key === oldKey ? { key: newKey, label: newLabel } : s);
    slots.sort((a, b) => a.key.localeCompare(b.key));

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
          await idbCache.set('ascpt_cached_appointments', this._appointmentsCache || []);
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
          localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
        } catch (_) {}
      } catch (err) {
        console.warn('Update affected appts notice:', err.message);
      }
    }
    await this.saveAppointmentSlots(slots, { oldKey, newKey });
    return slots;
  }

  async deleteAppointmentSlot(slotKey) {
    this.ensureConnected();
    let slots = await this.getAppointmentSlots();
    slots = slots.filter(s => s.key !== slotKey);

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
        await idbCache.set('ascpt_cached_appointments', this._appointmentsCache || []);
        localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
        localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
      } catch (_) {}
    } catch (err) {
      console.warn('Delete affected appts notice:', err.message);
    }
    await this.saveAppointmentSlots(slots, { deletedKey: slotKey });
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
    // Offline fast-lane: serve any cached snapshot (even stale/empty), never stall.
    if (isOfflineNow()) {
      if (this._appointmentsCache) return [...this._appointmentsCache];
      try {
        let off = await idbCache.get('ascpt_cached_appointments');
        if (!off) {
          const local = localStorage.getItem('ascpt_cached_appointments');
          if (local) off = JSON.parse(local);
        }
        if (Array.isArray(off)) {
          this._appointmentsCache = off;
          this._appointmentsLastFetch = now;
          return [...off];
        }
      } catch (_) {}
    }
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
      try {
        await idbCache.set('ascpt_appointments_cached_version', currentVersion);
        localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
      } catch (_) {}
      return;
    }

    // Hydrate in-memory cache from IndexedDB or localStorage first if empty
    if (!Array.isArray(this._appointmentsCache) || this._appointmentsCache.length === 0) {
      try {
        let fromIdb = await idbCache.get('ascpt_cached_appointments');
        if (!fromIdb) {
          const local = localStorage.getItem('ascpt_cached_appointments');
          if (local) fromIdb = JSON.parse(local);
        }
        if (Array.isArray(fromIdb) && fromIdb.length > 0) {
          this._appointmentsCache = fromIdb;
          this._appointmentsLastFetch = Date.now();
        }
      } catch (_) {}
    }

    if (!this._appointmentsPulseInitialized) {
      this._appointmentsPulseInitialized = true;
      let localVersion = null;
      try {
        const idbVer = await idbCache.get('ascpt_appointments_cached_version');
        if (typeof idbVer === 'number') localVersion = idbVer;
      } catch (_) {}
      if (localVersion === null) {
        try {
          const rawVer = localStorage.getItem('ascpt_appointments_cached_version');
          if (rawVer) localVersion = parseInt(rawVer, 10);
        } catch (_) {}
      }

      this._lastSeenAppointmentsVersion = currentVersion;

      // If local version matches current remote version and cache exists, we are already synchronized! (0 reads)
      if (localVersion === currentVersion && Array.isArray(this._appointmentsCache) && this._appointmentsCache.length > 0) {
        return;
      }

      // If single sequential version difference (+1) while app was asleep, do a single doc delta-fetch (1 read)!
      if (typeof localVersion === 'number' && currentVersion === localVersion + 1 && Array.isArray(this._appointmentsCache) && this._appointmentsCache.length > 0) {
        const action = data ? data.lastChangedAppointmentAction : null;
        const targetId = data ? data.lastChangedAppointmentId : null;
        if (targetId && (action === 'created' || action === 'updated' || action === 'deleted')) {
          if (action === 'deleted') {
            this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
            this._appointmentsLastFetch = Date.now();
            try {
              await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
              await idbCache.set('ascpt_appointments_cached_version', currentVersion);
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
                await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
                await idbCache.set('ascpt_appointments_cached_version', currentVersion);
                localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
                localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
              } catch (_) {}
              this._dispatchAppointmentsChange([...this._appointmentsCache]);
              return;
            }
          } catch (_) {}
        }
      }

      // If localVersion is missing or out of sync by >1 (or shift_overrides/slots changed), refresh from cloud!
      if (localVersion !== currentVersion || !this._appointmentsCache || this._appointmentsCache.length === 0) {
        this._shiftOverridesCache = null;
        this._shiftOverridesLastFetch = 0;
        if (this._shiftOverridesByDateCache) this._shiftOverridesByDateCache.clear();
        try { localStorage.removeItem('ascpt_cached_appointment_slots'); } catch (_) {}
        try {
          const list = await this.getAppointments(true);
          try {
            await idbCache.set('ascpt_appointments_cached_version', currentVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchAppointmentsChange(list);
          return;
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

    if (action === 'slots_updated' || action === 'shift_override_updated') {
      this._shiftOverridesCache = null;
      this._shiftOverridesLastFetch = 0;
      if (this._shiftOverridesByDateCache) this._shiftOverridesByDateCache.clear();
      try { localStorage.removeItem('ascpt_cached_appointment_slots'); } catch (_) {}
      if (action === 'slots_updated' && Array.isArray(this._appointmentsCache)) {
        if (data?.lastChangedDeletedSlotKey) {
          this._appointmentsCache = this._appointmentsCache.filter(a => a.timeSlot !== data.lastChangedDeletedSlotKey);
        } else if (data?.lastChangedSlotOldKey && data?.lastChangedSlotNewKey && data.lastChangedSlotOldKey !== data.lastChangedSlotNewKey) {
          this._appointmentsCache = this._appointmentsCache.map(a =>
            a.timeSlot === data.lastChangedSlotOldKey ? { ...a, timeSlot: data.lastChangedSlotNewKey } : a
          );
        }
        try {
          await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
        } catch (_) {}
      }
      try {
        await idbCache.set('ascpt_appointments_cached_version', currentVersion);
        localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
      } catch (_) {}
      if (Array.isArray(this._appointmentsCache)) {
        this._dispatchAppointmentsChange([...this._appointmentsCache]);
      }
      return;
    }

    // 2. Delta-fetch optimization: single-doc read (created/updated) or 0-read (deleted)
    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(this._appointmentsCache)) {
      if (action === 'deleted') {
        this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
        this._appointmentsLastFetch = Date.now();
        try {
          await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
          await idbCache.set('ascpt_appointments_cached_version', currentVersion);
          localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
          localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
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
            await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
            await idbCache.set('ascpt_appointments_cached_version', currentVersion);
            localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
            localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
            localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchAppointmentsChange([...this._appointmentsCache]);
          return;
        } else {
          this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== targetId);
          this._appointmentsLastFetch = Date.now();
          try {
            await idbCache.set('ascpt_cached_appointments', this._appointmentsCache);
            await idbCache.set('ascpt_appointments_cached_version', currentVersion);
            localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache));
            localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
            localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
          } catch (_) {}
          this._dispatchAppointmentsChange([...this._appointmentsCache]);
          return;
        }
      } catch (docErr) {
        console.warn('subscribeToAppointments delta-fetch single doc notice, falling back to full refresh:', docErr);
      }
    }

    // 3. Gap fallback: version jump > 1 or missing cache
    this._shiftOverridesCache = null;
    this._shiftOverridesLastFetch = 0;
    if (this._shiftOverridesByDateCache) this._shiftOverridesByDateCache.clear();
    try { localStorage.removeItem('ascpt_cached_appointment_slots'); } catch (_) {}
    try {
      const list = await this.getAppointments(true);
      try {
        await idbCache.set('ascpt_appointments_cached_version', currentVersion);
        localStorage.setItem('ascpt_appointments_cached_version', String(currentVersion));
      } catch (_) {}
      this._dispatchAppointmentsChange(list);
    } catch (err) {
      console.warn('subscribeToAppointments refetch notice:', err);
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

  // Local cache bookkeeping for an appointment doc.
  // mode: 'upsert' (create), 'merge' (update existing only), null (delete).
  // Shared by online paths and offline-queue paths so lists update instantly.
  _patchAppointmentCache(apptId, dataOrNull, mode = 'upsert') {
    if (dataOrNull) {
      if (!this._appointmentsCache) this._appointmentsCache = [];
      const idx = this._appointmentsCache.findIndex(a => a.id === apptId);
      if (idx !== -1) {
        this._appointmentsCache[idx] = { ...this._appointmentsCache[idx], ...dataOrNull };
      } else if (mode === 'upsert') {
        this._appointmentsCache.push(dataOrNull);
      }
    } else if (this._appointmentsCache) {
      this._appointmentsCache = this._appointmentsCache.filter(a => a.id !== apptId);
    }
    this._appointmentsLastFetch = Date.now();
    try {
      idbCache.set('ascpt_cached_appointments', this._appointmentsCache || []);
      idbCache.set('ascpt_appointments_last_sync', String(Date.now()));
      localStorage.setItem('ascpt_cached_appointments', JSON.stringify(this._appointmentsCache || []));
      localStorage.setItem('ascpt_appointments_last_sync', String(Date.now()));
      if (Array.isArray(this._appointmentsCache)) {
        this._dispatchAppointmentsChange([...this._appointmentsCache]);
      }
    } catch (_) {}
  }

  async addAppointment(apptData) {
    this.ensureConnected();
    // Respect a pre-generated id (offline-queue replay) so replays never duplicate.
    const apptId = (apptData && apptData.id) || doc(collection(firestoreDb, 'appointments')).id;
    const ref = doc(firestoreDb, 'appointments', apptId);
    const payload = {
      ...apptData,
      id: apptId,
      createdAt: (apptData && apptData.createdAt) || new Date().toISOString()
    };
    if (payload.doctorName) payload.doctorName = formatDoctorName(payload.doctorName);
    if (payload.doctor) payload.doctor = formatDoctorName(payload.doctor);
    try {
      await withOfflineStallGuard(setDoc(ref, payload), 4500);
      try {
        this._suppressNextOwnAppointmentsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          appointmentsVersion: increment(1),
          lastChangedAppointmentId: ref.id,
          lastChangedAppointmentAction: 'created'
        }, { merge: true }), 4500);
        if (typeof this._lastSeenAppointmentsVersion === 'number') {
          this._lastSeenAppointmentsVersion++;
          try {
            idbCache.set('ascpt_appointments_cached_version', this._lastSeenAppointmentsVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(this._lastSeenAppointmentsVersion));
          } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment appointmentsVersion:', verErr);
      }

      // Update in-memory cache, IndexedDB, and localStorage synchronously
      this._patchAppointmentCache(apptId, payload);
      return payload;
    } catch (err) {
      // Offline safety net: queue the create, show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'appointment-create', docId: apptId, input: apptData, userName: '' });
          this._patchAppointmentCache(apptId, payload);
          return { ...payload, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore addAppointment error:', err);
      throw err;
    }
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
    try {
      await withOfflineStallGuard(updateDoc(ref, payload), 4500);
      try {
        this._suppressNextOwnAppointmentsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          appointmentsVersion: increment(1),
          lastChangedAppointmentId: apptId,
          lastChangedAppointmentAction: 'updated'
        }, { merge: true }), 4500);
        if (typeof this._lastSeenAppointmentsVersion === 'number') {
          this._lastSeenAppointmentsVersion++;
          try {
            idbCache.set('ascpt_appointments_cached_version', this._lastSeenAppointmentsVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(this._lastSeenAppointmentsVersion));
          } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment appointmentsVersion:', verErr);
      }

      // Update in-memory cache, IndexedDB, and localStorage synchronously
      this._patchAppointmentCache(apptId, payload, 'merge');
      return { id: apptId, ...payload };
    } catch (err) {
      // Offline safety net: queue the update, show locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'appointment-update', docId: apptId, input: updates, userName: '' });
          this._patchAppointmentCache(apptId, payload, 'merge');
          return { id: apptId, ...payload, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore updateAppointment error:', err);
      throw err;
    }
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
    try {
      await withOfflineStallGuard(deleteDoc(doc(firestoreDb, 'appointments', apptId)), 4500);
      try {
        this._suppressNextOwnAppointmentsVersionEvent = true;
        await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
          appointmentsVersion: increment(1),
          lastChangedAppointmentId: apptId,
          lastChangedAppointmentAction: 'deleted'
        }, { merge: true }), 4500);
        if (typeof this._lastSeenAppointmentsVersion === 'number') {
          this._lastSeenAppointmentsVersion++;
          try {
            idbCache.set('ascpt_appointments_cached_version', this._lastSeenAppointmentsVersion);
            localStorage.setItem('ascpt_appointments_cached_version', String(this._lastSeenAppointmentsVersion));
          } catch (_) {}
        }
      } catch (verErr) {
        console.warn('Failed to increment appointmentsVersion:', verErr);
      }

      // Update in-memory cache, IndexedDB, and localStorage synchronously
      this._patchAppointmentCache(apptId, null);
      return { id: apptId, deleted: true };
    } catch (err) {
      // Offline safety net: queue the delete, hide locally, replay on reconnect.
      if (shouldQueueOffline(err)) {
        try {
          enqueueOp(null, { kind: 'appointment-delete', docId: apptId, input: {}, userName: '' });
          this._patchAppointmentCache(apptId, null);
          return { id: apptId, deleted: true, _queuedOffline: true };
        } catch (_) {}
      }
      console.error('Firestore deleteAppointment error:', err);
      throw err;
    }
  }

  // ================= 9.1 Shift Overrides (Temporary Doctor Coverage) =================
  async getShiftOverrides(dateStr = null, forceRefresh = false) {
    this.ensureConnected();
    const now = Date.now();

    // 1. Scoped single-date query with targeted in-memory cache
    if (dateStr) {
      if (!this._shiftOverridesByDateCache) this._shiftOverridesByDateCache = new Map();
      const cached = this._shiftOverridesByDateCache.get(dateStr);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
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
        return [...list];
      } catch (err) {
        if (cached) return [...cached.data];
        console.warn('getShiftOverrides targeted query notice:', err.message);
        return [];
      }
    }

    // 2. Unbounded all-overrides query (when dateStr is null)
    if (!forceRefresh && this._shiftOverridesCache && (now - this._shiftOverridesLastFetch < this.CACHE_TTL)) {
      return [...this._shiftOverridesCache];
    }
    try {
      const snap = await getDocs(collection(firestoreDb, 'shift_overrides'));
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      this._shiftOverridesCache = all;
      this._shiftOverridesLastFetch = now;
      return all;
    } catch (err) {
      if (this._shiftOverridesCache) {
        return [...this._shiftOverridesCache];
      }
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
    if (this._shiftOverridesCache) {
      const idx = this._shiftOverridesCache.findIndex(o => o.id === docId);
      if (idx !== -1) {
        this._shiftOverridesCache[idx] = payload;
      } else {
        this._shiftOverridesCache.push(payload);
      }
      this._shiftOverridesLastFetch = Date.now();
    }
    if (this._shiftOverridesByDateCache && overrideData.date) {
      this._shiftOverridesByDateCache.delete(overrideData.date);
    }
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentAction: 'shift_override_updated'
      }, { merge: true }), 4500);
    } catch (_) {}
    return payload;
  }

  async deleteShiftOverride(overrideId) {
    this.ensureConnected();
    await deleteDoc(doc(firestoreDb, 'shift_overrides', overrideId));
    if (this._shiftOverridesCache) {
      this._shiftOverridesCache = this._shiftOverridesCache.filter(o => o.id !== overrideId);
      this._shiftOverridesLastFetch = Date.now();
    }
    if (this._shiftOverridesByDateCache) {
      this._shiftOverridesByDateCache.clear();
    }
    try {
      this._suppressNextOwnAppointmentsVersionEvent = true;
      await withOfflineStallGuard(setDoc(doc(firestoreDb, 'meta', 'syncVersion'), {
        appointmentsVersion: increment(1),
        lastChangedAppointmentAction: 'shift_override_updated'
      }, { merge: true }), 4500);
    } catch (_) {}
  }

}
