import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const db = read('js/db.js');
const finance = read('js/finance.js');
const doctorDashboard = read('js/doctor-dashboard.js');
const exportJs = read('js/export.js');
const sessions = read('js/sessions.js');
const patients = read('js/patients.js');
const audit = read('js/audit.js');
const adminUsersApi = read('api/admin/users.js');

console.log('--- Dynamic Clinical Program Lifecycle Guardrails ---');

assert.ok(db.includes('const rawStored = ['), 'Session program resolver must prioritize stored program identity');
assert.ok(db.includes('Never reinterpret an explicitly stored program'), 'Stored program identity guardrail must be documented');
assert.ok(db.includes('const programId = db.resolveSessionProgram'), 'Program resolution must be centralized for consumers');
assert.ok(db.includes('const rate = this.resolveDoctorRate(docObj, progId)'), 'Doctor dues must use the resolved dynamic program');
assert.ok(db.includes('Archive instead of physically removing the catalog record'), 'Program deletion must preserve catalog metadata for historical sessions');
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

console.log('✓ Dynamic program lifecycle guardrails passed.');


assert.ok(sessions.includes('programId: selectedProgram'), 'New sessions must persist canonical programId');
assert.ok(db.includes('rawProgramRef'), 'Session persistence must canonicalize stored program identity centrally');
assert.ok(db.includes('A valid stored programId is authoritative'), 'Stored program identity must remain authoritative with safe legacy fallback');
assert.ok(db.includes('Array.isArray(existing?.aliases)'), 'Program renames must preserve prior display names as aliases');
assert.ok(db.includes('migrateClinicalProgramReferences'), 'Existing patient/session records must have a one-time canonical program reference migration');
assert.ok(sessions.includes('lastSession.programId ||'), 'Session restore must prefer canonical programId');
assert.ok(patients.includes('this.currentSheetPatient.programId = selectedProg'), 'Patient records must persist canonical programId');
assert.ok(patients.includes('clinicalSheet.programId = selectedProg'), 'Clinical sheet must persist canonical programId');
assert.ok(!patients.includes('await db.saveSession(s, currentUser)'), 'Changing a patient program must not rewrite historical sessions');
assert.ok(audit.includes('customProgramRates'), 'Admin doctor settings must persist dynamic per-program rates');
assert.ok(audit.includes('getClinicalPrograms(false)'), 'Admin doctor rate UI must enumerate programs dynamically');
assert.ok(adminUsersApi.includes('customProgramRates'), 'Admin users API must accept and persist dynamic program rates');
assert.ok(doctorDashboard.includes('const patientLookup = new Map()'), 'Doctor dashboard must resolve patient context for dynamic session dues');
assert.ok(doctorDashboard.includes("this.currentFilter === 'lifetime' ? null : month"), 'Lifetime doctor analytics must load all historical sessions, not month-only sessions');
assert.ok(doctorDashboard.includes('this._analyticsScope'), 'Doctor analytics cache must distinguish lifetime vs month scope');
assert.ok(db.includes("const isCore = p.id === 'regular';"), 'Only regular program ID must be treated as the core program');
assert.ok(db.includes("active: (id === 'regular') ? true"), 'The core regular program must always remain active');
assert.ok(db.includes("isBuiltIn: id === 'regular'"), 'Only the core regular program may be marked as built-in');
assert.ok(audit.includes("const isCore = (p.id === 'regular');"), 'Admin UI must determine core program behavior from regular identity');
assert.ok(audit.includes("isCore ? '<span class=\"badge\""), 'Admin UI must show the basic badge only for the core program');
assert.ok(db.includes('Never promote another program to regular'), 'Legacy code fields must not promote custom programs to the core identity');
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
assert.ok(patients.includes('const isRegular = currentProg === \'regular\';'), 'Only the regular program should require body-area selection');
assert.ok(patients.includes('if (isRegularProgram && !affectedArea)'), 'Custom programs must not require an affected body area');
assert.ok(patients.includes('this.currentSheetPatient.programId = selectedProg'), 'Clinical sheet must persist canonical programId');
assert.ok(patients.includes('text: displayName,'), 'Patient cards must show the custom program name without forcing body-part text');
assert.ok(index.includes('<!-- Clinical Program Selection for Patient (v2.8.9) -->'), 'Program selector must remain present in the clinical sheet');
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
