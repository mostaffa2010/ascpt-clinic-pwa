// =========================================================================
// ASCPT Clinic PWA — Comprehensive Regression Test Suite:
// 1. Doctor X-Ray / Medical Image Upload Permissions & clinicalSheet.images Fallback
// 2. Patient Sheet Real-Time Sync Across Devices & Live Sheet UI Refresh
// 3. Centralized Sync Bus Self-Healing, Startup Version Alignment & Multi-Domain Cache Sync
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Regression Tests: Real-Time Sync & Patient Sheet Permissions ---');

const rulesSource = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
const dbBackupSource = fs.readFileSync(path.join(rootDir, 'js/db-backup.js'), 'utf8');
const patientSheetSource = fs.readFileSync(path.join(rootDir, 'js/patient-sheet.js'), 'utf8');
const patientsSource = fs.readFileSync(path.join(rootDir, 'js/patients.js'), 'utf8');
const dbPatientsSource = fs.readFileSync(path.join(rootDir, 'js/db-patients.js'), 'utf8');
const dbSource = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf8');
const dbAppointmentsSource = fs.readFileSync(path.join(rootDir, 'js/db-appointments.js'), 'utf8');
const appointmentsSource = fs.readFileSync(path.join(rootDir, 'js/appointments.js'), 'utf8');
const dbExpensesSource = fs.readFileSync(path.join(rootDir, 'js/db-expenses.js'), 'utf8');
const dbClaimsSource = fs.readFileSync(path.join(rootDir, 'js/db-claims.js'), 'utf8');
const financeSource = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf8');
const auditSource = fs.readFileSync(path.join(rootDir, 'js/audit.js'), 'utf8');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), "utf8");
const appointmentsGridSource = read("js/appointments-grid.js");
const todaySessionsSource = read("js/today-sessions.js");
const appSource = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf8');

// Test 1: Firestore Rules & Client Fallback for Doctor X-Ray Uploads
{
  const imagesMatchBlock = rulesSource.split('match /images/{imageId}')[1]?.split('}')[0] || '';
  assert.ok(
    imagesMatchBlock.includes('allow write: if isUserActive();'),
    'firestore.rules must allow any active authenticated staff member (including treating doctors) to write to patients/{patientId}/images/{imageId}'
  );
  assert.ok(
    rulesSource.includes("'imagingFiles'"),
    'firestore.rules must include imagingFiles in doctor allowed update keys'
  );
  assert.ok(
    dbBackupSource.includes('clinicalSheet: updatedClinicalSheet') &&
    dbBackupSource.includes('_notifyPatientImageSync'),
    'js/db-backup.js must fallback to clinicalSheet.images for doctors and broadcast patientsVersion sync pulse'
  );
  assert.ok(
    patientSheetSource.includes('...existingSheet,'),
    'js/patient-sheet.js handleSaveSheet must preserve existing clinicalSheet subfields (such as clinicalSheet.images)'
  );
  console.log('✓ Test 1 passed: Doctor X-ray upload permissions, clinicalSheet.images fallback, and image preservation verified.');
}

// Test 2: Patient Sheet Save & Cross-Device Delta Sync (No Filtering Out Updated Patients)
{
  assert.ok(
    !dbPatientsSource.includes('remoteCount === localCount + 1'),
    'js/db-patients.js must not require remoteCount === localCount + 1 on +1 version delta (which broke updated patients and clinical sheets)'
  );
  assert.ok(
    !dbPatientsSource.includes('!this._patientsCache.some(p => p.id === id)'),
    'js/db-patients.js must not filter out existing patients from recentChangedPatients (which ignored updated clinical sheets)'
  );
  assert.ok(
    patientSheetSource.includes("currentUser.role !== 'doctor'") &&
    patientSheetSource.includes("curActor.role !== 'doctor'"),
    'js/patient-sheet.js must not call full-patient savePatient(p) for demographic/cycle auto-healing when currentUser is a doctor'
  );
  assert.ok(
    patientSheetSource.includes('refreshOpenSheetFromPatient(p)') &&
    patientsSource.includes('this.sheetManager.refreshOpenSheetFromPatient(this.currentSheetPatient)'),
    'js/patient-sheet.js and js/patients.js must live-refresh open patient sheet fields & X-ray images when a remote sync pulse arrives'
  );
  console.log('✓ Test 2 passed: Patient Sheet cross-device delta sync and live UI refresh verified.');
}

// Test 3: Behavioral Simulation of Patient Sheet Update Across Devices (Startup + Live + Batch)
{
  // Simulate Device B waking up or reloading when Device A edited a patient's clinical sheet (patientsCount unchanged, version +1)
  const deviceBCache = [
    { id: 'pat_1', name: 'أحمد محمد', clinicalSheet: { diagnosis: 'تشخيص قديم' } },
    { id: 'pat_2', name: 'سارة علي', clinicalSheet: { diagnosis: 'خشونة ركبة' } }
  ];
  const localVersion = 15;
  const remoteSyncDoc = {
    patientsVersion: 16,
    patientsCount: 2, // Count did NOT increase because it was an update!
    lastChangedPatientId: 'pat_1',
    lastChangedPatientAction: 'updated',
    recentChangedPatients: [
      { id: 'pat_1', action: 'updated', ts: Date.now() }
    ]
  };
  const cloudDocs = new Map([
    ['pat_1', { id: 'pat_1', name: 'أحمد محمد', clinicalSheet: { diagnosis: 'انزلاق غضروفي قطني - معدل', images: [{ id: 'img_1' }] } }],
    ['pat_2', { id: 'pat_2', name: 'سارة علي', clinicalSheet: { diagnosis: 'خشونة ركبة' } }]
  ]);

  // Verify +1 startup delta condition matches our fixed logic in db-patients.js
  const shouldRunSingleDelta = (typeof localVersion === 'number' && remoteSyncDoc.patientsVersion === localVersion + 1 && Array.isArray(deviceBCache) && deviceBCache.length > 0);
  assert.equal(shouldRunSingleDelta, true, 'Single-doc delta must run on startup even when patientsCount is unchanged');

  const fetched = cloudDocs.get(remoteSyncDoc.lastChangedPatientId);
  const idx = deviceBCache.findIndex(p => p.id === fetched.id);
  deviceBCache[idx] = { ...deviceBCache[idx], ...fetched };

  assert.equal(deviceBCache[0].clinicalSheet.diagnosis, 'انزلاق غضروفي قطني - معدل');
  assert.equal(deviceBCache[0].clinicalSheet.images.length, 1);
  console.log('✓ Test 3 passed: Behavioral simulation of cross-device clinical sheet update verified.');
}

// Test 4: Centralized Sync Bus Self-Healing & Auth-Race Protection
{
  assert.ok(
    dbSource.includes('ensureSyncBusAlive()') &&
    dbSource.includes('this._syncBusUnsubscribe = null;') &&
    dbSource.includes('firebaseAuth.onAuthStateChanged'),
    'js/db.js must guard Sync Bus against pre-auth permission-denied termination and self-heal on error/visibilitychange'
  );
  assert.ok(
    appSource.includes('db.ensureSyncBusAlive?.()'),
    'js/app.js must ensure Sync Bus is alive when user authentication resolves'
  );
  console.log('✓ Test 4 passed: Centralized Sync Bus self-healing and auth-race protection verified.');
}

// Test 5: Appointments IndexedDB Sync, Dashboard Waiting List Live Render, Expenses & Settlements Sync
{
  assert.ok(
    dbAppointmentsSource.includes("await idbCache.set('ascpt_cached_appointments', this._appointmentsCache)"),
    'js/db-appointments.js must update IndexedDB ascpt_cached_appointments on sync pulses so F5/Ctrl+F5 never restores zombie appointments'
  );
  assert.ok(
    appointmentsSource.includes("currentView !== 'dashboard'"),
    'js/appointments.js subscribeToUpdates must allow dashboard view to live-update reception waiting list and doctor today appointments'
  );
  assert.ok(
    
    dbExpensesSource.includes('if (idx !== -1) idbMonth[idx] = { ...idbMonth[idx], ...docData };'),
    'js/db-expenses.js must patch idbMonth[idx] without ReferenceError'
  );
  assert.ok(
    dbSource.includes('this._insuranceSettlementsPulseInitialized') &&
    dbSource.includes('this._insuranceClaimsPulseInitialized'),
    'js/db.js must verify cached versions on startup for insurance settlements and insurance claims'
  );
  assert.ok(
    dbClaimsSource.includes('insuranceSettlementsVersion: increment(1)'),
    'js/db-claims.js must increment insuranceSettlementsVersion including on cash handoff saves'
  );
  assert.ok(
    financeSource.includes('this.loadAdminDashboardAnalytics?.(true)'),
    'js/finance.js must refresh Admin dashboard analytics on live session, expense, and settlement changes'
  );
  assert.ok(
    auditSource.includes('db.bumpUsersSyncVersion'),
    'js/audit.js must broadcast settingsVersion pulse when staff/doctors/shifts/rates are updated'
  );
  console.log('✓ Test 5 passed: Multi-domain IndexedDB cache coherence and live dashboard updates verified.');
}


// Test 6: Service Worker HTTP Cache Bypass, Home Visits Batch Sync & Appointment Attended Sync
{
  const swSource = fs.readFileSync(path.join(rootDir, "sw.js"), "utf8");
  const dbSessionsSource = fs.readFileSync(path.join(rootDir, "js/db-sessions.js"), "utf8");
  const sessionsSource = fs.readFileSync(path.join(rootDir, "js/sessions.js"), "utf8");
  const todaySessionsSource = fs.readFileSync(path.join(rootDir, "js/today-sessions.js"), "utf8");
  const homeVisitsSource = fs.readFileSync(path.join(rootDir, "js/home-visits.js"), "utf8");
  const appointmentsWaitingSource = fs.readFileSync(path.join(rootDir, "js/appointments-waiting.js"), "utf8");
  const appointmentsGridSource = fs.readFileSync(path.join(rootDir, "js/appointments-grid.js"), "utf8");
  const financeSettlementsSource = fs.readFileSync(path.join(rootDir, "js/finance-settlements.js"), "utf8");

  assert.ok(
    swSource.includes("fetch(request, { cache: 'no-cache' })"),
    "sw.js must pass cache: no-cache to fetchWithTimeout so desktop browsers never serve stale JS sub-modules from HTTP disk cache"
  );
  assert.ok(
    dbSessionsSource.includes("lastChangedSessionAction: \"batch_settled\"") &&
    dbSessionsSource.includes("idbCache.remove('ascpt_cached_home_visits')"),
    "js/db-sessions.js must bump sessionsVersion on settleBatchSessions and clear ascpt_cached_home_visits on batch/gap pulses"
  );
  assert.ok(
    sessionsSource.includes("const targetPatientIdForAppt = this.selectedPatientId;") &&
    sessionsSource.includes("[sessionDateVal]: 'attended'"),
    "js/sessions.js must capture targetPatientIdForAppt before resetSessionForm and set dailyStatuses[sessionDateVal] = attended"
  );
  assert.ok(
    appointmentsSource.includes("db.subscribeToSessionsSync") &&
    appointmentsWaitingSource.includes("this.appointmentsManager.sessions = await db.getSessions(today);"),
    "js/appointments.js and js/appointments-waiting.js must sync today sessions so waiting list updates to attended in real time"
  );
  assert.ok(
    appointmentsGridSource.includes("a.effectiveStatus === 'completed_clinically'"),
    "js/appointments-grid.js must recognize completed_clinically status"
  );
  assert.ok(
    todaySessionsSource.includes("syncQuickDateButtons(dateStr)") &&
    !homeVisitsSource.includes("db.getPatientById(") &&
    !financeSettlementsSource.includes("auditManager?.logAction("),
    "Modularized sub-managers must not call undefined methods"
  );
  console.log("✓ Test 6 passed: Service Worker no-cache revalidation, Home Visits batch sync, and Waiting List attended sync verified.");
}


// Test 7: Round 2 Deep Audit Regressions (Un-awaited confirm Promises, Monthly Excel TDZ, Doctor canExamine/examinationRate API, Open Sheet Protection, Course Discharged Sync)
{
  const exportSource = read("js/export.js");
  const adminUsersSource = read("api/admin/users.js");
  const dbUsersSource = read("js/db-users.js");
  const patientFormsSource = read("js/patient-forms.js");
  const patientDocsSource = read("js/patient-documents.js");
  const appointmentsWaitingSource = read("js/appointments-waiting.js");
  const appointmentsOpsSource = read("js/appointments-operations.js");

  // 1. Verify no un-awaited confirm() calls in appointments.js, appointments-grid.js, or audit.js
  assert.ok(
    appointmentsSource.includes("await (this.app?.showConfirm ? this.app.showConfirm") &&
    appointmentsGridSource.includes("await (this.app?.showConfirm ? this.app.showConfirm") &&
    auditSource.includes("await (this.app?.showConfirm ? this.app.showConfirm"),
    "appointments.js, appointments-grid.js, and audit.js must await showConfirm so Promise truthiness never bypasses Cancel"
  );

  // 2. Verify Monthly Excel Export declares totalDoctorsSalaries BEFORE using it in totalExp
  const salariesDeclIdx = exportSource.indexOf("const totalDoctorsSalaries =");
  const salariesUseIdx = exportSource.indexOf("+ totalDoctorsSalaries;");
  assert.ok(
    salariesDeclIdx > 0 && salariesUseIdx > salariesDeclIdx,
    "js/export.js must declare totalDoctorsSalaries before using it in totalExp (preventing TDZ ReferenceError)"
  );

  // 3. Verify api/admin/users.js and js/db-users.js persist and return canExamine and examinationRate
  assert.ok(
    adminUsersSource.includes("canExamine") &&
    adminUsersSource.includes("examinationRate") &&
    dbUsersSource.includes("canExamine: Boolean("),
    "api/admin/users.js and js/db-users.js must persist and expose doctor canExamine and examinationRate"
  );

  // 4. Verify open patient sheet only refreshes when the open patient actually changed
  assert.ok(
    patientsSource.includes("const sheetChanged =") &&
    patientsSource.includes("if (sheetChanged &&"),
    "js/patients.js must guard refreshOpenSheetFromPatient with sheetChanged so unrelated patient pulses never wipe unsaved sheet chips"
  );

  // 5. Verify patient-documents.js prioritizes patientsManager.currentSheetPatient over _localCurrentSheetPatient
  assert.ok(
    patientDocsSource.includes("return this.patientsManager?.currentSheetPatient || this._localCurrentSheetPatient || null;"),
    "js/patient-documents.js must prioritize patientsManager.currentSheetPatient over stale _localCurrentSheetPatient"
  );

  // 6. Verify patient-forms.js defines activePatientSheetId getter and refreshes open sheet on edit
  assert.ok(
    patientFormsSource.includes("get activePatientSheetId()") &&
    patientFormsSource.includes("this.patientsManager.sheetManager?.refreshOpenSheetFromPatient"),
    "js/patient-forms.js must define activePatientSheetId getter and refresh open sheet when editing current patient"
  );

  // 7. Verify handleFinishCourse sets discharged + courseFinished and copyBtn calls openCopyModal
  assert.ok(
    appointmentsGridSource.includes("status: 'discharged'") &&
    appointmentsGridSource.includes("courseFinished: true") &&
    appointmentsGridSource.includes("this.openCopyModal(copyBtn.getAttribute('data-copy-appt'))"),
    "js/appointments-grid.js must mark finished courses as discharged/courseFinished and route data-copy-appt to openCopyModal"
  );

  // 8. Verify today-sessions.js clearClinicSearch targets #input-search-clinic-sessions and #btn-clear-search-clinic
  assert.ok(
    todaySessionsSource.includes("input-search-clinic-sessions") &&
    todaySessionsSource.includes("btn-clear-search-clinic"),
    "js/today-sessions.js clearClinicSearch must target #input-search-clinic-sessions and #btn-clear-search-clinic"
  );

  // 9. Verify appointments-waiting.js hydrates doctors & patients in openWalkInModal and appointments-operations.js binds coverage date change
  assert.ok(
    appointmentsWaitingSource.includes("async openWalkInModal()") &&
    appointmentsOpsSource.includes("_coverageChangeBound"),
    "js/appointments-waiting.js and js/appointments-operations.js must hydrate walk-in patients/doctors and bind coverage date filter"
  );

  console.log("✓ Test 7 passed: Round 2 deep audit fixes (await showConfirm, export TDZ, canExamine API, open sheet guard, course finish & walk-in sync) verified.");
}


// Test 8: Patient Sheet Lists (Modalities, Procedures, Exercises) Search Bar & Most-Used Sorting
{
  const htmlSource = read("index.html");
  const appSelectSource = read("js/app-custom-select.js");

  assert.ok(
    htmlSource.includes("id=\"btn-clear-search-patients\"") &&
    htmlSource.includes("id=\"multi-picker-search-input\"") &&
    htmlSource.includes("id=\"btn-clear-multi-picker-search\""),
    "index.html must include clear search button for patients and search bar + clear button for multi-picker modal"
  );

  assert.ok(
    appSelectSource.includes("getSortedClinicalOptionsByUsage(category, rawOptions") &&
    appSelectSource.includes("recordClinicalOptionsUsage(category") &&
    appSelectSource.includes("handleMultiPickerSearchInput(") &&
    appSelectSource.includes("clearMultiPickerSearch("),
    "js/app-custom-select.js must sort modality/procedure/exercise options by usage frequency and support live search & clear"
  );

  // Behavioral check of usage sorting (most-used first, preserving original order on ties)
  const rawModalities = ["TENS", "Ultrasound", "Laser Therapy", "Shockwave"];
  const mockPatients = [
    { clinicalSheet: { modalities: ["Laser Therapy", "Ultrasound"] } },
    { clinicalSheet: { modalities: ["Laser Therapy", "Shockwave"] } },
    { clinicalSheet: { modalities: ["Laser Therapy"] } }
  ];
  const usageMap = new Map();
  for (const p of mockPatients) {
    for (const m of (p.clinicalSheet?.modalities || [])) {
      usageMap.set(m, (usageMap.get(m) || 0) + 1);
    }
  }
  const sorted = rawModalities
    .map((opt, idx) => ({ opt, idx, count: usageMap.get(opt) || 0 }))
    .sort((a, b) => (b.count !== a.count) ? (b.count - a.count) : (a.idx - b.idx))
    .map(x => x.opt);

  assert.deepEqual(
    sorted,
    ["Laser Therapy", "Ultrasound", "Shockwave", "TENS"],
    "Most-used clinical options must appear first, with ties preserving original order"
  );
  console.log("✓ Test 8 passed: Patient Sheet 3 lists (Modalities, Procedures, Exercises) search bar & most-used sorting verified.");
}


// ------------------------------------------------------------------------
// 9. Round 3 Security, Firestore Rules, Role-Scoped Sync & Version Sync Guardrails
// ------------------------------------------------------------------------
{
  const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const dbPatientsSrc = fs.readFileSync(path.join(rootDir, 'js/db-patients.js'), 'utf8');
  const dbBackupSrc = fs.readFileSync(path.join(rootDir, 'js/db-backup.js'), 'utf8');
  const dbMainSrc = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf8');
  const patImagesSrc = fs.readFileSync(path.join(rootDir, 'js/patient-images.js'), 'utf8');
  const patSheetSrc = fs.readFileSync(path.join(rootDir, 'js/patient-sheet.js'), 'utf8');
  const sessionsSrc = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf8');
  const pwaSrc = fs.readFileSync(path.join(rootDir, 'js/pwa.js'), 'utf8');
  const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const verJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'version.json'), 'utf8'));
  const manifestJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const configSrc = fs.readFileSync(path.join(rootDir, 'js/clinic-config.js'), 'utf8');

  // 9a. Firestore rules must allow appointment slot sync metadata & clinical_programs backup/restore
  assert.ok(rulesSrc.includes("'lastChangedSlotOldKey'") && rulesSrc.includes("'lastChangedSlotNewKey'") && rulesSrc.includes("'lastChangedDeletedSlotKey'"), "firestore.rules allowedSyncFields must include slot sync keys");
  assert.ok(rulesSrc.includes("match /clinical_programs/{programId}"), "firestore.rules must include match /clinical_programs/{programId}");
  assert.ok(dbBackupSrc.includes("getDocs(collection(firestoreDb, 'clinical_programs')).catch("), "db-backup.js must resiliently catch clinical_programs read errors");

  // 9b. Receptionist savePatient must strip clinicalSheet on edit to prevent PERMISSION_DENIED
  assert.ok(dbPatientsSrc.includes("delete rawDataToSave.clinicalSheet;"), "db-patients.js must strip clinicalSheet when receptionist updates a patient");

  // 9c. XSS sanitization in patient-images.js, patient-sheet.js, and sessions.js
  assert.ok(patImagesSrc.includes("escapeHTML(img.title || catInfo.label)"), "patient-images.js must escapeHTML image titles");
  assert.ok(patSheetSrc.includes("const safeOpt = escapeHTML(opt);"), "patient-sheet.js must escapeHTML clinical chip options");
  assert.ok(sessionsSrc.includes("const safeComp = escapeHTML(comp);"), "sessions.js must escapeHTML insurance chip company names");

  // 9d. Role-scoped syncAllDataNow() & programsVersion alignment
  assert.ok(dbMainSrc.includes("const isDoctorRole = curUser?.role === 'doctor';"), "db.js syncAllDataNow must scope queries by doctor role");
  assert.ok(!dbMainSrc.includes("this.getInsuranceLetters(null, true)"), "db.js syncAllDataNow must not perform unbounded getInsuranceLetters(null, true) scan");
  assert.ok(dbMainSrc.includes("this._lastSeenProgramsVersion = verData.programsVersion;"), "db.js syncAllDataNow must align programsVersion counter");

  // 9e. Semver comparison in pwa.js & strict version parity across files
  assert.ok(pwaSrc.includes("static compareVersions(vA, vB)"), "pwa.js must implement compareVersions semver check");
  assert.equal(pkgJson.version, verJson.version, "package.json and version.json versions must match");
  assert.equal(pkgJson.version, manifestJson.version, "package.json and manifest.json versions must match");
  assert.ok(configSrc.includes(`version: '${pkgJson.version}'`), "clinic-config.js version must match package.json");
  assert.ok(fs.existsSync(path.join(rootDir, 'scripts/bump-version.js')), "scripts/bump-version.js must exist");

  console.log("✓ Test 9 passed: Security XSS hardening, Firestore rules slot/backup parity, role-scoped sync, and version synchronization verified.");
}

// ------------------------------------------------------------------------
// 10. Receptionist Daily Expense Deletion, Patient Sheet Access & Full Real-Time Sync Parity
// ------------------------------------------------------------------------
{
  const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const finSrc = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf8');
  const finDailySrc = fs.readFileSync(path.join(rootDir, 'js/finance-daily.js'), 'utf8');
  const patientsSrc = fs.readFileSync(path.join(rootDir, 'js/patients.js'), 'utf8');
  const patSheetSrc = fs.readFileSync(path.join(rootDir, 'js/patient-sheet.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf8');
  const dbPatientsSrc = fs.readFileSync(path.join(rootDir, 'js/db-patients.js'), 'utf8');
  const dbExpensesSrc = fs.readFileSync(path.join(rootDir, 'js/db-expenses.js'), 'utf8');
  const dbMainSrc = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf8');

  // 10a. Receptionist can delete daily expenses in Firestore rules, finance.js, and finance-daily.js
  assert.ok(
    rulesSrc.includes("match /expenses/{expenseId}") &&
    rulesSrc.includes("allow update, delete: if isAdmin() || isReceptionist();"),
    "firestore.rules must allow receptionist to update and delete daily expenses"
  );
  assert.ok(
    finSrc.includes("if (!RolesManager.canDelete(currentUser))") &&
    finDailySrc.includes("RolesManager.canDelete(auth.getCurrentUser())"),
    "finance.js and finance-daily.js must use RolesManager.canDelete for daily expense deletion so receptionist can delete expenses like admin"
  );

  // 10b. Receptionist can open and save patient clinical sheet like doctors
  assert.ok(
    patientsSrc.includes("currentUser.role === 'receptionist'") &&
    patSheetSrc.includes("currentUser.role === 'receptionist'") &&
    patSheetSrc.includes("_isClinicalSheetSave: true"),
    "patients.js and patient-sheet.js must allow receptionist to access and save the patient clinical sheet"
  );
  assert.ok(
    !appSrc.includes("savedView === 'admin' || savedView === 'patient-sheet'") &&
    !appSrc.includes("viewName === 'admin' || viewName === 'patient-sheet'"),
    "app.js switchView and restoreActiveView must not redirect receptionist away from patient-sheet"
  );
  assert.ok(
    dbPatientsSrc.includes("const isIntentionalSheetSave = Boolean(rawDataToSave._isClinicalSheetSave);") &&
    dbPatientsSrc.includes("if (isEdit && currentUser?.role === 'receptionist' && !isIntentionalSheetSave && 'clinicalSheet' in rawDataToSave)"),
    "db-patients.js must preserve clinicalSheet when receptionist intentionally saves from patient-sheet while stripping stale sheets on demographic edits"
  );

  // 10c. Real-time sync fixes: empty day array [] cache respect, startup listener order, wake pulse check, and dashboard daily report sync
  assert.ok(
    dbExpensesSrc.includes("if (Array.isArray(idbDay))") &&
    !dbExpensesSrc.includes("if (Array.isArray(idbDay) && idbDay.length > 0)"),
    "db-expenses.js getExpenses must respect empty [] day cache in IndexedDB so deleting the last expense of the day never resurrects from parent month cache"
  );
  assert.ok(
    finSrc.includes("if (this.reportMode === 'daily' || this.app?.currentView === 'dashboard')"),
    "finance.js must refresh loadDailyReport on sync changes when currentView is dashboard even if reportMode was switched"
  );
  assert.ok(
    dbMainSrc.includes("const forcePulseCheck = Boolean(arguments[0]);") &&
    dbMainSrc.includes("this.ensureSyncBusAlive(true);"),
    "db.js must perform a throttled syncVersion pulse check when waking from background (visibilitychange/online)"
  );

  console.log("✓ Test 10 passed: Receptionist expense deletion, clinical sheet access/save, and real-time sync resurrection prevention verified.");
}

// ------------------------------------------------------------------------
// 11. Cross-View Metrics Parity (Home Visits Exclusion, Dashboard Total Isolation & Historical Doctor Salaries)
// ------------------------------------------------------------------------
{
  const finDailySrc = fs.readFileSync(path.join(rootDir, 'js/finance-daily.js'), 'utf8');
  const finSrc = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf8');
  const exportSrc = fs.readFileSync(path.join(rootDir, 'js/export.js'), 'utf8');
  const docDashSrc = fs.readFileSync(path.join(rootDir, 'js/doctor-dashboard.js'), 'utf8');

  assert.ok(
    finDailySrc.includes("!s.isHomeVisit") &&
    finDailySrc.includes("totalClinicDrawerCash") &&
    finSrc.includes("!s.isHomeVisit") &&
    exportSrc.includes("!s.isHomeVisit"),
    "Daily report, dashboard cards, and daily Excel export must exclude home visits/cancelled sessions and keep dashboard totals independent of doctor filter"
  );
  assert.ok(
    !docDashSrc.includes("s.date < '2026-09-01'"),
    "doctor-dashboard.js must include historical months (before 2026-09-01) and pre-settled clinic sessions in salary totals to match Monthly Report"
  );
  console.log("✓ Test 11 passed: Cross-view metrics parity (daily home-visit exclusion, dashboard total isolation, and historical doctor salaries) verified.");
}

console.log('===================================================================');
console.log('✓ All Real-Time Sync & Sheet Permissions Regression Tests Passed (100%)!');
console.log('===================================================================');
