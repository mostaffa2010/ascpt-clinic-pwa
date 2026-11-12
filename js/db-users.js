// ========================================================
// ASCPT - Database Users & Doctors Directory Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  getDocs
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { idbCache } from './db.js';
import { formatDoctorName, sortDoctorsByRank } from './utils.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export class DbUsersManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get USERS_CACHE_TTL() {
    return this.db.USERS_CACHE_TTL;
  }

  ensureConnected() {
    this.db.ensureConnected();
  }

  _runInflight(key, fn) {
    return this.db._runInflight(key, fn);
  }

  get _usersCache() {
    return this.db._usersCache;
  }
  set _usersCache(val) {
    this.db._usersCache = val;
  }

  get _usersLastFetch() {
    return this.db._usersLastFetch;
  }
  set _usersLastFetch(val) {
    this.db._usersLastFetch = val;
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

    // 1. In-memory check
    if (!forceRefresh && this._usersCache && (now - this._usersLastFetch < this.USERS_CACHE_TTL)) {
      return [...this._usersCache];
    }

    // 2. Persistent IndexedDB check (saves reads across browser reloads)
    if (!forceRefresh) {
      try {
        const idbUsers = await idbCache.get('ascpt_cached_users');
        const lastSync = await idbCache.get('ascpt_users_last_sync');
        if (idbUsers && lastSync) {
          const syncTime = parseInt(lastSync, 10);
          if (now - syncTime < this.USERS_CACHE_TTL && Array.isArray(idbUsers) && idbUsers.length > 0) {
            this._usersCache = idbUsers;
            this._usersLastFetch = now;
            return [...idbUsers];
          }
        }
      } catch (_) {}
    }

    // 3. Fetch from Firestore (with Inflight Dedup)
    return this._runInflight('getUsers_' + Boolean(forceRefresh), async () => {
      try {
        const snap = await getDocs(collection(firestoreDb, 'users'));
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        this._usersCache = list;
        this._usersLastFetch = Date.now();
        try {
          await idbCache.set('ascpt_cached_users', list);
          await idbCache.set('ascpt_users_last_sync', String(Date.now()));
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
              canExamine: Boolean(u.canExamine || u.isDirector || (typeof u.examinationRate === 'number' && u.examinationRate > 0) || (u.rates && parseFloat(u.rates.examinationRate) > 0)),
              examinationRate: typeof u.examinationRate === 'number' ? u.examinationRate : (u.rates && typeof u.rates.examinationRate === 'number' ? u.rates.examinationRate : 0),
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

}
