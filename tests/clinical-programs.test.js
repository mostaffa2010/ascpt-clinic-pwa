import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// ========================================================
// ASCPT Unit Tests: Dynamic Clinical Programs & Dynamic Pricing Engine
// Phase 1: Data Schema, Seeding, In-Memory/IDB Caching, and Backward Compatibility
// ========================================================

import assert from 'node:assert/strict';
import { CLINIC_CONFIG, DEFAULT_CLINICAL_PROGRAMS } from '../js/clinic-config.js';

console.log('--- Running ASCPT Unit Tests: Dynamic Clinical Programs & Pricing (Phase 1) ---');

// 1. Verify Default Constants & Configuration Integrity
console.log('Scenario 1: Default Clinical Programs schema and baseline integrity');
assert.ok(Array.isArray(DEFAULT_CLINICAL_PROGRAMS), 'DEFAULT_CLINICAL_PROGRAMS must be an array');
assert.equal(DEFAULT_CLINICAL_PROGRAMS.length, 1, 'Must seed exactly 1 initial base program (regular)');

const expectedIds = ['regular'];
DEFAULT_CLINICAL_PROGRAMS.forEach((prog, index) => {
  assert.equal(prog.id, expectedIds[index], `Program at index ${index} must have id ${expectedIds[index]}`);
  assert.equal(prog.code, expectedIds[index], `Program at index ${index} must have code ${expectedIds[index]}`);
  assert.ok(typeof prog.name === 'string' && prog.name.length > 0, 'Program must have a non-empty name');
  assert.ok(typeof prog.shortName === 'string' && prog.shortName.length > 0, 'Program must have a shortName');
  assert.ok(typeof prog.icon === 'string' && prog.icon.startsWith('fa-'), 'Program must specify a FontAwesome icon');
  assert.equal(prog.active, true, 'Default program must be active');
  assert.equal(prog.isBuiltIn, true, 'Default program must be marked as isBuiltIn');
  assert.equal(prog.order, index + 1, 'Program order must be sequential starting at 1');
  assert.equal(typeof prog.defaultPatientPrice, 'number', 'defaultPatientPrice must be a number');
  assert.equal(typeof prog.juniorDoctorRate, 'number', 'juniorDoctorRate must be a number');
  assert.equal(typeof prog.seniorDoctorRate, 'number', 'seniorDoctorRate must be a number');
  assert.equal(typeof prog.defaultDoctorRate, 'number', 'defaultDoctorRate must be a number');
});

assert.deepEqual(CLINIC_CONFIG.defaultClinicalPrograms, DEFAULT_CLINICAL_PROGRAMS, 'CLINIC_CONFIG must export defaultClinicalPrograms matching DEFAULT_CLINICAL_PROGRAMS');
console.log('✓ Scenario 1 passed: Default Clinical Programs schema and baseline integrity verified.');

// 2. Simulation of DBService getClinicalPrograms & Caching Logic
console.log('Scenario 2: Retrieval, sorting, and built-in protection logic');

class MockProgramsStore {
  constructor() {
    this.cache = null;
    this.storage = {};
    this.firestoreDoc = null;
  }

  getClinicalPrograms(includeInactive = false) {
    let list = this.cache;
    if (!Array.isArray(list) || list.length === 0) {
      const stored = this.storage['ascpt_cached_clinical_programs'];
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            list = parsed;
            this.cache = list;
          }
        } catch (_) {}
      }
    }

    const defaultPrograms = CLINIC_CONFIG.defaultClinicalPrograms || DEFAULT_CLINICAL_PROGRAMS || [];

    if (!Array.isArray(list) || list.length === 0) {
      list = defaultPrograms.map(p => ({ ...p }));
      this.cache = list;
    }

    const existingIds = new Set(list.map(p => (p.id || p.code || '').toLowerCase()));
    let needsMerge = false;
    defaultPrograms.forEach(def => {
      if (!existingIds.has(def.id.toLowerCase())) {
        list.push({ ...def });
        existingIds.add(def.id.toLowerCase());
        needsMerge = true;
      }
    });

    if (needsMerge) {
      this.storage['ascpt_cached_clinical_programs'] = JSON.stringify(list);
    }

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

    let match = programs.find(p => (p.id && p.id.toLowerCase() === clean) || (p.code && p.code.toLowerCase() === clean));
    if (match) return match;

    if (clean === 'pediatric' || clean === 'أطفال') {
      return programs.find(p => p.id === 'quadriplegia' || p.code === 'quadriplegia') || null;
    }
    if (clean === 'general' || clean === 'عادي' || clean === 'عظام') {
      return programs.find(p => p.id === 'regular' || p.code === 'regular') || null;
    }
    if (clean === 'اعوجاج' || clean === 'جنف') {
      return programs.find(p => p.id === 'scoliosis' || p.code === 'scoliosis') || null;
    }
    if (clean === 'شلل نصفي' || clean === 'تأهيل عصبي') {
      return programs.find(p => p.id === 'hemiplegia' || p.code === 'hemiplegia') || null;
    }
    if (clean === 'شلل رباعي') {
      return programs.find(p => p.id === 'quadriplegia' || p.code === 'quadriplegia') || null;
    }

    return programs.find(p => (p.name && p.name.toLowerCase().includes(clean)) || (p.shortName && p.shortName.toLowerCase().includes(clean))) || null;
  }

  async saveClinicalProgram(programData) {
    if (!programData || typeof programData !== 'object') {
      throw new Error('بيانات البرنامج العلاجي غير صالحة.');
    }

    const name = (programData.name || '').trim();
    if (!name) {
      throw new Error('اسم البرنامج العلاجي مطلوب.');
    }

    const currentPrograms = this.getClinicalPrograms(true);
    let id = (programData.id || programData.code || '').trim().toLowerCase();

    if (!id) {
      id = 'prog_' + Math.random().toString(36).substring(2, 9);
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
      active: programData.active !== undefined ? Boolean(programData.active) : (existing?.active !== false),
      isBuiltIn: Boolean(existing?.isBuiltIn || programData.isBuiltIn),
      order: programData.order !== undefined ? Number(programData.order) : (existing?.order || currentPrograms.length + 1)
    };

    let newPrograms;
    if (existingIndex >= 0) {
      newPrograms = [...currentPrograms];
      newPrograms[existingIndex] = updatedProgram;
    } else {
      newPrograms = [...currentPrograms, updatedProgram];
    }

    this.cache = newPrograms;
    this.storage['ascpt_cached_clinical_programs'] = JSON.stringify(newPrograms);
    this.firestoreDoc = { items: newPrograms, updatedAt: new Date().toISOString() };

    return updatedProgram;
  }

  async toggleClinicalProgramStatus(programId, active) {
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

    this.cache = newPrograms;
    this.storage['ascpt_cached_clinical_programs'] = JSON.stringify(newPrograms);
    this.firestoreDoc = { items: newPrograms, updatedAt: new Date().toISOString() };

    return newPrograms[targetIndex];
  }

  async deleteClinicalProgram(programId) {
    const cleanId = (programId || '').trim().toLowerCase();
    if (cleanId === 'regular') {
      throw new Error('لا يمكن حذف البرنامج العام الأساسي للمركز.');
    }

    const currentPrograms = this.getClinicalPrograms(true);
    const targetProgram = currentPrograms.find(p => p.id === cleanId || p.code === cleanId);
    if (!targetProgram) {
      throw new Error('البرنامج العلاجي غير موجود.');
    }

    const newPrograms = currentPrograms.filter(p => p.id !== cleanId && p.code !== cleanId);
    this.cache = newPrograms;
    this.storage['ascpt_cached_clinical_programs'] = JSON.stringify(newPrograms);
    this.firestoreDoc = { items: newPrograms, updatedAt: new Date().toISOString() };

    return targetProgram;
  }

  resolveDoctorRate(docObj, programIdOrCode) {
    if (!docObj) docObj = {};
    const cleanCode = (programIdOrCode || 'regular').trim().toLowerCase();

    // 1. First Priority: Check explicit custom rates on doctor profile
    let customRate = 0;
    if (cleanCode === 'regular') {
      if (typeof docObj.regularSessionRate === 'number' && docObj.regularSessionRate > 0) {
        customRate = docObj.regularSessionRate;
      }
    } else if (cleanCode === 'scoliosis') {
      if (typeof docObj.scoliosisRate === 'number' && docObj.scoliosisRate > 0) {
        customRate = docObj.scoliosisRate;
      }
    } else if (cleanCode === 'hemiplegia') {
      if (typeof docObj.hemiplegiaRate === 'number' && docObj.hemiplegiaRate > 0) {
        customRate = docObj.hemiplegiaRate;
      }
    } else if (cleanCode === 'quadriplegia' || cleanCode === 'pediatric') {
      if (typeof docObj.quadriplegiaRate === 'number' && docObj.quadriplegiaRate > 0) {
        customRate = docObj.quadriplegiaRate;
      } else if (typeof docObj.pediatricRate === 'number' && docObj.pediatricRate > 0) {
        customRate = docObj.pediatricRate;
      }
    } else if (cleanCode === 'special' || cleanCode === 'custom_special') {
      if (typeof docObj.specialSessionRate === 'number' && docObj.specialSessionRate > 0) {
        customRate = docObj.specialSessionRate;
      }
    }

    if (customRate > 0) {
      return customRate;
    }

    // 2. Default Fallback: Fetch program from clinical catalog and resolve by doctor seniorityLevel
    const prog = this.getClinicalProgramById(cleanCode);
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

    if (cleanCode === 'special' || cleanCode === 'custom_special') {
      if (typeof docObj.specialSessionRate === 'number' && docObj.specialSessionRate > 0) {
        return docObj.specialSessionRate;
      }
    }

    return 0;
  }
}

const store = new MockProgramsStore();
const activeList = store.getClinicalPrograms();
assert.equal(activeList.length, 1, 'Should initially return 1 active base program');
assert.equal(activeList[0].id, 'regular');

// Verify built-in safety when custom storage has partial records
store.storage['ascpt_cached_clinical_programs'] = JSON.stringify([
  { id: 'scoliosis', name: 'Scoliosis Custom', code: 'scoliosis', order: 1 }
]);
store.cache = null;
const recoveredList = store.getClinicalPrograms(true);
assert.equal(recoveredList.length, 2, 'Must automatically restore missing built-in regular program');
assert.ok(recoveredList.some(p => p.id === 'regular'), 'Regular must be recovered');
assert.ok(recoveredList.some(p => p.id === 'scoliosis'), 'Scoliosis custom must be retained');
console.log('✓ Scenario 2 passed: Retrieval, sorting, and built-in protection verified.');

// 3. Scenario: Legacy Alias Resolution
console.log('Scenario 3: Legacy aliases and Arabic clinical lookup');
const store3 = new MockProgramsStore();
store3.storage['ascpt_cached_clinical_programs'] = JSON.stringify([
  { id: 'regular', name: 'تأهيل عام / عظام', code: 'regular' },
  { id: 'scoliosis', name: 'Scoliosis', code: 'scoliosis' },
  { id: 'hemiplegia', name: 'Hemiplegia', code: 'hemiplegia' }
]);
store3.cache = null;
assert.equal(store3.getClinicalProgramById('general')?.id, 'regular');
assert.equal(store3.getClinicalProgramById('عادي')?.id, 'regular');
assert.equal(store3.getClinicalProgramById('عظام')?.id, 'regular');
assert.equal(store3.getClinicalProgramById('اعوجاج')?.id, 'scoliosis');
assert.equal(store3.getClinicalProgramById('جنف')?.id, 'scoliosis');
assert.equal(store3.getClinicalProgramById('شلل نصفي')?.id, 'hemiplegia');
assert.equal(store3.getClinicalProgramById('تأهيل عصبي')?.id, 'hemiplegia');
assert.equal(store3.getClinicalProgramById('non_existent'), null);
console.log('✓ Scenario 3 passed: Legacy aliases and Arabic clinical lookup verified.');

// 4. Scenario: Dynamic Program Addition & Price Updates
console.log('Scenario 4: Adding new programs and updating prices dynamically');
const store4 = new MockProgramsStore();

// A. Add new program with Junior and Senior doctor pricing
const newProg = await store4.saveClinicalProgram({
  name: 'إصابات الملاعب والتأهيل الرياضي',
  shortName: 'إصابات ملاعب',
  defaultPatientPrice: 250,
  juniorDoctorRate: 60,
  seniorDoctorRate: 90,
  icon: 'fa-solid fa-person-running',
  order: 5
});

assert.ok(newProg.id.startsWith('prog_'), 'Custom program must be assigned an id');
assert.equal(newProg.name, 'إصابات الملاعب والتأهيل الرياضي');
assert.equal(newProg.defaultPatientPrice, 250);
assert.equal(newProg.juniorDoctorRate, 60);
assert.equal(newProg.seniorDoctorRate, 90);
assert.equal(newProg.defaultDoctorRate, 60, 'defaultDoctorRate provides backward-compatible fallback');
assert.equal(newProg.order, 5);

// Verify total active programs is now 2
const updatedList = store4.getClinicalPrograms();
assert.equal(updatedList.length, 2, 'Should now have 2 active programs');
assert.equal(updatedList[1].name, 'إصابات الملاعب والتأهيل الرياضي');

// B. Update existing built-in program price
const updatedReg = await store4.saveClinicalProgram({
  id: 'regular',
  name: 'تأهيل عام / عظام',
  shortName: 'تأهيل عام',
  defaultPatientPrice: 200,
  juniorDoctorRate: 50,
  seniorDoctorRate: 80
});
assert.equal(updatedReg.id, 'regular');
assert.equal(updatedReg.defaultPatientPrice, 200);
assert.equal(updatedReg.juniorDoctorRate, 50);
assert.equal(updatedReg.seniorDoctorRate, 80);
assert.equal(updatedReg.defaultDoctorRate, 50);
assert.equal(updatedReg.isBuiltIn, true, 'Must preserve isBuiltIn flag');

const fetchedReg = store4.getClinicalProgramById('regular');
assert.equal(fetchedReg.defaultPatientPrice, 200);
assert.equal(fetchedReg.juniorDoctorRate, 50);
assert.equal(fetchedReg.seniorDoctorRate, 80);

// C. Verify validation rejects empty names
await assert.rejects(
  () => store4.saveClinicalProgram({ name: '   ' }),
  { message: 'اسم البرنامج العلاجي مطلوب.' }
);

console.log('✓ Scenario 4 passed: Adding new programs and updating prices verified.');

// 5. Scenario: Program Deactivation and Protection of Core Program
console.log('Scenario 5: Soft-deactivation and core program protection');
const store5 = new MockProgramsStore();
await store5.saveClinicalProgram({
  id: 'hemiplegia',
  name: 'Hemiplegia',
  code: 'hemiplegia',
  juniorDoctorRate: 60,
  seniorDoctorRate: 60
});

// Attempt to deactivate core regular program -> must fail
await assert.rejects(
  () => store5.toggleClinicalProgramStatus('regular', false),
  { message: 'لا يمكن تعطيل البرنامج العام الأساسي.' }
);

// Deactivate a specialized program
await store5.toggleClinicalProgramStatus('hemiplegia', false);

const listAfterDeactivation = store5.getClinicalPrograms(false);
assert.equal(listAfterDeactivation.length, 1, 'Active list should now only contain regular program');
assert.ok(!listAfterDeactivation.some(p => p.id === 'hemiplegia'), 'Hemiplegia must not be in active list');

const fullListIncludingInactive = store5.getClinicalPrograms(true);
assert.equal(fullListIncludingInactive.length, 2, 'Full list must retain deactivated program');
const hemiProg = fullListIncludingInactive.find(p => p.id === 'hemiplegia');
assert.equal(hemiProg.active, false, 'Hemiplegia must have active=false');

// Reactivate
await store5.toggleClinicalProgramStatus('hemiplegia', true);
assert.equal(store5.getClinicalPrograms(false).length, 2, 'Reactivated program must return to active list');

console.log('✓ Scenario 5 passed: Soft-deactivation and core protection verified.');


// ================= Phase 2: Admin Management UI Guardrails =================
console.log('Scenario 6: Admin Programs Management UI & Modal Elements Guardrail');
const htmlPath = path.join(rootDir, 'index.html');
const htmlContent = fs.readFileSync(htmlPath, 'utf-8');

// Assert card-admin-programs-management exists
assert.ok(htmlContent.includes('id="card-admin-programs-management"'), 'card-admin-programs-management must exist in index.html');
assert.ok(htmlContent.includes('id="btn-admin-add-program"'), 'btn-admin-add-program must exist in index.html');
assert.ok(htmlContent.includes('id="admin-programs-cards-container"'), 'admin-programs-cards-container must exist in index.html');

// Assert modal-admin-program exists and contains all required form fields
assert.ok(htmlContent.includes('id="modal-admin-program"'), 'modal-admin-program must exist in index.html');
assert.ok(htmlContent.includes('id="admin-prog-id"'), 'admin-prog-id hidden input must exist');
assert.ok(htmlContent.includes('id="admin-prog-is-builtin"'), 'admin-prog-is-builtin hidden input must exist');
assert.ok(htmlContent.includes('id="admin-prog-name"'), 'admin-prog-name input must exist');
assert.ok(htmlContent.includes('id="admin-prog-short-name"'), 'admin-prog-short-name input must exist');
assert.ok(htmlContent.includes('id="admin-prog-patient-price"'), 'admin-prog-patient-price input must exist');
assert.ok(htmlContent.includes('id="admin-prog-junior-rate"'), 'admin-prog-junior-rate input must exist');
assert.ok(htmlContent.includes('id="admin-prog-senior-rate"'), 'admin-prog-senior-rate input must exist');
assert.ok(htmlContent.includes('id="admin-prog-doctor-rate"'), 'admin-prog-doctor-rate hidden input must exist');
assert.ok(htmlContent.includes('id="admin-prog-icon"'), 'admin-prog-icon select must exist');
assert.ok(htmlContent.includes('id="btn-select-admin-prog-icon"'), 'btn-select-admin-prog-icon trigger must exist');
assert.ok(htmlContent.includes('data-open-picker="admin-prog-icon"'), 'btn-select-admin-prog-icon must use data-open-picker="admin-prog-icon"');
assert.ok(htmlContent.includes('id="btn-save-admin-program"'), 'btn-save-admin-program must exist');

// Strict Zero Native Controls in program modal
const modalProgMatch = htmlContent.match(/<div[^>]*id=["']modal-admin-program["'][\s\S]*?<\/div>\s*<\/div>\s*<\/div>/);
assert.ok(modalProgMatch, 'modal-admin-program block must be extractable');
const modalProgHtml = modalProgMatch[0];
assert.ok(!modalProgHtml.includes('type="date"'), 'modal-admin-program must not contain native date pickers');
assert.ok(modalProgHtml.includes('custom-select-wrapper'), 'modal-admin-program must wrap select in custom-select-wrapper');
console.log('✓ Scenario 6 passed: Admin Programs Management UI & Modal Elements verified.');

console.log('Scenario 7: Admin UI Methods and Event Wiring Parity in audit.js');
const auditJsPath = path.join(rootDir, 'js/audit.js');
const auditJsContent = fs.readFileSync(auditJsPath, 'utf-8');

// Assert audit.js methods exist
assert.ok(auditJsContent.includes('async loadClinicalPrograms()'), 'audit.js must implement loadClinicalPrograms()');
assert.ok(auditJsContent.includes('openProgramModal(program = null)'), 'audit.js must implement openProgramModal()');
assert.ok(auditJsContent.includes('async handleSaveProgram()'), 'audit.js must implement handleSaveProgram()');
assert.ok(auditJsContent.includes('async toggleProgramStatus('), 'audit.js must implement toggleProgramStatus()');

// Assert event bindings exist in bindEvents()
assert.ok(auditJsContent.includes("btn-admin-add-program"), 'audit.js must wire btn-admin-add-program');
assert.ok(auditJsContent.includes("btn-save-admin-program"), 'audit.js must wire btn-save-admin-program');
assert.ok(auditJsContent.includes(".btn-edit-program"), 'audit.js must handle .btn-edit-program click');
assert.ok(auditJsContent.includes(".btn-toggle-program-status"), 'audit.js must handle .btn-toggle-program-status click');

// Assert audit logging is invoked
assert.ok(auditJsContent.includes("db.logAudit"), 'audit.js must log audit events for program changes');
console.log('✓ Scenario 7 passed: Admin UI Methods and Event Wiring Parity verified.');

console.log('Scenario 8: Admin Stylesheet Specificity & Responsive Design Guardrail');
const adminCssPath = path.join(rootDir, 'css/views/admin.css');
const adminCssContent = fs.readFileSync(adminCssPath, 'utf-8');

// Assert admin.css defines program cards grid and responsive rules
assert.ok(adminCssContent.includes('.admin-programs-grid'), 'admin.css must define .admin-programs-grid');
assert.ok(adminCssContent.includes('.admin-program-card'), 'admin.css must define .admin-program-card');
assert.ok(adminCssContent.includes('.admin-prog-pricing-box'), 'admin.css must define .admin-prog-pricing-box');
assert.ok(adminCssContent.includes('#card-admin-programs-management'), 'admin.css must scope #card-admin-programs-management in mobile media queries');

// Strict Zero !important in admin.css additions
const cleanAdminCss = adminCssContent.replace(/\/\*[\s\S]*?\*\//g, "");
assert.ok(!cleanAdminCss.includes('!important'), 'css/views/admin.css must have zero !important rules');
console.log('✓ Scenario 8 passed: Admin Stylesheet Specificity & Responsive Design verified.');

// Scenario 9: Doctor Rate Resolution — Priority of Doctor Profile vs Program Seniority Fallback
console.log('Scenario 9: Doctor Rate Resolution — Priority of Doctor Profile vs Program Seniority Fallback');
const store9 = new MockProgramsStore();

// Setup programs with Junior and Senior pricing matching user\'s real setup
await store9.saveClinicalProgram({
  id: 'regular',
  name: 'تأهيل عام / عظام',
  juniorDoctorRate: 40,
  seniorDoctorRate: 50
});
await store9.saveClinicalProgram({
  id: 'scoliosis',
  name: 'Scoliosis (اعوجاج العمود الفقري)',
  juniorDoctorRate: 80,
  seniorDoctorRate: 80
});

// Case A: Doctor with custom rate > 0 -> MUST take priority
const docWithCustom = {
  name: 'د. أحمد',
  seniorityLevel: 'junior',
  regularSessionRate: 45,
  scoliosisRate: 90
};
assert.equal(store9.resolveDoctorRate(docWithCustom, 'regular'), 45, 'Custom rate takes priority over program junior rate');
assert.equal(store9.resolveDoctorRate(docWithCustom, 'scoliosis'), 90, 'Custom rate takes priority over program scoliosis rate');

// Case B: Doctor with empty/0 rates (e.g. Dr. Mostafa) as Junior -> MUST fallback to program juniorDoctorRate (40 EGP)
const docJuniorEmpty = {
  name: 'د. مصطفى',
  seniorityLevel: 'junior',
  regularSessionRate: 0,
  scoliosisRate: 0
};
assert.equal(store9.resolveDoctorRate(docJuniorEmpty, 'regular'), 40, 'Empty custom rate falls back to program junior rate (40 EGP)');
assert.equal(store9.resolveDoctorRate(docJuniorEmpty, 'scoliosis'), 80, 'Empty custom rate falls back to program junior scoliosis rate (80 EGP)');

// Case C: Doctor with empty/0 rates as Senior -> MUST fallback to program seniorDoctorRate (50 EGP)
const docSeniorEmpty = {
  name: 'د. سارة',
  seniorityLevel: 'senior',
  regularSessionRate: 0,
  scoliosisRate: 0
};
assert.equal(store9.resolveDoctorRate(docSeniorEmpty, 'regular'), 50, 'Empty custom rate falls back to program senior rate (50 EGP)');
assert.equal(store9.resolveDoctorRate(docSeniorEmpty, 'scoliosis'), 80, 'Empty custom rate falls back to program senior scoliosis rate (80 EGP)');

// Case D: Verify financial modules resolve dues through central logic
// (via calculateDoctorSessionDues wrapper, which internally uses
// resolveSessionProgram + resolveDoctorRate — see js/db.js:5307-5308)
const financeMonthlyPath = path.join(rootDir, 'js/finance-monthly.js');
const financeContent = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf-8') + (fs.existsSync(financeMonthlyPath) ? '\n' + fs.readFileSync(financeMonthlyPath, 'utf-8') : '');
assert.ok(financeContent.includes("db.calculateDoctorSessionDues(docObj,"), 'finance.js must resolve dues through central logic');

const docDashContent = fs.readFileSync(path.join(rootDir, 'js/doctor-dashboard.js'), 'utf-8');
assert.ok(docDashContent.includes("db.calculateDoctorSessionDues(docInfo,"), 'doctor-dashboard.js must resolve dues through central logic');

const exportContent = fs.readFileSync(path.join(rootDir, 'js/export.js'), 'utf-8');
assert.ok(exportContent.includes("db.calculateDoctorSessionDues(docObj,"), 'export.js must resolve dues through central logic');

console.log('✓ Scenario 9 passed: Doctor rate priority and seniority fallback verified.');

// Scenario 10: Dynamic Reception Programs List & Auto-Pricing Guardrail (Phase 3)
console.log('Scenario 10: Dynamic Reception Programs List & Auto-Pricing Guardrail (Phase 3)');
const store10 = new MockProgramsStore();

// A. Assert session-program-segmented-container exists in index.html
const htmlPath10 = path.join(rootDir, 'index.html');
const html10 = fs.readFileSync(htmlPath10, 'utf-8');
assert.ok(html10.includes('id="session-program-segmented-container"'), 'session-program-segmented-container must exist in index.html');
assert.ok(html10.includes('id="session-program-badge-hint"'), 'session-program-badge-hint must exist in index.html');

// B. Simulation of dynamic generation of radio options for reception
const activeProgs = store10.getClinicalPrograms(false);
assert.equal(activeProgs.length, 1, 'Initial active base program count is 1');

// Add a custom active program
await store10.saveClinicalProgram({
  id: 'spine_rehab',
  name: 'تأهيل إصابات العمود الفقري المتقدم',
  shortName: 'تأهيل فقري متقدم',
  defaultPatientPrice: 300,
  juniorDoctorRate: 70,
  seniorDoctorRate: 100
});
const activeAfterAdd = store10.getClinicalPrograms(false);
assert.equal(activeAfterAdd.length, 2, 'Must dynamically include the newly added program');

// Deactivate a program (e.g. spine_rehab)
await store10.toggleClinicalProgramStatus('spine_rehab', false);
const activeAfterDeact = store10.getClinicalPrograms(false);
assert.equal(activeAfterDeact.length, 1, 'Must exclude the deactivated program');
assert.ok(!activeAfterDeact.some(p => p.id === 'spine_rehab'), 'Deactivated program must not appear in reception list');

// C. Verify auto-pricing logic
function computeSessionAutoPrice(programId, payType = 'cash', existingAmount = '') {
  const prog = store10.getClinicalProgramById(programId);
  if (!prog) return existingAmount;
  if (payType === 'cash' && typeof prog.defaultPatientPrice === 'number' && prog.defaultPatientPrice > 0) {
    return prog.defaultPatientPrice;
  }
  return existingAmount;
}

// 1. Program with price > 0 (300 EGP) auto-fills price
assert.equal(computeSessionAutoPrice('تأهيل فقري متقدم', 'cash', ''), 300, 'Program with price > 0 must auto-fill');
// 2. Program with price == 0 (regular) preserves existing/empty amount
assert.equal(computeSessionAutoPrice('regular', 'cash', '120'), '120', 'Program with price 0 must preserve existing/manual amount');
// 3. Insurance session preserves copay/empty amount
assert.equal(computeSessionAutoPrice('تأهيل فقري متقدم', 'insurance', '0'), '0', 'Insurance sessions preserve copay');

// D. Verify sessions.js implements Phase 3 dynamic methods and event delegation
const sessionsJsPath = path.join(rootDir, 'js/sessions.js');
const sessionsJsContent = fs.readFileSync(sessionsJsPath, 'utf-8');
assert.ok(sessionsJsContent.includes('renderSessionProgramsList('), 'sessions.js must implement renderSessionProgramsList');
assert.ok(sessionsJsContent.includes('onSessionProgramChanged('), 'sessions.js must implement onSessionProgramChanged');
assert.ok(sessionsJsContent.includes('updateSessionProgramHintBadge()'), 'sessions.js must implement updateSessionProgramHintBadge');
assert.ok(sessionsJsContent.includes('session-program-segmented-container'), 'sessions.js must bind container delegation');

// E. Verify audit.js triggers renderSessionProgramsList on save or toggle
const auditJsPath10 = path.join(rootDir, 'js/audit.js');
const auditJsContent10 = fs.readFileSync(auditJsPath10, 'utf-8');
assert.ok(auditJsContent10.includes('this.app?.sessionsManager?.renderSessionProgramsList'), 'audit.js must trigger renderSessionProgramsList on program mutations');

console.log('✓ Scenario 10 passed: Dynamic reception programs list and auto-pricing guardrails verified.');

// -------------------------------------------------------------
// Scenario 11: Dynamic Clinical Sheets & Patient Cards Guardrail (Phase 4)
// -------------------------------------------------------------
console.log('Scenario 11: Dynamic Clinical Sheets & Patient Cards Guardrail (Phase 4)');

const store11 = new MockProgramsStore();
await store11.saveClinicalProgram({
  name: 'تأهيل إصابات الملاعب والرباط الصليبي',
  shortName: 'إصابات ملاعب',
  code: 'sports_acl',
  icon: 'fa-solid fa-person-running',
  defaultPatientPrice: 280,
  defaultDoctorRate: 90,
  doctorRateJunior: 75,
  doctorRateSenior: 95
});

// A. Verify dynamic generation of Clinical Sheet & Patient Modal options
const activeProgs11 = store11.getClinicalPrograms(true);
assert.ok(activeProgs11.some(p => p.shortName === 'إصابات ملاعب'), 'Custom program must be present in active programs list');

function simulateRenderProgramsHTML(radioName, selectedProg) {
  return activeProgs11.map(prog => {
    const val = prog.id || prog.code;
    const isChecked = (val === selectedProg || prog.code === selectedProg);
    const icon = prog.icon || 'fa-solid fa-notes-medical';
    const label = prog.shortName || prog.name;
    return `<input type="radio" name="${radioName}" value="${val}" ${isChecked ? 'checked' : ''}><span class="label">${label}</span><i class="${icon}"></i>`;
  }).join('\n');
}

const sheetHtml11 = simulateRenderProgramsHTML('sheet-program-type', 'sports_acl');
assert.ok(sheetHtml11.includes('value="sports_acl" checked'), 'Custom program must be selected when passed to sheet options renderer');
assert.ok(sheetHtml11.includes('fa-solid fa-person-running'), 'Custom program icon must be rendered in sheet options');

const modalHtml11 = simulateRenderProgramsHTML('p-program-type', 'regular');
assert.ok(modalHtml11.includes('value="regular" checked'), 'Regular program must be selected when passed to modal options renderer');
assert.ok(modalHtml11.includes('value="sports_acl"'), 'Custom program must be available in modal options');

// B. Verify getPatientTreatedAreaDisplay with custom clinical programs
function simulateGetPatientTreatedAreaDisplay(p) {
  if (!p) return { text: 'لم تحدد الأعضاء بعد', icon: 'fa-solid fa-bone', badgeClass: 'prog-regular' };
  const rawProg = (p.programType === 'pediatric') ? 'quadriplegia' : (p.programType || p.clinicalSheet?.programType || 'regular');
  const progObj = store11.getClinicalProgramById(rawProg);
  const prog = progObj?.id || rawProg;
  const pParts = Array.isArray(p.bodyParts) && p.bodyParts.length > 0 ? p.bodyParts : [];
  const hasParts = pParts.length > 0;
  const partsText = pParts.join(' • ');

  if (prog === 'quadriplegia') {
    return { text: hasParts ? `Quadriplegia • ${partsText}` : 'Quadriplegia', icon: 'fa-solid fa-wheelchair', badgeClass: 'prog-quadriplegia' };
  }
  if (prog === 'hemiplegia') {
    return { text: hasParts ? `Hemiplegia • ${partsText}` : 'Hemiplegia', icon: 'fa-solid fa-brain', badgeClass: 'prog-hemiplegia' };
  }
  if (prog === 'scoliosis') {
    return { text: hasParts ? `Scoliosis • ${partsText}` : 'Scoliosis', icon: 'fa-solid fa-arrows-split-up-and-left', badgeClass: 'prog-scoliosis' };
  }
  if (prog !== 'regular' && progObj) {
    const displayName = progObj.shortName || progObj.name || prog;
    return {
      text: hasParts ? `${displayName} • ${partsText}` : displayName,
      icon: progObj.icon || 'fa-solid fa-notes-medical',
      badgeClass: `prog-${progObj.id || 'custom'}`
    };
  }
  return { text: hasParts ? partsText : 'لم تحدد الأعضاء بعد', icon: 'fa-solid fa-bone', badgeClass: 'prog-regular' };
}

// Test patient with custom program + body parts
const patCustom = { name: 'أحمد سعيد', programType: 'sports_acl', bodyParts: ['ركبة يمنى'] };
const dispCustom = simulateGetPatientTreatedAreaDisplay(patCustom);
assert.equal(dispCustom.text, 'إصابات ملاعب • ركبة يمنى', 'Card display must show custom program short name + parts');
assert.equal(dispCustom.icon, 'fa-solid fa-person-running', 'Card display must use custom program icon');
assert.equal(dispCustom.badgeClass, 'prog-sports_acl', 'Card display badgeClass must reflect program ID');

// Test patient with custom program without body parts
const patCustomNoParts = { name: 'عمر خالد', programType: 'sports_acl', bodyParts: [] };
const dispCustomNoParts = simulateGetPatientTreatedAreaDisplay(patCustomNoParts);
assert.equal(dispCustomNoParts.text, 'إصابات ملاعب', 'Card display must show custom program name when no parts');

// Test standard legacy programs compatibility
const patScoliosis = { name: 'سارة محمود', programType: 'scoliosis', bodyParts: ['عمود فقري'] };
const dispScoliosis = simulateGetPatientTreatedAreaDisplay(patScoliosis);
assert.equal(dispScoliosis.text, 'Scoliosis • عمود فقري');

const patRegular = { name: 'محمد علي', programType: 'regular', bodyParts: ['كتف أيمن'] };
const dispRegular = simulateGetPatientTreatedAreaDisplay(patRegular);
assert.equal(dispRegular.text, 'كتف أيمن');

// C. Verify index.html contains dynamic container IDs for sheet and patient modal
assert.ok(htmlContent.includes('id="sheet-program-segmented-container"'), 'index.html must have sheet-program-segmented-container');
assert.ok(htmlContent.includes('id="patient-modal-program-segmented-container"'), 'index.html must have patient-modal-program-segmented-container');

// D. Verify patients.js source code contracts for Phase 4
const patientsJsPath = path.join(rootDir, 'js/patients.js');
const patientsJsContent = fs.readFileSync(patientsJsPath, 'utf-8');
assert.ok(patientsJsContent.includes('renderSheetProgramsList('), 'patients.js must implement renderSheetProgramsList');
assert.ok(patientsJsContent.includes('renderPatientModalProgramsList('), 'patients.js must implement renderPatientModalProgramsList');
assert.ok(patientsJsContent.includes('renderAllProgramsLists()'), 'patients.js must implement renderAllProgramsLists');
assert.ok(patientsJsContent.includes('updateSheetProgramHint('), 'patients.js must implement updateSheetProgramHint');
assert.ok(patientsJsContent.includes('updateSheetProgramHeaderBadge('), 'patients.js must implement updateSheetProgramHeaderBadge');
assert.ok(patientsJsContent.includes('sheet-program-segmented-container'), 'patients.js must bind sheet container delegation');
assert.ok(patientsJsContent.includes('patient-modal-program-segmented-container'), 'patients.js must bind modal container');

// E. Verify audit.js triggers patientsManager.renderAllProgramsLists on save and toggle
const auditJsContent11 = fs.readFileSync(path.join(rootDir, 'js/audit.js'), 'utf-8');
assert.ok(auditJsContent11.includes('this.app?.patientsManager?.renderAllProgramsLists'), 'audit.js must trigger patientsManager.renderAllProgramsLists on program mutations');

// F. Verify css/views/patients.css responsive auto-fit grid and zero !important
const patientsCssPath = path.join(rootDir, 'css/views/patients.css');
const patientsCssContent = fs.readFileSync(patientsCssPath, 'utf-8');
assert.ok(patientsCssContent.includes('repeat(auto-fit, minmax('), 'css/views/patients.css must use responsive auto-fit grid for program segmented pills');
assert.ok(!patientsCssContent.includes('!important'), 'css/views/patients.css must have zero !important declarations');

console.log('✓ Scenario 11 passed: Dynamic Clinical Sheets & Patient Cards Guardrail (Phase 4) verified.');

// -------------------------------------------------------------
// Scenario 12: Program Deletion, Dynamic Doctor Rates & Unified Naming Guardrail
// -------------------------------------------------------------
console.log('Scenario 12: Program Deletion, Dynamic Doctor Rates & Unified Naming Guardrail');

const store12 = new MockProgramsStore();
await store12.saveClinicalProgram({
  name: 'تأهيل إصابات العمود الفقري المتقدم',
  shortName: 'تأهيل إصابات العمود الفقري المتقدم',
  code: 'spine_rehab',
  icon: 'fa-solid fa-bone',
  defaultPatientPrice: 350,
  defaultDoctorRate: 110,
  juniorDoctorRate: 90,
  seniorDoctorRate: 120
});

// A. Verify program deletion logic
let delError = null;
try {
  await store12.deleteClinicalProgram('regular');
} catch (e) {
  delError = e;
}
assert.ok(delError !== null, 'Attempting to delete regular program must throw error');
assert.ok(delError.message.includes('لا يمكن حذف البرنامج العام الأساسي'), 'Error must specify regular cannot be deleted');

// Delete custom program
const deletedProg = await store12.deleteClinicalProgram('spine_rehab');
assert.equal(deletedProg.id, 'spine_rehab', 'Deleted program must match requested ID');
assert.equal(store12.getClinicalProgramById('spine_rehab'), null, 'Deleted program must no longer exist in store');
assert.ok(!store12.getClinicalPrograms(true).some(p => p.id === 'spine_rehab'), 'Deleted program must not be in full catalog');

// B. Verify index.html dynamic doctor rates containers
assert.ok(htmlContent.includes('id="newuser-dynamic-rates-container"'), 'index.html must have newuser-dynamic-rates-container');
assert.ok(htmlContent.includes('id="shift-modal-dynamic-rates-container"'), 'index.html must have shift-modal-dynamic-rates-container');
assert.ok(htmlContent.includes('id="newuser-regular-rate"'), 'index.html must preserve static regular rate ID for DOM coupling map');
assert.ok(htmlContent.includes('id="shift-modal-regular-rate"'), 'index.html must preserve shift modal regular rate ID for DOM coupling map');

// C. Verify audit.js source code contracts for deletion, rate syncing, and unified naming
const auditJsContent12 = fs.readFileSync(path.join(rootDir, 'js/audit.js'), 'utf-8');
assert.ok(auditJsContent12.includes('deleteProgram('), 'audit.js must implement deleteProgram');
assert.ok(auditJsContent12.includes('btn-delete-program'), 'audit.js must bind btn-delete-program');
assert.ok(auditJsContent12.includes('renderNewUserProgramRates()'), 'audit.js must implement renderNewUserProgramRates');
assert.ok(auditJsContent12.includes('renderShiftModalProgramRates('), 'audit.js must implement renderShiftModalProgramRates');
assert.ok(auditJsContent12.includes('customProgramRates'), 'audit.js must collect and pass customProgramRates');

// G. Verify zero infinite recursion or self-calls in renderNewUserProgramRates
const renderNewUserMatch = auditJsContent12.match(/renderNewUserProgramRates\(\)\s*\{([\s\S]*?\n  \})/);
assert.ok(renderNewUserMatch, 'renderNewUserProgramRates method must be found in audit.js');
assert.ok(!renderNewUserMatch[1].includes('this.renderNewUserProgramRates('), 'renderNewUserProgramRates must never call itself recursively');

// D. Verify db.js deleteClinicalProgram implementation and customProgramRates priority
const programsDbFile = fs.existsSync(path.join(rootDir, 'js/therapeutic-programs.js')) ? path.join(rootDir, 'js/therapeutic-programs.js') : path.join(rootDir, 'js/db.js');
const progCode = fs.readFileSync(programsDbFile, 'utf-8');
const dbJsContent12 = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbJsContent12.includes('async deleteClinicalProgram('), 'db.js must implement deleteClinicalProgram');
assert.ok(progCode.includes('docObj.customProgramRates') || dbJsContent12.includes('docObj.customProgramRates'), 'resolveDoctorRate must check customProgramRates with highest priority');

// E. Verify api/admin/users.js handles customProgramRates in POST and PATCH
const apiUsersContent12 = fs.readFileSync(path.join(rootDir, 'api/admin/users.js'), 'utf-8');
assert.ok(apiUsersContent12.includes('customProgramRates'), 'api/admin/users.js must accept customProgramRates');
assert.ok(apiUsersContent12.match(/PATCH[\s\S]*?customProgramRates[\s\S]*?=\s*req\.body/), 'api/admin/users.js PATCH destructuring must include customProgramRates to prevent ReferenceError');
assert.ok(auditJsContent12.includes('renderShiftModalProgramRates(userObj, {}, true)'), 'audit.js must trigger quick price setting when toggling seniority level');

// F. Verify css/views/admin.css dynamic rates styling
const adminCssContent12 = fs.readFileSync(path.join(rootDir, 'css/views/admin.css'), 'utf-8');
assert.ok(adminCssContent12.includes('.admin-dynamic-rates-grid'), 'css/views/admin.css must define admin-dynamic-rates-grid');
const cleanAdminCss12 = adminCssContent12.replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!cleanAdminCss12.includes('!important'), 'css/views/admin.css must have zero !important declarations');

console.log('✓ Scenario 12 passed: Program Deletion, Dynamic Doctor Rates & Unified Naming Guardrail verified.');

console.log('===================================================================');
console.log('✓ All 12 ASCPT Dynamic Clinical Programs & Pricing Test Scenarios Passed (100%)!');
console.log('===================================================================');

