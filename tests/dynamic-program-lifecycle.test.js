import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModule } from './helpers/module-loader.js';
import { CLINIC_CONFIG as REAL_CLINIC_CONFIG, DEFAULT_CLINICAL_PROGRAMS as REAL_DEFAULT_PROGRAMS } from '../js/clinic-config.js';
import { normalizeArabic as realNormalizeArabic, isDoctorExamining as realIsDoctorExamining, escapeHTML as realEscapeHtml } from '../js/utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const db = read(fs.existsSync(path.join(root, 'js/therapeutic-programs.js')) ? 'js/therapeutic-programs.js' : 'js/db.js');
const dbMain = read('js/db.js');
const finance = read('js/finance.js') + (fs.existsSync(path.join(root, 'js/finance-monthly.js')) ? read('js/finance-monthly.js') : '') + (fs.existsSync(path.join(root, 'js/finance-daily.js')) ? read('js/finance-daily.js') : '');
const doctorDashboard = read('js/doctor-dashboard.js');
const exportJs = read('js/export.js');
const sessions = read('js/sessions.js');
const patients = read('js/patients.js') + (fs.existsSync(path.join(root, 'js/patient-sheet.js')) ? read('js/patient-sheet.js') : '') + (fs.existsSync(path.join(root, 'js/patient-forms.js')) ? read('js/patient-forms.js') : '');
const audit = read('js/audit.js');
const adminUsersApi = read('api/admin/users.js');
const index = read('index.html');

console.log('--- Dynamic Clinical Program Lifecycle Guardrails ---');

assert.ok(db.includes('const rawStored = ['), 'Session program resolver must prioritize stored program identity');
assert.ok(dbMain.includes('resolveSessionProgram(session, patient) {') || db.includes('resolveSessionProgram(session, patient) {'), 'Program resolution must be centralized for consumers');
assert.ok(db.includes('const rate = this.resolveDoctorRate(docObj, progId)'), 'Doctor dues must use the resolved dynamic program');
assert.ok(db.includes('active: false, deletedAt'), 'Deleted programs must be archived rather than removed');

for (const [name, source] of [
  ['finance.js', finance],
  ['doctor-dashboard.js', doctorDashboard],
  ['export.js', exportJs]
]) {
  assert.ok(source.includes('resolveSessionProgram(s'), name + ' must resolve sessions through the central program resolver');
  assert.ok(source.includes('getClinicalProgramById(programId)'), name + ' must resolve program display data dynamically');
}

assert.ok(doctorDashboard.includes('calculateDoctorSessionDues(docInfo, s, p)'), 'Doctor dashboard earnings must use per-session dues calculation');
assert.ok(!finance.includes('scolCount'), 'Finance must not maintain hard-coded scoliosis counters');
assert.ok(!finance.includes('hemiCount'), 'Finance must not maintain hard-coded hemiplegia counters');
assert.ok(!finance.includes('quadCount'), 'Finance must not maintain hard-coded quadriplegia counters');
assert.ok(!exportJs.includes('scolCount'), 'Export must not maintain hard-coded scoliosis counters');
assert.ok(!doctorDashboard.includes('monthScoliosisCount'), 'Doctor dashboard must not maintain hard-coded program counters');

assert.ok(!sessions.includes("id: 'scoliosis', name:"), 'Sessions UI must not define hard-coded clinical programs');
assert.ok(!sessions.includes("id: 'hemiplegia', name:"), 'Sessions UI must not define hard-coded clinical programs');
assert.ok(!patients.includes("id: 'scoliosis', name:"), 'Patients UI must not define hard-coded clinical programs');
assert.ok(!patients.includes("id: 'hemiplegia', name:"), 'Patients UI must not define hard-coded clinical programs');

// =========================================================================
// Behaviour tests on the REAL modules (loaded from source), replacing the four
// assertions that only checked that a comment existed in the code.
// =========================================================================

// Minimal browser storage so the real managers can run under Node.
const memoryStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
};
globalThis.localStorage = memoryStorage();

const idbCacheStub = {
  store: new Map(),
  async get(k) { return this.store.has(k) ? this.store.get(k) : null; },
  async set(k, v) { this.store.set(k, v); }
};

const loadProgramsModule = () => loadModule(root, 'js/therapeutic-programs.js', {
  globals: {
    doc: () => ({}),
    getDoc: async () => ({ exists: () => false }),
    setDoc: async () => {},
    increment: (n) => n,
    firestoreDb: {},
    CLINIC_CONFIG: REAL_CLINIC_CONFIG,
    DEFAULT_CLINICAL_PROGRAMS: REAL_DEFAULT_PROGRAMS,
    isDoctorExamining: realIsDoctorExamining,
    normalizeArabic: realNormalizeArabic,
    idbCache: idbCacheStub
  },
  exportNames: ['DbProgramsManager']
});

const { DbProgramsManager: RealProgramsManager } = loadProgramsModule();

const makeProgramsService = (programs = null) => ({
  isCloud: false,
  clinicalProgramsCache: programs,
  clinicalOptionsCache: { modalities: [], procedures: [], exercises: [] },
  insuranceCompaniesCache: { direct: [], indirect: [] },
  _programsCloudVerified: true,
  _programsListeners: [],
  ensureConnected() {},
  _ensureSyncBusStarted() {},
  _maybeStopSyncBus() {}
});

// --- Behaviour 1: a stored session program is authoritative ---
{
  const manager = new RealProgramsManager(makeProgramsService());
  const patientWithDiagnosis = {
    clinicalSheet: { programId: 'scoliosis', diagnosis: 'اعوجاج في العمود الفقري' }
  };
  assert.equal(
    manager.resolveSessionProgram({ programId: 'custom-2025' }, patientWithDiagnosis),
    'custom-2025',
    'A session with its own stored program must keep it, not be reinterpreted from the patient diagnosis'
  );
  assert.equal(
    manager.resolveSessionProgram({}, patientWithDiagnosis),
    'scoliosis',
    'A legacy session with no stored program must still resolve from the patient record'
  );
  assert.equal(
    manager.resolveSessionProgram({ notes: 'شلل نصفي' }, {}),
    'hemiplegia',
    'A legacy session with only a note must still resolve from the note text'
  );
}

// --- Behaviour 2: deleting a program archives it, never removes it ---
{
  const programs = [
    { id: 'regular', code: 'regular', name: 'تأهيل عام / عظام', shortName: 'عام', active: true, isBuiltIn: true, order: 1 },
    { id: 'custom-laser', code: 'custom-laser', name: 'ليزر بارد', shortName: 'ليزر', active: true, order: 2 }
  ];
  const manager = new RealProgramsManager(makeProgramsService(programs));
  const before = manager.getClinicalPrograms(true).length;
  const removed = await manager.deleteClinicalProgram('custom-laser');
  assert.equal(removed.id, 'custom-laser', 'Delete must return the program that was archived');

  const after = manager.getClinicalPrograms(true);
  assert.equal(after.length, before, 'Deleting a program must keep the catalog record so old sessions still resolve');
  const archived = after.find(p => p.id === 'custom-laser');
  assert.ok(archived, 'The archived program must still be in the catalog');
  assert.equal(archived.active, false, 'The archived program must be marked inactive');
  assert.ok(typeof archived.deletedAt === 'string' && archived.deletedAt.length > 0, 'The archived program must carry a deletion timestamp');
  assert.ok(
    !manager.getClinicalPrograms(false).some(p => p.id === 'custom-laser'),
    'The archived program must disappear from the active list'
  );
  await assert.rejects(() => manager.deleteClinicalProgram('regular'), /لا يمكن حذف/, 'The core regular program must never be deletable');
}

// --- Behaviour 3: a legacy code field must not promote a program to the core ---
{
  const programs = [
    { id: 'custom-legacy', code: 'regular', name: 'برنامج قديم', shortName: 'قديم', active: false, order: 5 }
  ];
  const manager = new RealProgramsManager(makeProgramsService(programs));
  const list = manager.getClinicalPrograms(true);
  const legacy = list.find(p => p.id === 'custom-legacy');
  assert.ok(legacy, 'The custom program must survive the catalog normalisation');
  assert.equal(legacy.isBuiltIn, false, 'A program whose code says regular must not become the built-in core program');
  assert.notEqual(legacy.id, 'regular', 'A custom program must keep its own identity');
  assert.ok(
    !list.some(p => p.isBuiltIn === true && p.id !== 'regular'),
    'No program other than the real regular program may be flagged as built-in'
  );

  // A legacy record that claims the regular code under another id must not stop the
  // real core program from being added, and must not capture regular lookups.
  const core = list.find(p => p.id === 'regular');
  assert.ok(core, 'The real regular program must still be present when a legacy record claims the regular code');
  assert.equal(core.active, true, 'The real regular program must stay active');
  assert.equal(core.isBuiltIn, true, 'The real regular program must stay built-in');
  assert.equal(
    manager.getClinicalProgramById('regular').id,
    'regular',
    'Looking up regular must return the real regular program, not a legacy record'
  );
  assert.equal(
    manager.resolveSessionProgram({ programId: 'regular' }, {}),
    'regular',
    'A session stored as regular must stay regular'
  );
  assert.equal(
    manager.resolveSessionProgram({ programId: 'custom-legacy' }, {}),
    'custom-legacy',
    'A session stored on the legacy program must keep that program'
  );
}

// --- Behaviour 4: the clinical-sheet program selector is built from the live catalog ---
{
  const programsService = makeProgramsService([
    { id: 'regular', code: 'regular', name: 'تأهيل عام / عظام', shortName: 'عام', active: true, isBuiltIn: true, order: 1 }
  ]);
  const programsManager = new RealProgramsManager(programsService);

  // In the app, `db` is the service that exposes these two catalog readers.
  const sheetDb = {
    getClinicalPrograms: (includeInactive) => programsManager.getClinicalPrograms(includeInactive),
    getClinicalProgramById: (idOrCode) => programsManager.getClinicalProgramById(idOrCode)
  };

  const { PatientsManager: RealPatientsManager } = loadModule(root, 'js/patients.js', {
    globals: { db: sheetDb, escapeHTML: realEscapeHtml },
    exportNames: ['PatientsManager']
  });

  const container = { innerHTML: '' };
  globalThis.document = {
    getElementById: (id) => (id === 'sheet-program-segmented-container' ? container : null)
  };
  const sheetContext = { updateSheetProgramHint() {} };

  RealPatientsManager.prototype.renderSheetProgramsList.call(sheetContext, 'regular');
  assert.ok(container.innerHTML.includes('value="regular"'), 'The clinical sheet must render the core program pill');
  assert.ok(!container.innerHTML.includes('value="custom-laser"'), 'A program that is not in the catalog must not be rendered');

  // Add a program to the catalog only: the selector must pick it up with no HTML change.
  programsService.clinicalProgramsCache = [
    ...programsManager.getClinicalPrograms(true),
    { id: 'custom-laser', code: 'custom-laser', name: 'ليزر بارد', shortName: 'ليزر', active: true, order: 2 }
  ];
  RealPatientsManager.prototype.renderSheetProgramsList.call(sheetContext, 'regular');
  assert.ok(
    container.innerHTML.includes('value="custom-laser"') && container.innerHTML.includes('ليزر بارد'),
    'A program added to the catalog must appear in the sheet selector without touching index.html'
  );
}

console.log('\u2713 Dynamic program lifecycle guardrails passed (including behaviour tests on the real modules).');


assert.ok(sessions.includes('programId: selectedProgram'), 'New sessions must persist canonical programId');
assert.ok(sessions.includes('lastSession.programId ||'), 'Session restore must prefer canonical programId');
assert.ok(patients.includes('this.currentSheetPatient.programId = selectedProg'), 'Patient records must persist canonical programId');
assert.ok(patients.includes('clinicalSheet.programId = selectedProg'), 'Clinical sheet must persist canonical programId');
assert.ok(!patients.includes('await db.saveSession(s, currentUser)'), 'Changing a patient program must not rewrite historical sessions');
assert.ok(audit.includes('customProgramRates'), 'Admin doctor settings must persist dynamic per-program rates');
assert.ok(audit.includes('getClinicalPrograms(false)'), 'Admin doctor rate UI must enumerate programs dynamically');
assert.ok(adminUsersApi.includes('customProgramRates'), 'Admin users API must accept and persist dynamic program rates');
assert.ok(doctorDashboard.includes('const patientLookup = new Map()'), 'Doctor dashboard must resolve patient context for dynamic session dues');
assert.ok(db.includes("const isCore = p.id === 'regular';"), 'Only regular program ID must be treated as the core program');
assert.ok(db.includes("active: (id === 'regular') ? true"), 'The core regular program must always remain active');
assert.ok(db.includes("isBuiltIn: id === 'regular'"), 'Only the core regular program may be marked as built-in');
assert.ok(audit.includes("const isCore = (p.id === 'regular');"), 'Admin UI must determine core program behavior from regular identity');
assert.ok(audit.includes("isCore ? 'apg-badge-core' : 'apg-badge-custom'"), 'Admin UI must show the basic badge only for the core program');
assert.ok(finance.includes('getClinicalProgramsReportLabel'), 'Printed reports must resolve program names dynamically');
assert.ok(finance.includes("daily-report-programs-header"), 'Daily printed report must use the dynamic program header');
assert.ok(finance.includes("monthly-report-programs-header"), 'Monthly printed report must use the dynamic program header');
assert.ok(index.includes('id="daily-report-programs-header"'), 'Daily report header must not hard-code legacy program names');
assert.ok(index.includes('id="monthly-report-programs-header"'), 'Monthly report header must not hard-code legacy program names');
assert.ok(!index.includes('نوع الجلسات (عادية / scoliosis / hemiplegia / quadriplegia)'), 'Printed report must not retain the legacy hard-coded program list');
assert.ok(finance.includes("program?.name || program?.shortName || programId"), 'Reports must prefer the current catalog program name over stale short names');
assert.ok(finance.includes("dailyProgramsHeader.textContent = `البرنامج`"), 'Daily report column must be labeled البرنامج');
assert.ok(finance.includes("monthlyProgramsHeader.textContent = `البرنامج`"), 'Monthly report column must be labeled البرنامج');
assert.ok(index.includes('>البرنامج</th>'), 'Printed report program columns must be labeled البرنامج');
assert.ok(patients.includes('updateSheetAffectedAreaVisibility'), 'Clinical sheet must toggle body-area UI based on selected program');
assert.ok(patients.includes('const isRegular = this.isBodyPartsRequired(currentProg);'), 'Only the regular program should require body-area selection (single shared rule)');
assert.ok(patients.includes('if (isRegularProgram && !affectedArea)'), 'Custom programs must not require an affected body area');
assert.ok(patients.includes('this.currentSheetPatient.programId = selectedProg'), 'Clinical sheet must persist canonical programId');
assert.ok(patients.includes('text: displayName,'), 'Patient cards must show the custom program name without forcing body-part text');
const programUiPos = index.indexOf('id="sheet-program-segmented-container"');
const bodyAreaUiPos = index.indexOf('id="sheet-affected-area"');
assert.ok(programUiPos !== -1 && bodyAreaUiPos !== -1 && programUiPos < bodyAreaUiPos, 'Clinical sheet must show program selection before body-area selection');
assert.ok(index.includes('id="sheet-sec-diagnosis"'), 'Program and body-area controls must remain inside the diagnosis card');
const patientProgramUiPos = index.indexOf('id="patient-modal-program-segmented-container"');
const patientBodyAreaUiPos = index.indexOf('id="btn-open-patient-body-parts"');
assert.ok(patientProgramUiPos !== -1 && patientBodyAreaUiPos !== -1 && patientProgramUiPos < patientBodyAreaUiPos, 'New patient form must show program selection before body-area selection');
assert.ok(patients.includes('updatePatientBodyAreaVisibility'), 'New patient form must toggle body-area UI based on selected program');
assert.ok(patients.includes('if (isRegularProgram && selectedParts.length === 0)'), 'New patient form must require body parts only for the regular program');
assert.ok(patients.includes('programId: programType'), 'New patient records must persist canonical programId');
