// ========================================================
// ASCPT - Clinical Options & Insurance Directory Module
// Clean Architecture Modularization
// ========================================================

import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  increment
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

import { firestoreDb } from './firebase-init.js';
import { CLINIC_CONFIG } from './clinic-config.js';

export class DbOptionsManager {
  constructor(dbService) {
    this.db = dbService;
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

  get clinicalProgramsCache() {
    return this.db.clinicalProgramsCache;
  }
  set clinicalProgramsCache(val) {
    this.db.clinicalProgramsCache = val;
  }

  get _optionsLoaded() {
    return this.db._optionsLoaded;
  }
  set _optionsLoaded(val) {
    this.db._optionsLoaded = val;
  }

  get _suppressNextOwnOptionsVersionEvent() {
    return this.db._suppressNextOwnOptionsVersionEvent;
  }
  set _suppressNextOwnOptionsVersionEvent(val) {
    this.db._suppressNextOwnOptionsVersionEvent = val;
  }

  get isCloud() {
    return this.db.isCloud;
  }

  ensureConnected() {
    return this.db.ensureConnected();
  }

  _runInflight(key, fn) {
    return this.db._runInflight(key, fn);
  }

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
        const storedProgramsVer = localStorage.getItem('ascpt_programs_cached_version') || localStorage.getItem('ascpt_programs_cached_sig');
        if (storedClinical && !this.clinicalOptionsCache) {
          this.clinicalOptionsCache = JSON.parse(storedClinical);
        }
        if (storedIns && !this.insuranceCompaniesCache) {
          this.insuranceCompaniesCache = JSON.parse(storedIns);
        }
        if (storedPrograms && !this.clinicalProgramsCache) {
          this.clinicalProgramsCache = JSON.parse(storedPrograms);
        }
        if (storedClinical && storedIns && storedPrograms && storedProgramsVer && this.db?._programsCloudVerified) {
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
            if (this.db) this.db._programsCloudVerified = true;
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
          let items = Array.isArray(pData?.items) ? pData.items : (Array.isArray(pData?.programs) ? pData.programs : null);
          if (items && items.length > 0) {
            items = items.filter(p => p && p.id !== 'quadriplegia' && p.code !== 'quadriplegia');
            anyProgramsFetched = true;
            this.clinicalProgramsCache = items;
            if (this.db) this.db._programsCloudVerified = true;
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
          if (typeof this.db?._dispatchProgramsChange === 'function') {
            this.db._dispatchProgramsChange(this.db.getClinicalPrograms(true));
          }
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

}
