// ========================================================
// ASCPT Regression Tests: Program Pricing Without Silent Defaults
// and the Single Body-Part Rule
//
// Pins three agreed rules:
//   1. No hardcoded last-resort doctor rate anywhere: an unconfigured rate pays 0.
//   2. A treatment program cannot be saved without a doctor price.
//   3. The body-part field is visible for every program and required only for
//      the orthopedic ('regular') program, so a session on any other program
//      saves without a part.
// ========================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModule } from './helpers/module-loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const read = (relPath) => fs.readFileSync(path.join(rootDir, relPath), 'utf-8');

console.log('--- Running ASCPT Regression Tests: Program Rates & Body-Part Rule ---');

// The catalog as the clinic has it after the owner entered his prices.
// 'scoliosis' deliberately has NO doctor rate configured here, to prove that a
// missing price stays 0 instead of hitting a hidden number in the code.
const buildCatalog = () => ([
  {
    id: 'regular', code: 'regular', name: 'تأهيل عام / عظام', shortName: 'تأهيل عام',
    defaultPatientPrice: 0, juniorDoctorRate: 0, seniorDoctorRate: 0, defaultDoctorRate: 0,
    active: true, isBuiltIn: true, order: 1
  },
  {
    id: 'scoliosis', code: 'scoliosis', name: 'برنامج اعوجاج العمود الفقري', shortName: 'Scoliosis',
    defaultPatientPrice: 0, juniorDoctorRate: 0, seniorDoctorRate: 0, defaultDoctorRate: 0,
    active: true, order: 2
  },
  {
    id: 'prog_hemi', code: 'prog_hemi', name: 'شلل نصفي', shortName: 'شلل نصفي',
    defaultPatientPrice: 200, juniorDoctorRate: 65, seniorDoctorRate: 90,
    defaultBodyParts: ['الطرف العلوي الأيمن'], active: true, order: 3
  },
  {
    id: 'prog_sport', code: 'prog_sport', name: 'إصابات الملاعب', shortName: 'ملاعب',
    defaultPatientPrice: 250, juniorDoctorRate: 70, seniorDoctorRate: 95,
    active: true, order: 4
  }
]);

function buildManager(programs = buildCatalog()) {
  const { DbProgramsManager } = loadModule(rootDir, 'js/therapeutic-programs.js', {
    globals: {
      doc: () => ({}),
      getDoc: async () => ({ exists: () => false, data: () => ({}) }),
      setDoc: async () => {},
      increment: () => 1,
      firestoreDb: {},
      CLINIC_CONFIG: { defaultClinicalPrograms: programs },
      DEFAULT_CLINICAL_PROGRAMS: programs,
      isDoctorExamining: () => true,
      normalizeArabic: (value) => value,
      idbCache: { get: async () => null, set: async () => {} }
    },
    exportNames: ['DbProgramsManager']
  });

  const dbService = {
    isCloud: false,
    clinicalProgramsCache: programs.map((p) => ({ ...p })),
    ensureConnected() {},
    _ensureSyncBusStarted() {},
    _maybeStopSyncBus() {},
    _runInflight: async (_key, fn) => fn()
  };

  return new DbProgramsManager(dbService);
}

// 1. No hardcoded last-resort doctor rate
console.log('Scenario 1: a program with no configured rate pays 0 (no hidden numbers)');
// Minimal catalog: only the two built-ins, both with no doctor rate configured.
// A legacy id that is not in the catalog (hemiplegia / quadriplegia) must fall back
// to the legacy lookup stub, which must no longer carry a rate.
const manager1 = buildManager(buildCatalog().filter((p) => p.id === 'regular' || p.id === 'scoliosis'));

assert.equal(manager1.resolveDoctorRate({}, 'regular'), 0, 'Regular program with no rate must pay 0, never the old 40/50');
assert.equal(manager1.resolveDoctorRate({ seniorityLevel: 'senior' }, 'regular'), 0, 'Senior must not get the old hardcoded 50');
assert.equal(manager1.resolveDoctorRate({}, 'scoliosis'), 0, 'Scoliosis with no rate must pay 0, never the old 80');
assert.equal(manager1.resolveDoctorRate({}, 'hemiplegia'), 0, 'A legacy program id with no catalog entry must pay 0, never the old 60');
assert.equal(manager1.resolveDoctorRate({}, 'quadriplegia'), 0, 'Quadriplegia with no catalog entry must pay 0, never the old 60');
assert.equal(manager1.resolveDoctorRate({}, 'prog_unknown_xyz'), 0, 'An unknown program must pay 0');
assert.equal(manager1.resolveDoctorRate({}, 'عظام'), 0, 'The Arabic alias must resolve to regular and pay 0 when unconfigured');
console.log('✓ Scenario 1 passed: no silent fallback rate survives.');

// 2. Configured catalog rates still drive the dues
console.log('Scenario 2: configured program rates and doctor overrides still work');
const manager2 = buildManager();
assert.equal(manager2.resolveDoctorRate({}, 'prog_hemi'), 65, 'Junior doctor gets the program junior rate');
assert.equal(manager2.resolveDoctorRate({ seniorityLevel: 'senior' }, 'prog_hemi'), 90, 'Senior doctor gets the program senior rate');
assert.equal(
  manager2.resolveDoctorRate({ customProgramRates: { prog_hemi: 110 } }, 'prog_hemi'),
  110,
  'A doctor-specific program rate still wins over the catalog'
);
assert.equal(manager2.resolveDoctorRate({ regularSessionRate: 55 }, 'regular'), 55, 'Legacy per-doctor regular rate still wins');

// Dues = body parts x rate, and 0 when the program has no rate
const scoliosisSession = { status: 'done', entryType: 'session', programId: 'scoliosis', bodyParts: ['العمود الفقري'], bodyPartsCount: 1 };
assert.equal(
  manager2.calculateDoctorSessionDues({}, scoliosisSession),
  0,
  'A scoliosis session with no configured rate pays 0 instead of an invented number'
);
const hemiSession = { status: 'done', entryType: 'session', programId: 'prog_hemi', bodyParts: ['ذراع', 'كتف'], bodyPartsCount: 2 };
assert.equal(manager2.calculateDoctorSessionDues({}, hemiSession), 130, 'Two parts x 65 = 130 for the configured program');
console.log('✓ Scenario 2 passed: configured rates and per-doctor overrides verified.');

// 3. Doctor price is required when saving a program
console.log('Scenario 3: a treatment program cannot be saved without a doctor price');
const manager3 = buildManager();
await assert.rejects(
  () => manager3.saveClinicalProgram({ name: 'برنامج بدون سعر', shortName: 'بدون سعر', defaultPatientPrice: 150 }),
  (err) => /سعر البرنامج للطبيب مطلوب/.test(err.message),
  'Saving with no doctor price must be rejected with a clear Arabic message'
);
await assert.rejects(
  () => manager3.saveClinicalProgram({ name: 'برنامج بسعر صفر', juniorDoctorRate: 0, seniorDoctorRate: 0 }),
  (err) => /سعر البرنامج للطبيب مطلوب/.test(err.message),
  'Explicit zeros must also be rejected'
);
const savedWithPrice = await manager3.saveClinicalProgram({
  name: 'برنامج بأجر ممارس فقط', shortName: 'أجر ممارس', juniorDoctorRate: 75
});
assert.equal(savedWithPrice.juniorDoctorRate, 75, 'A single junior price is enough to save');
assert.equal(savedWithPrice.seniorDoctorRate, 75, 'The senior rate mirrors the only price provided');
assert.equal(
  manager3.resolveDoctorRate({}, savedWithPrice.id),
  75,
  'A newly created program is immediately priced from its saved rate'
);
console.log('✓ Scenario 3 passed: doctor price is mandatory.');

// 4. Default body parts on the program
console.log('Scenario 4: programs store optional default body parts');
const manager4 = buildManager();
assert.deepEqual(manager4.getProgramDefaultBodyParts('regular'), [], 'Regular starts with no default parts');
assert.deepEqual(
  manager4.getProgramDefaultBodyParts('prog_hemi'),
  ['الطرف العلوي الأيمن'],
  'Stored default parts are returned'
);
const savedParts = await manager4.saveClinicalProgram({
  name: 'برنامج جلطات', shortName: 'جلطات', juniorDoctorRate: 60,
  defaultBodyParts: ['  الطرف العلوي الأيسر ', 'الطرف العلوي الأيسر', '', 'الساق اليمنى']
});
assert.deepEqual(
  savedParts.defaultBodyParts,
  ['الطرف العلوي الأيسر', 'الساق اليمنى'],
  'Default parts are trimmed and de-duplicated'
);
const keptParts = await manager4.saveClinicalProgram({
  id: savedParts.id, name: 'برنامج جلطات', shortName: 'جلطات', seniorDoctorRate: 85
});
assert.deepEqual(keptParts.defaultBodyParts, ['الطرف العلوي الأيسر', 'الساق اليمنى'], 'Omitting the field keeps the stored parts');
const clearedParts = await manager4.saveClinicalProgram({
  id: savedParts.id, name: 'برنامج جلطات', shortName: 'جلطات', seniorDoctorRate: 85, defaultBodyParts: []
});
assert.deepEqual(clearedParts.defaultBodyParts, [], 'An explicit empty list clears the default parts');
console.log('✓ Scenario 4 passed: default body parts behave as agreed.');

// 5. Single body-part rule
console.log('Scenario 5: only the orthopedic program requires a body part');
const manager5 = buildManager();
assert.equal(manager5.isBodyPartsRequired('regular'), true, 'Orthopedic program requires a part');
assert.equal(manager5.isBodyPartsRequired('عظام'), true, 'The Arabic alias of the orthopedic program requires a part');
assert.equal(manager5.isBodyPartsRequired('scoliosis'), false, 'Scoliosis never requires a part');
assert.equal(manager5.isBodyPartsRequired('prog_hemi'), false, 'A custom program never requires a part');
assert.equal(manager5.isBodyPartsRequired('prog_sport'), false, 'Another custom program never requires a part');
assert.equal(manager5.isBodyPartsRequired(undefined), true, 'No program means the orthopedic default, which requires a part');
console.log('✓ Scenario 5 passed: the body-part rule is single and shared.');

// 6. The three screens obey the same rule (wired to the shared resolver)
console.log('Scenario 6: session form, patient sheet and patient form use the shared rule');
const sessionsSrc = read('js/sessions.js');
const patientsSrc = read('js/patients.js');
const patientFormsSrc = read('js/patient-forms.js');
const patientSheetSrc = read('js/patient-sheet.js');
const programsSrc = read('js/therapeutic-programs.js');
const configSrc = read('js/clinic-config.js');

assert.ok(
  /if \(selectedParts\.length === 0 && this\.isBodyPartsRequiredForSession\(sessionProgramId\)\)/.test(sessionsSrc),
  'The session form must ask for a part only when the chosen program requires it'
);
assert.ok(
  !/Body parts selection \(Required for session, skipped for examination\)/.test(sessionsSrc),
  'The old always-required session validation must be gone'
);
assert.ok(
  /bodyPartsCount: this\.entryMode === 'examination' \? 0 : selectedParts\.length/.test(sessionsSrc),
  'A session still stores its real part count, including 0'
);
assert.ok(
  /bodyGroup\.style\.display = '';/.test(patientsSrc) && /areaGroup\.style\.display = '';/.test(patientsSrc),
  'The patient form and the clinical sheet must show the body-part field for every program'
);
assert.ok(
  !/bodyGroup\.style\.display = isRegular \? '' : 'none';/.test(patientsSrc) &&
  !/areaGroup\.style\.display = isRegular \? '' : 'none';/.test(patientsSrc),
  'Neither patient screen may hide the body-part field again'
);
assert.ok(
  /isRegularProgram && selectedParts\.length === 0/.test(patientFormsSrc),
  'The patient form requires a part only for the orthopedic program'
);
assert.ok(
  /isRegularProgram && !affectedArea/.test(patientSheetSrc),
  'The clinical sheet requires an area only for the orthopedic program'
);
assert.ok(
  /this\.applySessionProgramDefaultBodyParts\(radio\.value\)/.test(sessionsSrc) &&
  /this\.applyPatientProgramDefaultBodyParts\(e\.target\.value\)/.test(patientFormsSrc) &&
  /this\.applySheetProgramDefaultBodyParts\(e\.target\.value\)/.test(patientSheetSrc),
  'Changing the program in any of the three screens applies that program default parts'
);
assert.ok(
  !/return isSenior \? 50 : 40/.test(programsSrc) &&
  !/canonicalId === 'scoliosis'\) return 80/.test(programsSrc),
  'The hardcoded last-resort rates must not come back'
);
assert.ok(
  !/juniorDoctorRate: 40/.test(configSrc) && !/seniorDoctorRate: 50/.test(configSrc),
  'The seeded default program must not carry hardcoded doctor rates either'
);
console.log('✓ Scenario 6 passed: every screen follows the same rule.');

console.log('--- All program-rate and body-part regression tests passed ---');
