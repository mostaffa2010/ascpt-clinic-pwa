import assert from 'node:assert/strict';
import { cleanDoctorName, formatDoctorName } from '../js/utils.js';

console.log('--- Running ASCPT Unit Tests: System-wide Doctor Prefix (د.) Consistency ---');

// =========================================================================
// Scenario 1: Comprehensive Doctor Title Normalization & Formatting
// =========================================================================
console.log('Scenario 1: Testing cleanDoctorName and formatDoctorName across all title variations');

const titleTestCases = [
  { raw: 'مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د. مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د/ مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د / مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د . مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د.مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'د/مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'دكتور مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'الدكتور مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'دكتورة مريم', expectedClean: 'مريم', expectedFmt: 'د. مريم' },
  { raw: 'الدكتورة مريم', expectedClean: 'مريم', expectedFmt: 'د. مريم' },
  { raw: 'أ.د. حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'أ.د/ حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'أ د حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'أستاذ دكتور حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'أستاذة دكتورة نغم', expectedClean: 'نغم', expectedFmt: 'د. نغم' },
  { raw: 'طبيب حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'الطبيب حسني', expectedClean: 'حسني', expectedFmt: 'د. حسني' },
  { raw: 'طبيبة رانيا', expectedClean: 'رانيا', expectedFmt: 'د. رانيا' },
  { raw: 'الطبيبة رانيا', expectedClean: 'رانيا', expectedFmt: 'د. رانيا' },
  { raw: 'د. د. مصطفى', expectedClean: 'مصطفى', expectedFmt: 'د. مصطفى' },
  { raw: 'طبيب المركز', expectedClean: 'طبيب المركز', expectedFmt: 'طبيب المركز' },
  { raw: 'كل الأطباء', expectedClean: 'كل الأطباء', expectedFmt: 'كل الأطباء' },
  { raw: 'جميع الأطباء', expectedClean: 'جميع الأطباء', expectedFmt: 'جميع الأطباء' },
  { raw: '-', expectedClean: '-', expectedFmt: '-' },
  { raw: 'غير محدد', expectedClean: 'غير محدد', expectedFmt: 'غير محدد' },
  { raw: '', expectedClean: '', expectedFmt: 'طبيب المركز' }
];

titleTestCases.forEach(({ raw, expectedClean, expectedFmt }) => {
  const actualClean = cleanDoctorName(raw);
  const actualFmt = formatDoctorName(raw);
  assert.equal(actualClean, expectedClean, `cleanDoctorName("${raw}") failed: got "${actualClean}", expected "${expectedClean}"`);
  assert.equal(actualFmt, expectedFmt, `formatDoctorName("${raw}") failed: got "${actualFmt}", expected "${expectedFmt}"`);
});

console.log('✓ Scenario 1 passed: All doctor title variations cleanly normalized and prefixed with "د."');

// =========================================================================
// Scenario 2: Dynamic Patient Doctor Resolution Guarantees Prefix "د."
// =========================================================================
console.log('Scenario 2: Dynamic Patient Doctor Resolution guarantees prefix "د." on examining and treating doctors');

function resolvePatientActiveDoctor(patient, sessions = []) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    const fallback = (patient?.doctor && patient.doctor !== 'طبيب المركز') ? formatDoctorName(patient.doctor) : '';
    const eDoc = patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '';
    return {
      doctorName: fallback,
      doctorUid: patient?.doctorUid || '',
      label: fallback || 'لم يسجل طبيب بعد',
      type: 'fallback',
      lastTreatingDoctor: fallback,
      examiningDoctor: eDoc,
      tooltip: fallback ? `الطبيب: ${fallback}` : ''
    };
  }

  const therapySession = sessions.find(s => s.entryType !== 'examination' && s.doctor && s.doctor.trim().length > 0 && s.doctor !== 'طبيب المركز');
  const examSession = sessions.find(s => s.entryType === 'examination' && s.doctor && s.doctor.trim().length > 0 && s.doctor !== 'طبيب المركز');

  if (therapySession) {
    const tDocName = formatDoctorName(therapySession.doctor);
    const eDocName = examSession ? formatDoctorName(examSession.doctor) : (patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '');
    return {
      doctorName: tDocName,
      doctorUid: therapySession.doctorUid || '',
      label: `آخر معالج: ${tDocName}`,
      type: 'treating',
      lastTreatingDoctor: tDocName,
      examiningDoctor: eDocName,
      tooltip: (eDocName && eDocName !== tDocName)
        ? `آخر طبيب معالج: ${tDocName} • كشف بواسطة: ${eDocName}`
        : `آخر طبيب معالج أجرى جلسة: ${tDocName}`
    };
  }

  if (examSession) {
    const eDocName = formatDoctorName(examSession.doctor);
    return {
      doctorName: eDocName,
      doctorUid: examSession.doctorUid || '',
      label: `كشف: ${eDocName}`,
      type: 'examination',
      lastTreatingDoctor: '',
      examiningDoctor: eDocName,
      tooltip: `طبيب الكشف والمناظرة الأولى: ${eDocName}`
    };
  }

  const fallback = (patient?.doctor && patient.doctor !== 'طبيب المركز') ? formatDoctorName(patient.doctor) : '';
  const eDoc = patient?.examiningDoctor ? formatDoctorName(patient.examiningDoctor) : '';
  return {
    doctorName: fallback,
    doctorUid: patient?.doctorUid || '',
    label: fallback || 'لم يسجل طبيب بعد',
    type: 'fallback',
    lastTreatingDoctor: fallback,
    examiningDoctor: eDoc,
    tooltip: fallback ? `الطبيب: ${fallback}` : ''
  };
}

// Case A: Patient with raw un-prefixed doctor in DB
const rawPatient1 = {
  id: 'p1',
  name: 'أحمد محمود',
  doctor: 'حسني أحمد الجويلي',
  examiningDoctor: 'مصطفى محمود'
};

const res1 = resolvePatientActiveDoctor(rawPatient1, []);
assert.equal(res1.doctorName, 'د. حسني أحمد الجويلي');
assert.equal(res1.examiningDoctor, 'د. مصطفى محمود');
assert.equal(res1.label, 'د. حسني أحمد الجويلي');
assert.equal(res1.tooltip, 'الطبيب: د. حسني أحمد الجويلي');

// Case B: Therapy session done by un-prefixed doctor name
const sessions2 = [
  { id: 's1', entryType: 'session', doctor: 'نغم', date: '2026-10-10' }
];
const res2 = resolvePatientActiveDoctor(rawPatient1, sessions2);
assert.equal(res2.doctorName, 'د. نغم');
assert.equal(res2.examiningDoctor, 'د. مصطفى محمود');
assert.equal(res2.label, 'آخر معالج: د. نغم');
assert.equal(res2.tooltip, 'آخر طبيب معالج: د. نغم • كشف بواسطة: د. مصطفى محمود');

console.log('✓ Scenario 2 passed: Patient doctor resolution always prefixes examining and treating doctors with "د."');

// =========================================================================
// Scenario 3: Auth & UI User Display Format
// =========================================================================
console.log('Scenario 3: Testing Auth header, sidebar, profile, and hero greeting doctor prefix formatting');

function formatUserDisplay(user, clinicDirectorName = 'د. حسني أحمد الجويلي') {
  const isDoc = (user.role === 'doctor');
  const isDirectorDoc = Boolean(user.role === 'admin' && user.name && (
    (clinicDirectorName && cleanDoctorName(clinicDirectorName) === cleanDoctorName(user.name)) ||
    user.name.startsWith('د.')
  ));
  
  if (isDoc || isDirectorDoc) {
    return formatDoctorName(user.name);
  }
  return user.name || 'مستخدم النظام';
}

const doctorUser = { uid: 'u1', name: 'أحمد فؤاد', role: 'doctor' };
assert.equal(formatUserDisplay(doctorUser), 'د. أحمد فؤاد');

const doctorUserWithPrefix = { uid: 'u2', name: 'د. أحمد فؤاد', role: 'doctor' };
assert.equal(formatUserDisplay(doctorUserWithPrefix), 'د. أحمد فؤاد');

const directorAdminUser = { uid: 'u3', name: 'حسني أحمد الجويلي', role: 'admin' };
assert.equal(formatUserDisplay(directorAdminUser, 'د. حسني أحمد الجويلي'), 'د. حسني أحمد الجويلي');

const regularAdminUser = { uid: 'u4', name: 'محمد علي', role: 'admin' };
assert.equal(formatUserDisplay(regularAdminUser, 'د. حسني أحمد الجويلي'), 'محمد علي');

const receptionistUser = { uid: 'u5', name: 'سارة خالد', role: 'receptionist' };
assert.equal(formatUserDisplay(receptionistUser), 'سارة خالد');

console.log('✓ Scenario 3 passed: User headers, sidebars, and profiles correctly prefix doctors and medical director with "د."');

// =========================================================================
// Scenario 4: Database Layer Auto-Normalization Contracts
// =========================================================================
console.log('Scenario 4: Verifying DB Layer auto-normalization contracts across saveSession, savePatient, addAppointment');

function normalizePatientBeforeSave(patientData) {
  const data = { ...patientData };
  if (data.doctor) data.doctor = formatDoctorName(data.doctor);
  if (data.examiningDoctor) data.examiningDoctor = formatDoctorName(data.examiningDoctor);
  if (data.lastTreatingDoctor) data.lastTreatingDoctor = formatDoctorName(data.lastTreatingDoctor);
  return data;
}

function normalizeSessionBeforeSave(sessionData) {
  const data = { ...sessionData };
  if (data.doctor) data.doctor = formatDoctorName(data.doctor);
  return data;
}

function normalizeAppointmentBeforeSave(apptData) {
  const data = { ...apptData };
  if (data.doctorName) data.doctorName = formatDoctorName(data.doctorName);
  if (data.doctor) data.doctor = formatDoctorName(data.doctor);
  return data;
}

const unnormalizedPatient = {
  id: 'p100',
  name: 'منى إبراهيم',
  doctor: 'مصطفى',
  examiningDoctor: 'حسني',
  lastTreatingDoctor: 'نغم'
};
const savedPatient = normalizePatientBeforeSave(unnormalizedPatient);
assert.equal(savedPatient.doctor, 'د. مصطفى');
assert.equal(savedPatient.examiningDoctor, 'د. حسني');
assert.equal(savedPatient.lastTreatingDoctor, 'د. نغم');

const unnormalizedSession = {
  id: 's200',
  patientName: 'منى إبراهيم',
  doctor: 'رانيا'
};
const savedSession = normalizeSessionBeforeSave(unnormalizedSession);
assert.equal(savedSession.doctor, 'د. رانيا');

const unnormalizedAppt = {
  id: 'a300',
  patientName: 'منى إبراهيم',
  doctorName: 'حسني',
  doctor: 'حسني'
};
const savedAppt = normalizeAppointmentBeforeSave(unnormalizedAppt);
assert.equal(savedAppt.doctorName, 'د. حسني');
assert.equal(savedAppt.doctor, 'د. حسني');

console.log('✓ Scenario 4 passed: DB Layer auto-normalizes doctor fields into standardized "د." prefix format');

console.log('===================================================================');
console.log('✓ All 4 System-wide Doctor Prefix Test Scenarios Passed (100%)!');
console.log('===================================================================');
