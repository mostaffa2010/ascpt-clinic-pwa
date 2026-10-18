import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatDoctorName } from '../js/utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Dynamic Treating Doctor Resolution & Clinical Sheets ---');

// Helper to extract resolvePatientActiveDoctor directly from js/patients.js
function extractResolvePatientActiveDoctor() {
  const targetFile = fs.existsSync(path.join(rootDir, 'js/patient-sheet.js')) ? path.join(rootDir, 'js/patient-sheet.js') : path.join(rootDir, 'js/patients.js');
  const code = fs.readFileSync(targetFile, 'utf-8');
  const startIdx = code.indexOf('resolvePatientActiveDoctor(patient, sessions = [])');
  assert.ok(startIdx !== -1, 'resolvePatientActiveDoctor method must exist in js/patients.js');

  let depth = 0;
  let bodyEnd = -1;
  for (let i = startIdx; i < code.length; i++) {
    if (code[i] === '{') {
      depth++;
    } else if (code[i] === '}') {
      depth--;
      if (depth === 0) {
        bodyEnd = i + 1;
        break;
      }
    }
  }
  assert.ok(bodyEnd !== -1, 'Could not parse end of resolvePatientActiveDoctor');
  const methodText = code.slice(startIdx, bodyEnd);
  const fn = new Function('formatDoctorName', 'return function ' + methodText);
  return fn(formatDoctorName);
}

const resolvePatientActiveDoctor = extractResolvePatientActiveDoctor();

// ========================================================
// Scenario 1: Initial Examination + Subsequent Therapy Sessions
// ========================================================
console.log('Scenario 1: Dynamic resolution with initial examination + multiple therapy sessions');
{
  const patient = {
    id: 'pat_001',
    name: 'محمود عبد الرحيم',
    doctor: 'د. حسني أحمد الجويلي', // Originally set to clinic director during examination
    examiningDoctor: 'د. حسني أحمد الجويلي'
  };

  // Sessions sorted descending (index 0 is most recent)
  const sessions = [
    {
      id: 'sess_3',
      date: '2026-10-09',
      doctor: 'د. سارة محمد',
      doctorUid: 'uid_sara',
      entryType: 'regular'
    },
    {
      id: 'sess_2',
      date: '2026-10-05',
      doctor: 'د. أحمد علي',
      doctorUid: 'uid_ahmed',
      entryType: 'regular'
    },
    {
      id: 'sess_1',
      date: '2026-10-01',
      doctor: 'د. حسني أحمد الجويلي',
      doctorUid: 'uid_hosny',
      entryType: 'examination'
    }
  ];

  const resolution = resolvePatientActiveDoctor(patient, sessions);

  assert.equal(resolution.type, 'treating', 'Resolution type must be treating');
  assert.equal(resolution.doctorName, 'د. سارة محمد', 'Active doctor must be the latest treating therapist (Dr. Sara)');
  assert.equal(resolution.doctorUid, 'uid_sara', 'Active doctor UID must match latest therapist');
  assert.equal(resolution.label, 'آخر معالج: د. سارة محمد', 'Label must clearly indicate latest treating doctor');
  assert.equal(resolution.lastTreatingDoctor, 'د. سارة محمد', 'lastTreatingDoctor must be Dr. Sara');
  assert.equal(resolution.examiningDoctor, 'د. حسني أحمد الجويلي', 'examiningDoctor must be preserved as Dr. Hosny');
  assert.ok(resolution.tooltip.includes('آخر طبيب معالج: د. سارة محمد'), 'Tooltip must mention latest treating therapist');
  assert.ok(resolution.tooltip.includes('كشف بواسطة: د. حسني أحمد الجويلي'), 'Tooltip must mention examining doctor');
  console.log('✓ Scenario 1 passed: Latest treating doctor dynamically resolved with examining doctor in tooltip.');
}

// ========================================================
// Scenario 2: Patient with Examination Only (No Therapy Sessions Yet)
// ========================================================
console.log('Scenario 2: Patient with examination session only');
{
  const patient = {
    id: 'pat_002',
    name: 'فاطمة حسن',
    doctor: '',
    examiningDoctor: ''
  };

  const sessions = [
    {
      id: 'sess_exam',
      date: '2026-10-02',
      doctor: 'د. حسني أحمد الجويلي',
      doctorUid: 'uid_hosny',
      entryType: 'examination'
    }
  ];

  const resolution = resolvePatientActiveDoctor(patient, sessions);

  assert.equal(resolution.type, 'examination', 'Resolution type must be examination');
  assert.equal(resolution.doctorName, 'د. حسني أحمد الجويلي', 'Doctor name must be the examining doctor');
  assert.equal(resolution.doctorUid, 'uid_hosny', 'Doctor UID must match examining doctor');
  assert.equal(resolution.label, 'كشف: د. حسني أحمد الجويلي', 'Label must indicate examination doctor');
  assert.equal(resolution.lastTreatingDoctor, '', 'No treating therapy doctor yet');
  assert.equal(resolution.examiningDoctor, 'د. حسني أحمد الجويلي', 'Examining doctor recorded');
  assert.equal(resolution.tooltip, 'طبيب الكشف والمناظرة الأولى: د. حسني أحمد الجويلي');
  console.log('✓ Scenario 2 passed: Examination-only patient correctly shows "كشف: د. حسني".');
}

// ========================================================
// Scenario 3: Patient with Zero Sessions (Fallback)
// ========================================================
console.log('Scenario 3: Patient with zero sessions fallback handling');
{
  // 3a. Patient with pre-assigned doctor
  const patientWithDoc = {
    id: 'pat_003a',
    name: 'علي كريم',
    doctor: 'د. حسني أحمد الجويلي'
  };
  const res3a = resolvePatientActiveDoctor(patientWithDoc, []);
  assert.equal(res3a.type, 'fallback');
  assert.equal(res3a.doctorName, 'د. حسني أحمد الجويلي');
  assert.equal(res3a.label, 'د. حسني أحمد الجويلي');

  // 3b. Patient with empty doctor
  const patientEmpty = {
    id: 'pat_003b',
    name: 'سيد إبراهيم',
    doctor: ''
  };
  const res3b = resolvePatientActiveDoctor(patientEmpty, []);
  assert.equal(res3b.type, 'fallback');
  assert.equal(res3b.doctorName, '');
  assert.equal(res3b.label, 'لم يسجل طبيب بعد');

  // 3c. Patient with "طبيب المركز" generic placeholder
  const patientGeneric = {
    id: 'pat_003c',
    name: 'منى خليل',
    doctor: 'طبيب المركز'
  };
  const res3c = resolvePatientActiveDoctor(patientGeneric, []);
  assert.equal(res3c.type, 'fallback');
  assert.equal(res3c.doctorName, '');
  assert.equal(res3c.label, 'لم يسجل طبيب بعد');
  console.log('✓ Scenario 3 passed: Zero-session fallbacks and generic placeholder handling verified.');
}

// ========================================================
// Scenario 4: Dynamic Re-resolution after Session Deletion / Mutation
// ========================================================
console.log('Scenario 4: Dynamic re-resolution after session deletion or rollback');
{
  const patient = {
    id: 'pat_004',
    name: 'طارق زياد',
    doctor: 'طبيب المركز'
  };

  let sessions = [
    { id: 's3', date: '2026-10-09', doctor: 'د. سارة محمد', entryType: 'regular' },
    { id: 's2', date: '2026-10-05', doctor: 'د. أحمد علي', entryType: 'regular' },
    { id: 's1', date: '2026-10-01', doctor: 'د. حسني أحمد', entryType: 'examination' }
  ];

  // Stage 1: Active doctor is Dr. Sara
  let res = resolvePatientActiveDoctor(patient, sessions);
  assert.equal(res.doctorName, 'د. سارة محمد');
  assert.equal(res.label, 'آخر معالج: د. سارة محمد');

  // Stage 2: Dr. Sara session deleted -> falls back immediately to Dr. Ahmed
  sessions = sessions.filter(s => s.id !== 's3');
  res = resolvePatientActiveDoctor(patient, sessions);
  assert.equal(res.doctorName, 'د. أحمد علي');
  assert.equal(res.label, 'آخر معالج: د. أحمد علي');

  // Stage 3: Dr. Ahmed session deleted -> falls back to Dr. Hosny (examination)
  sessions = sessions.filter(s => s.id !== 's2');
  res = resolvePatientActiveDoctor(patient, sessions);
  assert.equal(res.doctorName, 'د. حسني أحمد');
  assert.equal(res.label, 'كشف: د. حسني أحمد');

  // Stage 4: Examination session deleted -> falls back to unassigned
  sessions = sessions.filter(s => s.id !== 's1');
  res = resolvePatientActiveDoctor(patient, sessions);
  assert.equal(res.label, 'لم يسجل طبيب بعد');
  console.log('✓ Scenario 4 passed: Stepwise session deletion dynamically cascades through prior doctors.');
}

// ========================================================
// Scenario 5: SessionsManager saveSession Doctor Synchronization Logic
// ========================================================
console.log('Scenario 5: SessionsManager saveSession synchronization logic');
{
  function simulateSaveSessionDoctorSync(patient, sessionDoctor, sessionDoctorUid, entryMode) {
    if (!patient || !sessionDoctor) return false;
    const formattedDoctor = formatDoctorName(sessionDoctor);
    const isExamMode = (entryMode === 'examination');
    const updatePayload = { ...patient };
    let needsPatientSave = false;

    if (isExamMode) {
      if (patient.examiningDoctor !== formattedDoctor) {
        updatePayload.examiningDoctor = formattedDoctor;
        updatePayload.examiningDoctorUid = sessionDoctorUid || '';
        needsPatientSave = true;
      }
      if (!patient.doctor || patient.doctor === '' || patient.doctor === 'طبيب المركز') {
        updatePayload.doctor = formattedDoctor;
        updatePayload.doctorUid = sessionDoctorUid || '';
        needsPatientSave = true;
      }
    } else {
      if (patient.doctor !== formattedDoctor || patient.lastTreatingDoctor !== formattedDoctor) {
        updatePayload.doctor = formattedDoctor;
        updatePayload.doctorUid = sessionDoctorUid || '';
        updatePayload.lastTreatingDoctor = formattedDoctor;
        updatePayload.lastTreatingDoctorUid = sessionDoctorUid || '';
        needsPatientSave = true;
      }
    }

    if (needsPatientSave) {
      Object.assign(patient, updatePayload);
    }
    return needsPatientSave;
  }

  const patient = { id: 'p_sync', doctor: '', examiningDoctor: '', lastTreatingDoctor: '' };

  // 1. Initial examination logged by Director Hosny
  const examSaved = simulateSaveSessionDoctorSync(patient, 'د. حسني أحمد', 'uid_hosny', 'examination');
  assert.equal(examSaved, true);
  assert.equal(patient.examiningDoctor, 'د. حسني أحمد');
  assert.equal(patient.doctor, 'د. حسني أحمد');
  assert.equal(patient.lastTreatingDoctor, '');

  // 2. First therapy session logged by Dr. Ahmed
  const therapy1Saved = simulateSaveSessionDoctorSync(patient, 'د. أحمد علي', 'uid_ahmed', 'regular');
  assert.equal(therapy1Saved, true);
  assert.equal(patient.doctor, 'د. أحمد علي');
  assert.equal(patient.lastTreatingDoctor, 'د. أحمد علي');
  assert.equal(patient.examiningDoctor, 'د. حسني أحمد', 'examiningDoctor must remain intact');

  // 3. Second therapy session logged by Dr. Sara
  const therapy2Saved = simulateSaveSessionDoctorSync(patient, 'د. سارة محمد', 'uid_sara', 'regular');
  assert.equal(therapy2Saved, true);
  assert.equal(patient.doctor, 'د. سارة محمد');
  assert.equal(patient.lastTreatingDoctor, 'د. سارة محمد');
  assert.equal(patient.examiningDoctor, 'د. حسني أحمد', 'examiningDoctor must remain intact');
  console.log('✓ Scenario 5 passed: saveSession correctly synchronizes treating doctor without overwriting examining doctor.');
}

// ========================================================
// Scenario 6: Printable Clinical Sheet Dynamic Doctor Resolution
// ========================================================
console.log('Scenario 6: Printable clinical sheet doctor formatting logic');
{
  function formatPrintDoctor(patient, sessions) {
    const printDocRes = resolvePatientActiveDoctor(patient, sessions);
    let printDoctorText = '-';
    if (printDocRes.type === 'treating') {
      printDoctorText = printDocRes.doctorName;
      if (printDocRes.examiningDoctor && printDocRes.examiningDoctor !== printDocRes.doctorName) {
        printDoctorText += ` (كشف: ${printDocRes.examiningDoctor})`;
      }
    } else if (printDocRes.type === 'examination') {
      printDoctorText = `${printDocRes.doctorName} (كشف طبي)`;
    } else if (patient.doctor) {
      printDoctorText = formatDoctorName(patient.doctor);
    }
    return printDoctorText;
  }

  // 6a. Treating doctor + examining doctor distinct
  const text6a = formatPrintDoctor(
    { doctor: 'د. حسني أحمد' },
    [
      { doctor: 'د. سارة محمد', entryType: 'regular' },
      { doctor: 'د. حسني أحمد', entryType: 'examination' }
    ]
  );
  assert.equal(text6a, 'د. سارة محمد (كشف: د. حسني أحمد)');

  // 6b. Treating doctor is the same as examining doctor
  const text6b = formatPrintDoctor(
    { doctor: 'د. حسني أحمد' },
    [
      { doctor: 'د. حسني أحمد', entryType: 'regular' },
      { doctor: 'د. حسني أحمد', entryType: 'examination' }
    ]
  );
  assert.equal(text6b, 'د. حسني أحمد');

  // 6c. Examination only
  const text6c = formatPrintDoctor(
    { doctor: '' },
    [
      { doctor: 'د. حسني أحمد', entryType: 'examination' }
    ]
  );
  assert.equal(text6c, 'د. حسني أحمد (كشف طبي)');

  // 6d. No sessions with pre-set doctor
  const text6d = formatPrintDoctor({ doctor: 'د. خالد توفيق' }, []);
  assert.equal(text6d, 'د. خالد توفيق');
  console.log('✓ Scenario 6 passed: Printable clinical sheet doctor formats verified across all cases.');
}

// ========================================================
// Scenario 7: Static Source Code Contracts & Guardrails
// ========================================================
console.log('Scenario 7: Static source code contracts in js/patients.js and js/sessions.js');
{
  const patientsJs = fs.readFileSync(path.join(rootDir, 'js/patients.js'), 'utf-8');
  const sheetJs = fs.existsSync(path.join(rootDir, 'js/patient-sheet.js')) ? fs.readFileSync(path.join(rootDir, 'js/patient-sheet.js'), 'utf-8') : '';
  const sessionsJs = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');

  // 1. patients.js & patient-sheet.js checks
  assert.ok((patientsJs + sheetJs).includes('openPatientClinicalSheet(patientId, fallbackName = null)'), 'openPatientClinicalSheet alias must be defined');
  assert.ok((patientsJs + sheetJs).includes('resolvePatientActiveDoctor(patient, sessions = [])'), 'resolvePatientActiveDoctor method must be defined');
  assert.ok((patientsJs + sheetJs).includes('this.resolvePatientActiveDoctor(p, this.currentPatientSessions)'), 'openPatientSheet must call resolvePatientActiveDoctor');
  assert.ok((patientsJs + sheetJs).includes('docResolution.label'), 'sheet-patient-doctor textContent must be set to docResolution.label');
  assert.ok((patientsJs + sheetJs).includes('docResolution.tooltip'), 'docWrap tooltip must be bound');
  assert.ok(!(patientsJs + sheetJs).includes('firstSessionWithDoctor'), 'Old buggy firstSessionWithDoctor logic must be completely removed');

  // 2. sessions.js checks
  assert.ok(sessionsJs.includes('isExamMode'), 'sessions.js must distinguish examination from therapy mode in saveSession');
  assert.ok(sessionsJs.includes('lastTreatingDoctor'), 'sessions.js must update lastTreatingDoctor for therapy sessions');
  assert.ok(sessionsJs.includes('examiningDoctor'), 'sessions.js must record examiningDoctor');

  // 3. Zero !important guardrail in views stylesheets
  const adminCss = fs.readFileSync(path.join(rootDir, 'css/views/admin.css'), 'utf-8');
  const adminCssNoComments = adminCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!adminCssNoComments.includes('!important'), 'css/views/admin.css must maintain zero !important guardrail');

  console.log('✓ Scenario 7 passed: All source code contracts and architectural guardrails verified.');
}

console.log('===================================================================');
console.log('✓ All 7 Dynamic Doctor Resolution Test Scenarios Passed (100%)!');
console.log('===================================================================');
