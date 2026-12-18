// ========================================================
// ASCPT - Therapeutic Programs & Pricing Module
// Clean Architecture Modularization
// ========================================================

import {
  doc,
  getDoc,
  setDoc,
  increment
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { CLINIC_CONFIG, DEFAULT_CLINICAL_PROGRAMS } from './clinic-config.js';
import { isDoctorExamining, normalizeArabic } from './utils.js';
import { idbCache } from './db.js';

export class DbProgramsManager {
  constructor(dbService) {
    this.db = dbService;
  }

  get isCloud() {
    return this.db.isCloud;
  }

  ensureConnected() {
    this.db.ensureConnected();
  }

  _ensureSyncBusStarted() {
    return this.db._ensureSyncBusStarted();
  }

  _maybeStopSyncBus() {
    return this.db._maybeStopSyncBus();
  }

  get clinicalProgramsCache() {
    return this.db.clinicalProgramsCache;
  }
  set clinicalProgramsCache(val) {
    this.db.clinicalProgramsCache = val;
  }

  get _programsListeners() {
    return this.db._programsListeners;
  }
  set _programsListeners(val) {
    this.db._programsListeners = val;
  }

  get _programsPulseInitialized() {
    return this.db._programsPulseInitialized;
  }
  set _programsPulseInitialized(val) {
    this.db._programsPulseInitialized = val;
  }

  get _programsCloudVerified() {
    return Boolean(this.db._programsCloudVerified);
  }
  set _programsCloudVerified(val) {
    this.db._programsCloudVerified = Boolean(val);
  }

  get _lastSeenProgramsVersion() {
    return this.db._lastSeenProgramsVersion;
  }
  set _lastSeenProgramsVersion(val) {
    this.db._lastSeenProgramsVersion = val;
  }

  get _lastSeenProgramPulseSig() {
    return this.db._lastSeenProgramPulseSig || null;
  }
  set _lastSeenProgramPulseSig(val) {
    this.db._lastSeenProgramPulseSig = val;
  }

  get _suppressNextOwnProgramsVersionEvent() {
    return this.db._suppressNextOwnProgramsVersionEvent;
  }
  set _suppressNextOwnProgramsVersionEvent(val) {
    this.db._suppressNextOwnProgramsVersionEvent = val;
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

  async fetchClinicalProgramsFromCloud(knownVersion = null) {
    if (!this.isCloud) return this.getClinicalPrograms(true);
    const runFetch = async () => {
      try {
        const snap = await getDoc(doc(firestoreDb, 'clinical_options', 'programs'));
        if (snap.exists()) {
          const pData = snap.data();
          let items = Array.isArray(pData?.items) ? pData.items : (Array.isArray(pData?.programs) ? pData.programs : null);
          if (items && items.length > 0) {
            items = items.filter(p => p && p.id !== 'quadriplegia' && p.code !== 'quadriplegia');
            this.clinicalProgramsCache = items;
            this._programsCloudVerified = true;
            try {
              localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(items));
              await idbCache.set('ascpt_cached_clinical_programs', items);
              if (typeof knownVersion === 'number' && knownVersion > 0) {
                await idbCache.set('ascpt_programs_cached_version', knownVersion);
                localStorage.setItem('ascpt_programs_cached_version', String(knownVersion));
              }
            } catch (_) {}
            this._dispatchProgramsChange(this.getClinicalPrograms(true));
            return items;
          }
        }
        this._programsCloudVerified = true;
      } catch (docErr) {
        console.warn('SyncBus programs fetch single doc notice:', docErr);
      }
      return this.getClinicalPrograms(true);
    };

    if (typeof this.db?._runInflight === 'function') {
      return this.db._runInflight('fetchClinicalProgramsFromCloud', runFetch);
    }
    return runFetch();
  }

  async _bumpProgramsSyncVersion(programId, action, nowIso) {
    const syncRef = doc(firestoreDb, 'meta', 'syncVersion');
    const pulseSig = `${programId || ''}_${action || ''}_${nowIso}`;
    this._lastSeenProgramPulseSig = pulseSig;
    try {
      localStorage.setItem('ascpt_programs_cached_sig', pulseSig);
    } catch (_) {}

    try {
      await setDoc(syncRef, {
        programsVersion: increment(1),
        lastChangedProgramId: programId,
        lastChangedProgramAction: action,
        lastSyncTimestamp: nowIso
      }, { merge: true });
    } catch (_) {
      // Fallback if meta/syncVersion in live DB did not yet have programsVersion initialized as a number
      await setDoc(syncRef, {
        lastChangedProgramId: programId,
        lastChangedProgramAction: action,
        lastSyncTimestamp: nowIso
      }, { merge: true });
    }
  }

  async _handleProgramsSyncPulse(data) {
    const currentVersion = (data && typeof data.programsVersion === 'number') ? data.programsVersion : 0;
    const pulseSig = data?.lastChangedProgramId
      ? `${data.lastChangedProgramId}_${data.lastChangedProgramAction || ''}_${data.lastSyncTimestamp || ''}`
      : '';

    // 1. Skip writer's own echo
    if (this._suppressNextOwnProgramsVersionEvent) {
      this._suppressNextOwnProgramsVersionEvent = false;
      if (currentVersion > 0) this._lastSeenProgramsVersion = currentVersion;
      if (pulseSig) this._lastSeenProgramPulseSig = pulseSig;
      try {
        if (currentVersion > 0) {
          await idbCache.set('ascpt_programs_cached_version', currentVersion);
          localStorage.setItem('ascpt_programs_cached_version', String(currentVersion));
        }
        if (pulseSig) {
          localStorage.setItem('ascpt_programs_cached_sig', pulseSig);
        }
      } catch (_) {}
      return;
    }

    if (!this._programsPulseInitialized) {
      this._programsPulseInitialized = true;
      let localVersion = null;
      let localSig = null;
      try {
        localVersion = await idbCache.get('ascpt_programs_cached_version');
      } catch (_) {}
      if (localVersion === null) {
        try {
          const stored = localStorage.getItem('ascpt_programs_cached_version');
          if (stored) localVersion = Number(stored);
        } catch (_) {}
      }
      try {
        localSig = localStorage.getItem('ascpt_programs_cached_sig');
      } catch (_) {}

      this._lastSeenProgramsVersion = currentVersion;
      if (pulseSig) this._lastSeenProgramPulseSig = pulseSig;

      const sigMatches = !pulseSig || (localSig && localSig === pulseSig);

      // If version matches (> 0) and cache exists in memory and was cloud-verified, 0 cloud reads!
      if (
        currentVersion > 0 &&
        localVersion === currentVersion &&
        sigMatches &&
        Array.isArray(this.clinicalProgramsCache) &&
        this.clinicalProgramsCache.length > 0 &&
        this._programsCloudVerified
      ) {
        return;
      }

      if (pulseSig) {
        try { localStorage.setItem('ascpt_programs_cached_sig', pulseSig); } catch (_) {}
      }
      await this.fetchClinicalProgramsFromCloud(currentVersion);
      return;
    }

    const versionIncreased = currentVersion > 0 && (typeof this._lastSeenProgramsVersion !== 'number' || currentVersion > this._lastSeenProgramsVersion);
    const sigChanged = Boolean(pulseSig && pulseSig !== this._lastSeenProgramPulseSig);

    if (!versionIncreased && !sigChanged) {
      return;
    }

    if (currentVersion > 0) this._lastSeenProgramsVersion = currentVersion;
    if (pulseSig) {
      this._lastSeenProgramPulseSig = pulseSig;
      try { localStorage.setItem('ascpt_programs_cached_sig', pulseSig); } catch (_) {}
    }

    // Targeted single doc read: doc(firestoreDb, 'clinical_options', 'programs')
    await this.fetchClinicalProgramsFromCloud(currentVersion);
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
    if (!list.some(p => p.id === 'regular')) {
      const regDef = defaultPrograms.find(p => p.id === 'regular') || {
        id: 'regular',
        code: 'regular',
        name: 'تأهيل عام / عظام',
        shortName: 'تأهيل عام / عظام',
        defaultPatientPrice: 0,
        juniorDoctorRate: 0,
        seniorDoctorRate: 0,
        defaultDoctorRate: 0,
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
    const normClean = typeof normalizeArabic === 'function' ? normalizeArabic(clean) : clean;
    const programs = this.getClinicalPrograms(true);

    // 1. Exact id or code match
    let match = programs.find(p => (p.id && p.id.toLowerCase() === clean) || (p.code && p.code.toLowerCase() === clean));
    if (match) return match;

    // 1.b. Exact or normalized name / shortName match in active/stored catalog
    // (Prioritizes real custom programs in the clinic catalog — such as a custom 'شلل نصفي' or 'تأهيل ما بعد الجراحة' — over legacy static fallbacks)
    match = programs.find(p => {
      const pName = (p.name || '').trim().toLowerCase();
      const pShort = (p.shortName || '').trim().toLowerCase();
      if (pName === clean || pShort === clean) return true;
      if (normClean) {
        const nName = typeof normalizeArabic === 'function' ? normalizeArabic(pName) : pName;
        const nShort = typeof normalizeArabic === 'function' ? normalizeArabic(pShort) : pShort;
        if ((nName && nName === normClean) || (nShort && nShort === normClean)) return true;
      }
      return false;
    });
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
        isBuiltIn: true
      };
    }
    if (clean === 'اعوجاج' || clean === 'جنف' || clean.includes('scoliosis') || clean.includes('اعوجاج')) {
      return programs.find(p => p.id === 'scoliosis' || p.code === 'scoliosis' || (p.name && (p.name.includes('اعوجاج') || p.name.toLowerCase().includes('scoliosis')))) || {
        id: 'scoliosis',
        code: 'scoliosis',
        name: 'برنامج اعوجاج العمود الفقري (Scoliosis)',
        shortName: 'Scoliosis'
      };
    }
    if (clean === 'شلل نصفي' || clean === 'تأهيل عصبي' || clean.includes('hemiplegia') || clean.includes('شلل نصفي') || clean.includes('جلطة')) {
      return programs.find(p => p.id === 'hemiplegia' || p.code === 'hemiplegia' || (p.name && (p.name.includes('شلل نصفي') || p.name.toLowerCase().includes('hemiplegia')))) || {
        id: 'hemiplegia',
        code: 'hemiplegia',
        name: 'برنامج الشلل النصفي والجلطات (Hemiplegia)',
        shortName: 'Hemiplegia'
      };
    }
    if (clean === 'شلل رباعي' || clean.includes('quadriplegia')) {
      return programs.find(p => p.id === 'quadriplegia' || p.code === 'quadriplegia') || null;
    }

    // 3. Match by name or shortName substring
    match = programs.find(p => (p.name && p.name.toLowerCase().includes(clean)) || (p.shortName && p.shortName.toLowerCase().includes(clean))) || null;
    if (match) return match;

    // 4. Self-healing background fetch if an unknown custom program ID (e.g. 'prog_...') is encountered before cloud sync completed
    if (clean.startsWith('prog_') && this.isCloud && !this._programsCloudVerified) {
      this.fetchClinicalProgramsFromCloud().catch(() => {});
    }

    return null;
  }

  /**
   * Resolves the effective rate for a doctor for a given program.
   * Priority 1: Explicit custom rate > 0 in doctor's profile.
   * Priority 2: Fallback to program catalog rate based on doctor's seniority (junior vs senior).
   * Returns 0 when neither the doctor nor the program defines a rate.
   * There is deliberately NO hardcoded last-resort rate: a missing price must stay
   * visible as 0 instead of silently paying a number nobody configured.
   * @param {Object} docObj - Doctor profile/user object
   * @param {string} programIdOrCode - e.g. 'regular', 'scoliosis', 'hemiplegia', 'quadriplegia', 'special'
   * @returns {number} Session rate in EGP
   */
  resolveDoctorRate(docObj, programIdOrCode) {
    if (!docObj) docObj = {};
    const rawCode = (programIdOrCode || 'regular').trim();
    const cleanCode = rawCode.toLowerCase();
    const toPosNum = (v) => {
      if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
      if (typeof v === 'string' && v.trim() !== '') {
        const parsed = parseFloat(v);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      }
      return 0;
    };

    // 1. Resolve clinical program from catalog first to get canonical ID
    const prog = this.getClinicalProgramById(cleanCode) || this.getClinicalProgramById(rawCode);
    const canonicalId = prog ? (prog.id || cleanCode).toLowerCase() : cleanCode;

    // 2. First Priority: Check explicit custom rates on doctor profile (customProgramRates)
    if (docObj.customProgramRates && typeof docObj.customProgramRates === 'object') {
      const cRate1 = toPosNum(docObj.customProgramRates[canonicalId]);
      if (cRate1 > 0) return cRate1;
      const cRate2 = toPosNum(docObj.customProgramRates[cleanCode]);
      if (cRate2 > 0) return cRate2;
      const cRate3 = toPosNum(docObj.customProgramRates[rawCode]);
      if (cRate3 > 0) return cRate3;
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
      const sRate = toPosNum(prog.seniorDoctorRate) || toPosNum(prog.doctorRateSenior);
      const jRate = toPosNum(prog.juniorDoctorRate) || toPosNum(prog.doctorRateJunior);
      const dRate = toPosNum(prog.defaultDoctorRate) || toPosNum(prog.doctorRate);
      if (isSenior) {
        if (sRate > 0) return sRate;
        if (dRate > 0) return dRate;
        if (jRate > 0) return jRate;
      } else {
        // Default to Junior / Practitioner
        if (jRate > 0) return jRate;
        if (dRate > 0) return dRate;
        if (sRate > 0) return sRate;
      }
    }

    // 5. No hardcoded last-resort rate.
    // If neither the doctor profile nor the program catalog defines a rate, the dues
    // are 0 and the missing price stays visible instead of being invented by the code.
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

    // A stored session program is authoritative historical data.
    // Never reinterpret an explicitly stored program from patient diagnosis/name.
    const rawStored = [
      session.programId,
      session.programType,
      session.sessionPricingType,
      session.program
    ].find(v => typeof v === 'string' && v.trim() !== '');

    if (rawStored) {
      let pType = rawStored.trim().toLowerCase();
      if (pType === 'pediatric' || pType === 'أطفال') pType = 'quadriplegia';

      const match = this.getClinicalProgramById(pType);
      if (match) return match.id;

      // Preserve unknown historical identifiers instead of silently reclassifying them.
      if (pType === 'عادي' || pType === 'عظام') return 'regular';
      if (session.isSpecial && pType === 'special') return 'special';
      return pType;
    }

    // Legacy sessions that predate programId/programType can still be resolved
    // from the patient record for backward compatibility. This path is only used
    // when the session itself has no stored program identifier.
    if (patient) {
      const patientProg = (
        patient.programId ||
        patient.clinicalProgram ||
        patient.programType ||
        patient.clinicalSheet?.programId ||
        patient.clinicalSheet?.programType ||
        ''
      ).toLowerCase().trim();
      if (patientProg) {
        const match = this.getClinicalProgramById(patientProg);
        if (match) return match.id;
        return patientProg;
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

  /**
   * Body-part rule, single source of truth for the session form, the patient sheet
   * and the patient form: the field is visible for every program, but only the
   * orthopedic program ('regular') requires a part.
   * @param {string} programIdOrCode
   * @returns {boolean}
   */
  isBodyPartsRequired(programIdOrCode) {
    const prog = this.getClinicalProgramById(programIdOrCode);
    const canonical = String((prog && (prog.id || prog.code)) || programIdOrCode || 'regular').trim().toLowerCase();
    return canonical === 'regular';
  }

  /**
   * The default body parts configured on a program (empty when none are set).
   * @param {string} programIdOrCode
   * @returns {string[]}
   */
  getProgramDefaultBodyParts(programIdOrCode) {
    const prog = this.getClinicalProgramById(programIdOrCode);
    if (!prog || !Array.isArray(prog.defaultBodyParts)) return [];
    return prog.defaultBodyParts.map(part => String(part == null ? '' : part).trim()).filter(Boolean);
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

    if (this.isCloud && !this._programsCloudVerified) {
      try {
        await this.fetchClinicalProgramsFromCloud();
      } catch (_) {}
    }

    const currentPrograms = this.getClinicalPrograms(true);
    let id = (programData.id || programData.code || '').trim().toLowerCase();

    // Generate slug/id if new
    if (!id) {
      id = 'prog_' + Date.now().toString(36);
    }

    const existingIndex = currentPrograms.findIndex(p => p.id === id || p.code === id);
    const existing = existingIndex >= 0 ? currentPrograms[existingIndex] : null;

    const rawJunior = parseFloat(
      programData.juniorDoctorRate !== undefined
        ? programData.juniorDoctorRate
        : (programData.defaultDoctorRate !== undefined ? programData.defaultDoctorRate : (existing?.juniorDoctorRate ?? existing?.defaultDoctorRate ?? 0))
    ) || 0;
    const rawSenior = parseFloat(
      programData.seniorDoctorRate !== undefined
        ? programData.seniorDoctorRate
        : (programData.defaultDoctorRate !== undefined ? programData.defaultDoctorRate : (existing?.seniorDoctorRate ?? existing?.defaultDoctorRate ?? 0))
    ) || 0;

    const juniorDoctorRate = Math.max(0, rawJunior > 0 ? rawJunior : rawSenior);
    const seniorDoctorRate = Math.max(0, rawSenior > 0 ? rawSenior : rawJunior);

    // Doctor price is required: without it the program would pay 0 and the mistake
    // would only surface later in the doctor's monthly report.
    if (juniorDoctorRate <= 0 && seniorDoctorRate <= 0) {
      throw new Error('سعر البرنامج للطبيب مطلوب: يجب كتابة أجر الجلسة للممارس أو للأخصائي قبل حفظ البرنامج العلاجي.');
    }

    // Default body parts applied automatically when this program is selected.
    // Sending an explicit empty list clears them; omitting the field keeps the stored ones.
    let defaultBodyParts;
    if (programData.defaultBodyParts !== undefined) {
      const rawParts = Array.isArray(programData.defaultBodyParts) ? programData.defaultBodyParts : [];
      const seenParts = new Set();
      defaultBodyParts = [];
      rawParts.forEach(part => {
        const cleanPart = String(part == null ? '' : part).trim();
        if (cleanPart && !seenParts.has(cleanPart)) {
          seenParts.add(cleanPart);
          defaultBodyParts.push(cleanPart);
        }
      });
    } else {
      defaultBodyParts = Array.isArray(existing?.defaultBodyParts) ? [...existing.defaultBodyParts] : [];
    }

    const updatedProgram = {
      id,
      code: existing?.code || id,
      name,
      shortName: (programData.shortName || name).trim(),
      defaultPatientPrice: Math.max(0, parseFloat(programData.defaultPatientPrice) || 0),
      defaultBodyParts,
      juniorDoctorRate,
      seniorDoctorRate,
      defaultDoctorRate: juniorDoctorRate || seniorDoctorRate,
      icon: (programData.icon || existing?.icon || 'fa-solid fa-notes-medical').trim(),
      active: (id === 'regular') ? true : (programData.active !== undefined ? Boolean(programData.active) : (existing?.active !== false)),
      isBuiltIn: id === 'regular',
      order: programData.order !== undefined ? Number(programData.order) : (existing?.order || currentPrograms.length + 1)
    };

    let newPrograms;
    if (existingIndex >= 0) {
      newPrograms = [...currentPrograms];
      newPrograms[existingIndex] = updatedProgram;
    } else {
      newPrograms = [...currentPrograms, updatedProgram];
    }

    this.clinicalProgramsCache = newPrograms;
    this._programsCloudVerified = true;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
      await idbCache.set('ascpt_cached_clinical_programs', newPrograms);
    } catch (_) {}

    this._dispatchProgramsChange(this.getClinicalPrograms(true));

    try {
      const nowIso = new Date().toISOString();
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: nowIso
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await this._bumpProgramsSyncVersion(id, existingIndex >= 0 ? 'updated' : 'created', nowIso);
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

    if (this.isCloud && !this._programsCloudVerified) {
      try {
        await this.fetchClinicalProgramsFromCloud();
      } catch (_) {}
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
    this._programsCloudVerified = true;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
      await idbCache.set('ascpt_cached_clinical_programs', newPrograms);
    } catch (_) {}

    this._dispatchProgramsChange(this.getClinicalPrograms(true));

    try {
      const nowIso = new Date().toISOString();
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: nowIso
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await this._bumpProgramsSyncVersion(cleanId, active ? 'activated' : 'deactivated', nowIso);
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

    if (this.isCloud && !this._programsCloudVerified) {
      try {
        await this.fetchClinicalProgramsFromCloud();
      } catch (_) {}
    }

    const currentPrograms = this.getClinicalPrograms(true);
    const targetProgram = currentPrograms.find(p => p.id === cleanId || p.code === cleanId);
    if (!targetProgram) {
      throw new Error('البرنامج العلاجي غير موجود.');
    }

    // Archive instead of physically removing the catalog record.
    // Historical sessions keep resolving their stored program ID to the last-known metadata.
    const nowIso = new Date().toISOString();
    const newPrograms = currentPrograms.map(p => (
      p.id === cleanId || p.code === cleanId
        ? { ...p, active: false, deletedAt: nowIso }
        : p
    ));
    this.clinicalProgramsCache = newPrograms;
    this._programsCloudVerified = true;
    try {
      localStorage.setItem('ascpt_cached_clinical_programs', JSON.stringify(newPrograms));
      await idbCache.set('ascpt_cached_clinical_programs', newPrograms);
    } catch (_) {}

    this._dispatchProgramsChange(this.getClinicalPrograms(true));

    try {
      await setDoc(doc(firestoreDb, 'clinical_options', 'programs'), {
        items: newPrograms,
        updatedAt: nowIso
      }, { merge: true });
      this._suppressNextOwnProgramsVersionEvent = true;
      await this._bumpProgramsSyncVersion(cleanId, 'deleted', nowIso);
    } catch (err) {
      console.warn('Firestore deleteClinicalProgram error:', err.message);
    }

    return targetProgram;
  }

}

export const TherapeuticProgramsManager = DbProgramsManager;
