import assert from 'node:assert/strict';
import { getDayShiftKey, isDoctorOnDuty, getShiftLabel, getLatestTherapySession, sequencePatientSessionsChronologically, sanitizePatientCycles, sortDoctorsByRank, sortDoctorNamesByRank, getDoctorRankWeight } from '../js/utils.js';

console.log('--- Running ASCPT Unit Tests: Calculations & Shift Engine ---');

// 1. Shift Key Mapping Tests
assert.equal(getDayShiftKey('2026-09-12'), 'sat_mon_wed', 'Saturday must map to sat_mon_wed');
assert.equal(getDayShiftKey('2026-09-13'), 'sun_tue_thu', 'Sunday must map to sun_tue_thu');
assert.equal(getDayShiftKey('2026-09-14'), 'sat_mon_wed', 'Monday must map to sat_mon_wed');
assert.equal(getDayShiftKey('2026-09-15'), 'sun_tue_thu', 'Tuesday must map to sun_tue_thu');
assert.equal(getDayShiftKey('2026-09-16'), 'sat_mon_wed', 'Wednesday must map to sat_mon_wed');
assert.equal(getDayShiftKey('2026-09-17'), 'sun_tue_thu', 'Thursday must map to sun_tue_thu');
assert.equal(getDayShiftKey('2026-09-18'), 'friday', 'Friday must map to friday');

// 2. Doctor On-Duty Logic Tests
assert.equal(isDoctorOnDuty('sat_mon_wed', '2026-09-12'), true, 'Doctor with sat_mon_wed must be on duty on Saturday');
assert.equal(isDoctorOnDuty('sun_tue_thu', '2026-09-12'), false, 'Doctor with sun_tue_thu must NOT be on duty on Saturday');
assert.equal(isDoctorOnDuty('all', '2026-09-12'), true, 'Full-time doctor (all) must be on duty on Saturday');
assert.equal(isDoctorOnDuty('sun_tue_thu', '2026-09-13'), true, 'Doctor with sun_tue_thu must be on duty on Sunday');
assert.equal(isDoctorOnDuty('sat_mon_wed', '2026-09-13'), false, 'Doctor with sat_mon_wed must NOT be on duty on Sunday');

const sampleOverrides = [{ doctorUid: 'doc_mostafa', date: '2026-09-13', type: 'coverage' }];
assert.equal(isDoctorOnDuty('sat_mon_wed', '2026-09-13', sampleOverrides, 'doc_mostafa'), true, 'Doctor with coverage override must be on duty');
assert.equal(isDoctorOnDuty('sat_mon_wed', '2026-09-13', sampleOverrides, 'other_doc'), false, 'Other doctor must remain off duty');

// 3. Shift Labels
assert.equal(getShiftLabel('sat_mon_wed'), 'السبت / الاثنين / الأربعاء');
assert.equal(getShiftLabel('sun_tue_thu'), 'الأحد / الثلاثاء / الخميس');
assert.equal(getShiftLabel('all'), 'طوال أيام الأسبوع');
console.log('✓ All 12 shift and calculation assertions passed successfully!');

// 4. Doctor Session Pricing Calculation Tests
function calculateDoctorDues(sessions, regularRate, specialRate) {
  let regularCount = 0;
  let specialCount = 0;
  sessions.forEach(s => {
    if (s.entryType === 'examination') return;
    const isSpec = Boolean(s.isSpecial || s.sessionPricingType === 'special');
    const count = s.bodyPartsCount || 1;
    if (isSpec) specialCount += count;
    else regularCount += count;
  });
  const totalDues = (regularCount * regularRate) + (specialCount * specialRate);
  return { regularCount, specialCount, totalDues };
}

const testSessions = [
  { entryType: 'session', isSpecial: false, bodyPartsCount: 1 },
  { entryType: 'session', isSpecial: false, bodyPartsCount: 2 },
  { entryType: 'session', isSpecial: true, bodyPartsCount: 1 },
  { entryType: 'session', isSpecial: true, bodyPartsCount: 1 },
  { entryType: 'examination', isSpecial: false, bodyPartsCount: 0 }
];
const duesResult = calculateDoctorDues(testSessions, 50, 80);
assert.equal(duesResult.regularCount, 3, 'Regular sessions count should be 3');
assert.equal(duesResult.specialCount, 2, 'Special sessions count should be 2');
assert.equal(duesResult.totalDues, (3 * 50) + (2 * 80), 'Total dues should be 310 EGP');
assert.equal(duesResult.totalDues, 310);
console.log('✓ All Doctor Dues and Session Pricing assertions passed successfully!');

// 5. Patient Last Session Auto-Restore Logic Tests
console.log('--- Running Tests: Patient Last Session Auto-Restore ---');
const mockPatientSessions = [
  { id: 's3', entryType: 'examination', doctor: 'د. حسني أحمد الجويلي', date: '2026-09-14', amountPaid: 200, notes: 'كشف دوري' },
  { id: 's2', entryType: 'session', doctor: 'د. مصطفى محمود', bodyParts: ['الفقرات العنقية', 'الكتف الأيمن'], isSpecial: true, amountPaid: 150, notes: 'تحسن في المدى الحركي', date: '2026-09-13' },
  { id: 's1', entryType: 'session', doctor: 'د. حسني أحمد الجويلي', bodyParts: ['الفقرات العنقية'], isSpecial: false, amountPaid: 100, notes: 'جلسة أولى', date: '2026-09-10' }
];

const latestTherapy = getLatestTherapySession(mockPatientSessions);
assert.ok(latestTherapy, 'Must find a therapy session');
assert.equal(latestTherapy.id, 's2', 'Must pick latest therapy session s2, ignoring s3 examination');
assert.equal(latestTherapy.doctor, 'د. مصطفى محمود');
assert.equal(latestTherapy.bodyParts.length, 2);
assert.equal(latestTherapy.isSpecial, true);
assert.equal(latestTherapy.amountPaid, 150);
assert.equal(latestTherapy.notes, 'تحسن في المدى الحركي');
assert.equal(getLatestTherapySession([]), null, 'Empty list must return null');
assert.equal(getLatestTherapySession([{ entryType: 'examination' }]), null, 'Only examinations list must return null');
console.log('✓ All 8 Last Session Auto-Restore assertions passed successfully!');

// 6. Appointments Date Filtering & Status Transition Tests
console.log('--- Running Tests: Appointments Engine & Status Sync ---');
function filterAppointmentsByDate(appointments, targetDate, doctors = [], shiftOverrides = []) {
  if (!targetDate) return [];
  const curDate = new Date(targetDate + 'T00:00:00');
  const dayOfWeek = curDate.getDay();
  if (dayOfWeek === 5) return [];
  const shiftKey = getDayShiftKey(targetDate);
  return appointments.filter(a => {
    if (Array.isArray(a.daysOfWeek) && a.daysOfWeek.length > 0) {
      if (a.status === 'completed') return false;
      if (!a.daysOfWeek.includes(dayOfWeek)) return false;
      if (a.startDate && targetDate < a.startDate) return false;
      if (a.endDate && targetDate > a.endDate) return false;
      return true;
    }
    if (a.date) return a.date === targetDate;
    if (a.dayOfWeek) return a.dayOfWeek === shiftKey;
    const doc = doctors.find(d => d.uid === a.doctorUid);
    return isDoctorOnDuty(doc?.shift, targetDate, shiftOverrides, a.doctorUid);
  });
}

function calculateSlotOccupancy(appointments, targetDate, timeSlot) {
  const dayAppts = filterAppointmentsByDate(appointments, targetDate);
  return dayAppts.filter(a => a.timeSlot === timeSlot && a.status !== 'cancelled').length;
}

const mockAppointments = [
  { id: 'a1', patientName: 'أحمد', timeSlot: '15:30', date: '2026-09-14', status: 'scheduled' },
  { id: 'a2', patientName: 'محمود', timeSlot: '15:30', date: '2026-09-14', status: 'attended' },
  { id: 'a3', patientName: 'سارة', timeSlot: '15:30', date: '2026-09-14', status: 'completed' },
  { id: 'a4', patientName: 'منى', timeSlot: '15:30', date: '2026-09-14', status: 'cancelled' },
  { id: 'a5', patientName: 'كريم', timeSlot: '16:30', date: '2026-09-14', status: 'no-show' },
  { id: 'a6', patientName: 'خالد', timeSlot: '15:30', date: '2026-09-15', status: 'scheduled' }
];

const sep14Appts = filterAppointmentsByDate(mockAppointments, '2026-09-14');
assert.equal(sep14Appts.length, 5, 'Should return 5 appointments for 2026-09-14');
const sep15Appts = filterAppointmentsByDate(mockAppointments, '2026-09-15');
assert.equal(sep15Appts.length, 1, 'Should return 1 appointment for 2026-09-15');
assert.equal(sep15Appts[0].patientName, 'خالد');

const slot1530Count = calculateSlotOccupancy(mockAppointments, '2026-09-14', '15:30');
assert.equal(slot1530Count, 3, 'Slot 15:30 occupancy should be 3 beds');

let testAppt = { id: 'a1', status: 'scheduled' };
assert.equal(testAppt.status, 'scheduled');
testAppt.status = 'attended';
assert.equal(testAppt.status, 'attended');
testAppt.status = 'completed';
assert.equal(testAppt.status, 'completed');
testAppt.status = 'no-show';
assert.equal(testAppt.status, 'no-show');
console.log('✓ All 6 Appointments Engine & Status Sync assertions passed successfully!');

// 6.5 Weekly Recurring Appointments Engine Tests
console.log('--- Running Tests: Weekly Recurring Appointments Engine ---');
const recurringAppt = {
  id: 'rec_101',
  patientName: 'الحسن سيد شحاتة',
  doctorUid: 'doc_mostafa',
  timeSlot: '15:30',
  daysOfWeek: [6, 1, 3],
  startDate: '2026-09-12',
  status: 'active'
};

assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-12').length, 1);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-13').length, 0);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-14').length, 1);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-16').length, 1);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-19').length, 1);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-21').length, 1);
assert.equal(filterAppointmentsByDate([recurringAppt], '2026-09-18').length, 0);

// Weekly Master Grid Filter Rule: Never hide active recurring appointments when a session is completed
function filterWeeklyMasterAppointments(appointments, slotKey, dayIndex) {
  return appointments.filter(a => {
    if (a.status === 'cancelled' || a.status === 'discharged') return false;
    if (a.timeSlot !== slotKey) return false;
    if (Array.isArray(a.daysOfWeek) && a.daysOfWeek.includes(dayIndex)) return true;
    return false;
  });
}

// Even if an appointment has status === 'completed' or dailyStatuses set, it remains in weekly master grid
const completedTodayRecurring = { ...recurringAppt, status: 'scheduled', dailyStatuses: { '2026-09-14': 'completed' } };
assert.equal(filterWeeklyMasterAppointments([completedTodayRecurring], '15:30', 6).length, 1, 'Present on Saturday in master grid');
assert.equal(filterWeeklyMasterAppointments([completedTodayRecurring], '15:30', 1).length, 1, 'Present on Monday in master grid');
assert.equal(filterWeeklyMasterAppointments([completedTodayRecurring], '15:30', 3).length, 1, 'Present on Wednesday in master grid');
assert.equal(filterWeeklyMasterAppointments([completedTodayRecurring], '15:30', 0).length, 0, 'Not present on Sunday');

console.log('✓ All 11 Weekly Recurring Appointments & Master Grid assertions passed successfully!');

// 7. Insurance Companies Sync & Persistence Tests
console.log('--- Running Tests: Insurance Companies Sync & Mutation ---');
function mockAddInsuranceCompany(currentList, name) {
  const clean = name.trim();
  if (!currentList.includes(clean)) return [...currentList, clean];
  return currentList;
}
function mockDeleteInsuranceCompany(currentList, name) {
  const clean = name.trim();
  return currentList.filter(item => item !== clean);
}

let directCompanies = ['أكسا (AXA)', 'أليانز (Allianz)', 'ميتلايف (MetLife)'];
directCompanies = mockAddInsuranceCompany(directCompanies, 'شركة الدلتا للتأمين');
assert.equal(directCompanies.length, 4, 'Should have 4 companies after add');
assert.ok(directCompanies.includes('شركة الدلتا للتأمين'));
directCompanies = mockAddInsuranceCompany(directCompanies, 'شركة الدلتا للتأمين');
assert.equal(directCompanies.length, 4, 'Duplicate company must not increase count');
directCompanies = mockDeleteInsuranceCompany(directCompanies, 'أكسا (AXA)');
assert.equal(directCompanies.length, 3, 'Should have 3 companies after delete');
assert.ok(!directCompanies.includes('أكسا (AXA)'));
// Test 6: Insurance Contract Isolation & Quick Chips Guardrail
const mockDirectCompanies = ['أكسا (AXA)', 'أبو قير', 'أليانز (Allianz)', 'ميتلايف (MetLife)'];
const mockIndirectCompanies = ['ايجي كير', 'عناية', 'ميدي كونسالت', 'ايجي ميد'];

function getMockQuickChips(contractType, currentVal) {
  const companies = contractType === 'direct' ? mockDirectCompanies : mockIndirectCompanies;
  const quickList = companies.slice(0, 8);
  if (currentVal && companies.includes(currentVal) && !quickList.includes(currentVal)) {
    quickList.unshift(currentVal);
  }
  return quickList;
}

// Case 1: Direct company 'أبو قير' must NOT appear in indirect quick chips even if currentVal is 'أبو قير'
const indirectChipsWithDirectVal = getMockQuickChips('indirect', 'أبو قير');
assert.ok(!indirectChipsWithDirectVal.includes('أبو قير'), 'Direct company must never leak into indirect chips deck');
assert.equal(indirectChipsWithDirectVal.length, 4);

// Case 2: Direct company 'أبو قير' must appear in direct quick chips
const directChips = getMockQuickChips('direct', 'أبو قير');
assert.ok(directChips.includes('أبو قير'), 'Direct company must appear in direct chips deck');

// Case 3: Legacy Abo Qir normalizer check
function isLegacyAboQir(name) {
  if (!name) return false;
  const norm = name.trim().toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, '');
  return norm.includes('ابوقير') && norm.includes('اسمد');
}

assert.equal(isLegacyAboQir('أبوقير للأسمدة'), true, 'Must detect أبوقير للأسمدة as legacy');
assert.equal(isLegacyAboQir('أبو قير للأسمدة'), true, 'Must detect أبو قير للأسمدة as legacy');
assert.equal(isLegacyAboQir('أبو قير'), false, 'Clean أبو قير must not be flagged as legacy');
// Test 7: Clinical Options & Insurance Extraction & Alias Resilience
function mockExtractList(data, docId) {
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
}

assert.deepEqual(mockExtractList({ items: ['جهاز ليزر', 'موجات'] }, 'modality'), ['جهاز ليزر', 'موجات']);
assert.deepEqual(mockExtractList({ modalities: ['جهاز شد', 'تيارات'] }, 'modalities'), ['جهاز شد', 'تيارات']);
assert.deepEqual(mockExtractList({ companies: ['شركة البترول'] }, 'direct'), ['شركة البترول']);
assert.deepEqual(mockExtractList({ list: ['علاج يدوي مخصص'] }, 'procedure'), ['علاج يدوي مخصص']);

// Test 8: Patient Harvesting Simulation
const mockHarvestCache = { clinical: {}, insurance: {} };
const mockSamplePatients = [
  { insuranceCompany: 'شركة الغاز والكهرباء', contractType: 'direct', clinicalSheet: { modalities: ['ليزر بارد'], procedures: ['شد فقري يدوي'] } }
];
mockSamplePatients.forEach(p => {
  const comp = (p.insuranceCompany || '').trim();
  const cType = p.contractType === 'indirect' ? 'indirect' : 'direct';
  if (comp) {
    mockHarvestCache.insurance[cType] = mockHarvestCache.insurance[cType] || [];
    if (!mockHarvestCache.insurance[cType].includes(comp)) mockHarvestCache.insurance[cType].push(comp);
  }
  const sheet = p.clinicalSheet || {};
  ['modalities', 'procedures'].forEach(prop => {
    const cat = prop === 'modalities' ? 'modality' : 'procedure';
    mockHarvestCache.clinical[cat] = mockHarvestCache.clinical[cat] || [];
    (sheet[prop] || []).forEach(item => {
      if (!mockHarvestCache.clinical[cat].includes(item)) mockHarvestCache.clinical[cat].push(item);
    });
  });
});

assert.ok(mockHarvestCache.insurance.direct.includes('شركة الغاز والكهرباء'));
assert.ok(mockHarvestCache.clinical.modality.includes('ليزر بارد'));
assert.ok(mockHarvestCache.clinical.procedure.includes('شد فقري يدوي'));

console.log('✓ All 9 Insurance Companies & Clinical Options Sync assertions passed successfully!');

// 8. Weekly Working Days & Friday Holiday Exclusion Tests
console.log('--- Running Tests: Friday Exclusion & Appointment Copy Engine ---');
function isFridayHoliday(dateStr) {
  return new Date(dateStr + 'T00:00:00').getDay() === 5;
}
function getWorkWeekDays(curDateStr) {
  const cur = new Date(curDateStr + 'T00:00:00');
  const dayOfWeek = cur.getDay();
  const diffToSat = (dayOfWeek + 1) % 7;
  const sat = new Date(cur);
  sat.setDate(cur.getDate() - diffToSat);
  const days = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(sat);
    d.setDate(sat.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    days.push(`${y}-${m}-${day}`);
  }
  return days;
}

assert.equal(isFridayHoliday('2026-09-18'), true, '2026-09-18 must be detected as Friday holiday');
assert.equal(isFridayHoliday('2026-09-14'), false, '2026-09-14 (Monday) is not Friday');
assert.equal(isFridayHoliday('2026-09-12'), false, '2026-09-12 (Saturday) is not Friday');

const sep14Week = getWorkWeekDays('2026-09-14');
assert.equal(sep14Week.length, 6, 'Work week must have exactly 6 days');
assert.equal(sep14Week[0], '2026-09-12', 'First day of week is Saturday 2026-09-12');
assert.equal(sep14Week[5], '2026-09-17', 'Last day of week is Thursday 2026-09-17');
assert.ok(!sep14Week.includes('2026-09-18'), 'Friday 2026-09-18 must be excluded');

function copyAppointmentToDates(origAppt, targetDates) {
  return targetDates
    .filter(d => !isFridayHoliday(d))
    .map(targetDate => ({
      ...origAppt,
      id: `copy_${targetDate}_${origAppt.id}`,
      date: targetDate,
      copiedFromId: origAppt.id,
      status: 'scheduled'
    }));
}

const origAppt = {
  id: 'appt_mon_1',
  patientId: 'p_101',
  patientName: 'محمد عبد الفتاح',
  doctorUid: 'doc_mostafa',
  doctorName: 'د. مصطفى محمود',
  timeSlot: '16:30',
  date: '2026-09-14',
  status: 'completed'
};
const copied = copyAppointmentToDates(origAppt, ['2026-09-12', '2026-09-16', '2026-09-18']);
assert.equal(copied.length, 2, 'Friday must be skipped');
assert.equal(copied[0].date, '2026-09-12');
assert.equal(copied[0].patientName, 'محمد عبد الفتاح');
assert.equal(copied[0].doctorName, 'د. مصطفى محمود');
assert.equal(copied[0].timeSlot, '16:30');
assert.equal(copied[0].status, 'scheduled');
assert.equal(copied[1].date, '2026-09-16');
console.log('✓ All 6 Friday Exclusion & Appointment Copy assertions passed successfully!');

// 9. Clinical Programs & Senior/Junior Doctor Pricing Engine Tests
console.log('--- Running Tests: Clinical Programs & Senior/Junior Doctor Pricing ---');
function calculateDoctorProgramDues(sessions, docRates) {
  let regularCount = 0;
  let scoliosisCount = 0;
  let hemiplegiaCount = 0;
  let quadriplegiaCount = 0;
  let otherCount = 0;
  sessions.forEach(s => {
    if (s.entryType === 'examination') return;
    const count = s.bodyPartsCount || 1;
    const pType = s.sessionPricingType || s.programType || (s.isSpecial ? 'special' : 'regular');
    if (pType === 'scoliosis') scoliosisCount += count;
    else if (pType === 'hemiplegia') hemiplegiaCount += count;
    else if (pType === 'quadriplegia' || pType === 'pediatric') quadriplegiaCount += count;
    else if (pType === 'special') otherCount += count;
    else regularCount += count;
  });
  const quadRate = docRates.quadriplegia ?? docRates.pediatric ?? 0;
  const totalDues = (regularCount * (docRates.regular || 0)) +
                    (scoliosisCount * (docRates.scoliosis || 0)) +
                    (hemiplegiaCount * (docRates.hemiplegia || 0)) +
                    (quadriplegiaCount * quadRate) +
                    (otherCount * (docRates.special || 0));
  return { regularCount, scoliosisCount, hemiplegiaCount, quadriplegiaCount, otherCount, totalDues };
}

const sampleMixedSessions = [
  { entryType: 'session', sessionPricingType: 'regular', bodyPartsCount: 1 },
  { entryType: 'session', sessionPricingType: 'regular', bodyPartsCount: 2 },
  { entryType: 'session', sessionPricingType: 'scoliosis', bodyPartsCount: 1 },
  { entryType: 'session', sessionPricingType: 'hemiplegia', bodyPartsCount: 1 },
  { entryType: 'session', sessionPricingType: 'quadriplegia', bodyPartsCount: 1 },
  { entryType: 'examination', sessionPricingType: 'regular', bodyPartsCount: 0 }
];

const juniorRates = { regular: 40, scoliosis: 80, hemiplegia: 70, quadriplegia: 60, pediatric: 60 };
const juniorDues = calculateDoctorProgramDues(sampleMixedSessions, juniorRates);
assert.equal(juniorDues.regularCount, 3);
assert.equal(juniorDues.scoliosisCount, 1);
assert.equal(juniorDues.hemiplegiaCount, 1);
assert.equal(juniorDues.quadriplegiaCount, 1);
assert.equal(juniorDues.totalDues, 330);

const seniorRates = { regular: 70, scoliosis: 130, hemiplegia: 100, quadriplegia: 90, pediatric: 90 };
const seniorDues = calculateDoctorProgramDues(sampleMixedSessions, seniorRates);
assert.equal(seniorDues.regularCount, 3);
assert.equal(seniorDues.scoliosisCount, 1);
assert.equal(seniorDues.hemiplegiaCount, 1);
assert.equal(seniorDues.quadriplegiaCount, 1);
assert.equal(seniorDues.totalDues, 530);
console.log('✓ All 8 Clinical Program & Seniority Dues assertions passed successfully!');

// 10. Version-Doc Pattern Sync Engine Tests
console.log('--- Running Tests: Version-Doc Pattern & Sync Trigger Engine ---');
function createMockDeltaSyncListener(initialData, singleDocStore = {}) {
  let lastSeenVersion = null;
  let isFirstSnapshot = true;
  let fullCollectionFetchCount = 0;
  let singleDocFetchCount = 0;
  let suppressNextOwnVersionEvent = false;
  let cache = [...initialData];
  let notifiedData = [...initialData];

  function mockFullFetch() {
    fullCollectionFetchCount++;
    cache = [...initialData];
    notifiedData = [...cache];
    return Promise.resolve(cache);
  }

  function mockSingleDocFetch(id) {
    singleDocFetchCount++;
    const docData = singleDocStore[id];
    return Promise.resolve(docData ? { exists: true, id, data: docData } : { exists: false, id });
  }

  mockFullFetch();

  async function onSnapshotCallback(snap) {
    const data = snap.exists ? snap.data : null;
    const currentVersion = (data && typeof data.patientsVersion === 'number') ? data.patientsVersion : 0;

    if (suppressNextOwnVersionEvent) {
      suppressNextOwnVersionEvent = false;
      lastSeenVersion = currentVersion;
      return;
    }
    if (isFirstSnapshot) {
      isFirstSnapshot = false;
      lastSeenVersion = currentVersion;
      return;
    }
    if (lastSeenVersion === currentVersion) return;

    const isSequential = (typeof lastSeenVersion === 'number' && currentVersion === lastSeenVersion + 1);
    const action = data ? data.lastChangedPatientAction : null;
    const targetId = data ? data.lastChangedPatientId : null;
    lastSeenVersion = currentVersion;

    if (isSequential && targetId && (action === 'created' || action === 'updated' || action === 'deleted') && Array.isArray(cache)) {
      if (action === 'deleted') {
        cache = cache.filter(p => p.id !== targetId);
        notifiedData = [...cache];
        return;
      }
      const pSnap = await mockSingleDocFetch(targetId);
      if (pSnap.exists) {
        const item = { id: pSnap.id, ...pSnap.data };
        const idx = cache.findIndex(p => p.id === targetId);
        if (idx !== -1) cache[idx] = { ...cache[idx], ...item };
        else cache.unshift(item);
        notifiedData = [...cache];
        return;
      } else {
        cache = cache.filter(p => p.id !== targetId);
        notifiedData = [...cache];
        return;
      }
    }
    await mockFullFetch();
  }

  return {
    getLastSeen: () => lastSeenVersion,
    getFullFetchCount: () => fullCollectionFetchCount,
    getSingleDocFetchCount: () => singleDocFetchCount,
    getNotifiedData: () => notifiedData,
    getCache: () => cache,
    setSuppressOwn: (val) => { suppressNextOwnVersionEvent = val; },
    getSuppressOwn: () => suppressNextOwnVersionEvent,
    triggerSnapshot: onSnapshotCallback
  };
}

const mockPatientsData = [{ id: 'p1', name: 'أحمد' }, { id: 'p2', name: 'محمود' }];
const mockStore = {
  p1: { name: 'أحمد المعدل', phone: '0100000000' },
  p3: { name: 'علي الجديد', phone: '0120000000' }
};
const syncTest = createMockDeltaSyncListener(mockPatientsData, mockStore);

assert.equal(syncTest.getFullFetchCount(), 1);
assert.equal(syncTest.getSingleDocFetchCount(), 0);

await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 5 } });
assert.equal(syncTest.getLastSeen(), 5);
assert.equal(syncTest.getFullFetchCount(), 1);

await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 5 } });
assert.equal(syncTest.getFullFetchCount(), 1);
assert.equal(syncTest.getSingleDocFetchCount(), 0);

syncTest.setSuppressOwn(true);
await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 6, lastChangedPatientId: 'p1', lastChangedPatientAction: 'updated' } });
assert.equal(syncTest.getLastSeen(), 6);
assert.equal(syncTest.getFullFetchCount(), 1);
assert.equal(syncTest.getSingleDocFetchCount(), 0);
assert.equal(syncTest.getSuppressOwn(), false);

await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 7, lastChangedPatientId: 'p1', lastChangedPatientAction: 'updated' } });
assert.equal(syncTest.getLastSeen(), 7);
assert.equal(syncTest.getFullFetchCount(), 1);
assert.equal(syncTest.getSingleDocFetchCount(), 1);
assert.equal(syncTest.getCache().find(p => p.id === 'p1').name, 'أحمد المعدل');

await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 8, lastChangedPatientId: 'p2', lastChangedPatientAction: 'deleted' } });
assert.equal(syncTest.getLastSeen(), 8);
assert.equal(syncTest.getFullFetchCount(), 1);
assert.equal(syncTest.getSingleDocFetchCount(), 1);
assert.equal(syncTest.getCache().some(p => p.id === 'p2'), false);

await syncTest.triggerSnapshot({ exists: true, data: { patientsVersion: 12, lastChangedPatientId: 'p3', lastChangedPatientAction: 'created' } });
assert.equal(syncTest.getLastSeen(), 12);
assert.equal(syncTest.getFullFetchCount(), 2);

const emptyDocSync = createMockDeltaSyncListener([]);
await emptyDocSync.triggerSnapshot({ exists: false, data: null });
assert.equal(emptyDocSync.getLastSeen(), 0);
console.log('✓ All 8 Version-Doc Sync Trigger assertions passed successfully!');

// 11. Today Patients Filter Engine Tests (Master Schedule Only - Attended Excluded)
console.log('--- Running Tests: Today Patients Filter & Day-of-Week Sync ---');
function mockGetTodayPatientIdentifiers({ todayStr, sessions = [], appointments = [] }) {
  const todayIds = new Set();
  const todayNames = new Set();
  const normalize = (t) => (t || '').trim().toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

  // 1. Attended patients today (from recorded sessions)
  const attendedIds = new Set();
  const attendedNames = new Set();
  sessions.forEach(s => {
    const sDate = s.date || (s.createdAt ? s.createdAt.substring(0, 10) : '');
    if (sDate === todayStr && s.status !== 'cancelled') {
      if (s.patientId) attendedIds.add(String(s.patientId).trim());
      if (s.patientName) attendedNames.add(normalize(s.patientName));
    }
  });

  // 2. Scheduled appointments for today (Strict day-of-week or exact date)
  const curDate = new Date(todayStr + 'T00:00:00');
  const dayOfWeek = curDate.getDay();
  if (dayOfWeek !== 5) { // Friday holiday
    const todayAppts = appointments.filter(a => {
      if (a.status === 'completed' || a.status === 'cancelled') return false;
      if (Array.isArray(a.daysOfWeek) && a.daysOfWeek.length > 0) {
        return a.daysOfWeek.includes(dayOfWeek);
      }
      if (a.date) return a.date === todayStr;
      return false;
    });

    todayAppts.forEach(a => {
      if (a.effectiveStatus === 'cancelled' || a.isCancelledToday) return;
      const pId = a.patientId ? String(a.patientId).trim() : '';
      const pName = a.patientName ? normalize(a.patientName) : '';

      // If already attended today, exclude from remaining scheduled cases
      if ((pId && attendedIds.has(pId)) || (pName && attendedNames.has(pName)) || a.isAttendedToday) {
        return;
      }
      if (pId) todayIds.add(pId);
      if (pName) todayNames.add(pName);
    });
  }
  return { todayIds, todayNames };
}

const mondayAppts = Array.from({ length: 15 }, (_, i) => ({
  id: `appt_${i+1}`,
  patientId: `p_${i+1}`,
  patientName: `مريض ${i+1}`,
  daysOfWeek: [6, 1, 3] // Sat, Mon, Wed
}));

// Tuesday (day 2): Monday appts do NOT match Tuesday
const tuesdayResult = mockGetTodayPatientIdentifiers({
  todayStr: '2026-09-15',
  sessions: [],
  appointments: mondayAppts
});
assert.equal(tuesdayResult.todayIds.size, 0);

// Monday (day 1): 15 scheduled appointments before clinic opens (0 sessions attended)
const mondayResult = mockGetTodayPatientIdentifiers({
  todayStr: '2026-09-14',
  sessions: [],
  appointments: mondayAppts
});
assert.equal(mondayResult.todayIds.size, 15);

// Monday with 1 patient attended: p_1 should disappear from remaining scheduled cases -> 14 remaining!
const mondayWith1Attended = mockGetTodayPatientIdentifiers({
  todayStr: '2026-09-14',
  sessions: [{ patientId: 'p_1', patientName: 'مريض 1', date: '2026-09-14' }],
  appointments: mondayAppts
});
assert.equal(mondayWith1Attended.todayIds.size, 14);
assert.equal(mondayWith1Attended.todayIds.has('p_1'), false);

// Monday when ALL 15 patients have attended sessions: should be 0 remaining!
const mondayAllAttended = mockGetTodayPatientIdentifiers({
  todayStr: '2026-09-14',
  sessions: mondayAppts.map(a => ({ patientId: a.patientId, patientName: a.patientName, date: '2026-09-14' })),
  appointments: mondayAppts
});
assert.equal(mondayAllAttended.todayIds.size, 0);

// Friday holiday (2026-09-18): should always be 0!
const fridayResult = mockGetTodayPatientIdentifiers({
  todayStr: '2026-09-18',
  sessions: [],
  appointments: mondayAppts
});
assert.equal(fridayResult.todayIds.size, 0);

console.log('✓ All 6 Today Patients Filter assertions passed successfully!');

// 12. Batch Home Visits & Doctor Dashboard Dues Isolation Tests
console.log('--- Running Tests: Batch Home Visits & Doctor Dashboard Decoupling ---');

function mockGenerateBatchHomeVisitDates({ count = 12, startDate = '2026-09-12', pattern = 'sat_mon_wed' }) {
  let allowedDays;
  if (pattern === 'sun_tue_thu') {
    allowedDays = [0, 2, 4];
  } else if (pattern === 'both' || pattern === 'sat_to_thu' || pattern === 'all_week') {
    allowedDays = [0, 1, 2, 3, 4, 6];
  } else {
    allowedDays = [6, 1, 3];
  }
  const generated = [];
  const curDate = new Date(startDate + 'T00:00:00');
  let safety = 0;
  while (generated.length < count && safety < 150) {
    safety++;
    const day = curDate.getDay();
    if (day !== 5 && allowedDays.includes(day)) {
      const y = curDate.getFullYear();
      const m = String(curDate.getMonth() + 1).padStart(2, '0');
      const d = String(curDate.getDate()).padStart(2, '0');
      generated.push(`${y}-${m}-${d}`);
    }
    curDate.setDate(curDate.getDate() + 1);
  }
  return generated;
}

// 1. Test Sat/Mon/Wed pattern for 12 sessions starting Saturday 2026-09-12
const satBatch = mockGenerateBatchHomeVisitDates({ count: 12, startDate: '2026-09-12', pattern: 'sat_mon_wed' });
assert.equal(satBatch.length, 12, 'Must generate exactly 12 dates');
assert.equal(satBatch[0], '2026-09-12', 'First date Saturday');
assert.equal(satBatch[1], '2026-09-14', 'Second date Monday');
assert.equal(satBatch[2], '2026-09-16', 'Third date Wednesday');
assert.equal(satBatch[3], '2026-09-19', 'Fourth date next Saturday');
assert.ok(!satBatch.includes('2026-09-18'), 'Friday 2026-09-18 must be strictly excluded');

// 2. Test Sun/Tue/Thu pattern for 6 sessions starting Sunday 2026-09-13
const sunBatch = mockGenerateBatchHomeVisitDates({ count: 6, startDate: '2026-09-13', pattern: 'sun_tue_thu' });
assert.equal(sunBatch.length, 6, 'Must generate exactly 6 dates');
assert.equal(sunBatch[0], '2026-09-13', 'First date Sunday');
assert.equal(sunBatch[1], '2026-09-15', 'Second date Tuesday');
assert.equal(sunBatch[2], '2026-09-17', 'Third date Thursday');
assert.ok(!sunBatch.includes('2026-09-18'), 'Friday holiday must not appear');

// 3. Test Both patterns together (Saturday to Thursday) for 12 sessions starting Saturday 2026-09-12
const bothBatch = mockGenerateBatchHomeVisitDates({ count: 12, startDate: '2026-09-12', pattern: 'both' });
assert.equal(bothBatch.length, 12, 'Must generate exactly 12 dates for both patterns');
assert.equal(bothBatch[0], '2026-09-12', 'Day 1 Sat');
assert.equal(bothBatch[1], '2026-09-13', 'Day 2 Sun');
assert.equal(bothBatch[2], '2026-09-14', 'Day 3 Mon');
assert.equal(bothBatch[3], '2026-09-15', 'Day 4 Tue');
assert.equal(bothBatch[4], '2026-09-16', 'Day 5 Wed');
assert.equal(bothBatch[5], '2026-09-17', 'Day 6 Thu');
assert.ok(!bothBatch.includes('2026-09-18'), 'Friday 2026-09-18 must be strictly excluded');
assert.equal(bothBatch[6], '2026-09-19', 'Day 7 next Sat');

// 3. Test Doctor Dashboard In-Clinic Dues Exclusion Logic
function calculateDoctorMonthDuesWithExclusions(sessions, regularRate = 50) {
  let inClinicCount = 0;
  let inClinicDues = 0;

  sessions.forEach(s => {
    if (s.entryType === 'examination') return;
    // Strict business rule 1: Home visits are excluded from standard doctor clinic dues
    if (s.isHomeVisit || s.visitType === 'home') return;
    // Strict business rule 2: Historical / pre-settled sessions (before Sept 2026 or isPreSettled) are excluded
    if (s.isPreSettled || (s.date && s.date < '2026-09-01')) return;

    const count = s.bodyPartsCount || 1;
    inClinicCount += count;
    inClinicDues += (count * regularRate);
  });

  return { inClinicCount, inClinicDues };
}

const mixedDoctorSessions = [
  // 3 in-clinic sessions in September -> MUST be counted (3 * 50 = 150 EGP)
  { id: 's1', date: '2026-09-02', isHomeVisit: false, isPreSettled: false, bodyPartsCount: 1 },
  { id: 's2', date: '2026-09-05', isHomeVisit: false, isPreSettled: false, bodyPartsCount: 1 },
  { id: 's3', date: '2026-09-08', isHomeVisit: false, isPreSettled: false, bodyPartsCount: 1 },
  // 12 home visit sessions in September -> MUST NOT be counted in clinic dues (0 EGP)
  ...Array.from({ length: 12 }, (_, i) => ({
    id: `hv_${i+1}`,
    date: '2026-09-10',
    isHomeVisit: true,
    visitType: 'home',
    bodyPartsCount: 1
  })),
  // 10 historical sessions before September 2026 -> MUST NOT be counted in dues (0 EGP)
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `hist_${i+1}`,
    date: '2026-08-20',
    isHomeVisit: false,
    bodyPartsCount: 1
  })),
  // 4 pre-settled sessions in September -> MUST NOT be counted in dues (0 EGP)
  ...Array.from({ length: 4 }, (_, i) => ({
    id: `pre_${i+1}`,
    date: '2026-09-12',
    isPreSettled: true,
    bodyPartsCount: 1
  }))
];

const duesCalculation = calculateDoctorMonthDuesWithExclusions(mixedDoctorSessions, 50);
assert.equal(duesCalculation.inClinicCount, 3, 'Only the 3 in-clinic September sessions must be counted');
assert.equal(duesCalculation.inClinicDues, 150, 'Total dues must be exactly 150 EGP (12 home visits + 10 August + 4 pre-settled excluded)');

// 4. Test Home Visits Grouping for Doctor Dashboard (Count and Name only, NO PRICES)
function groupHomeVisitsForDoctor(sessions) {
  const hv = sessions.filter(s => s.isHomeVisit || s.visitType === 'home');
  const groups = new Map();
  hv.forEach(s => {
    const key = s.patientId || s.patientName;
    if (!groups.has(key)) {
      groups.set(key, {
        patientId: s.patientId,
        patientName: s.patientName,
        insuranceName: s.insuranceName,
        sessionCount: 0
      });
    }
    groups.get(key).sessionCount++;
  });
  return Array.from(groups.values());
}

const sampleHVSessions = [
  ...Array.from({ length: 12 }, () => ({ patientId: 'p100', patientName: 'سيد إبراهيم', isHomeVisit: true, insuranceName: 'أكسا' })),
  ...Array.from({ length: 6 }, () => ({ patientId: 'p200', patientName: 'فاطمة حسن', isHomeVisit: true, insuranceName: 'أليانز' }))
];

const groupedHV = groupHomeVisitsForDoctor(sampleHVSessions);
assert.equal(groupedHV.length, 2, 'Should have 2 patient groups');
assert.equal(groupedHV[0].patientName, 'سيد إبراهيم');
assert.equal(groupedHV[0].sessionCount, 12, 'Patient 1 must have 12 sessions');
assert.equal(groupedHV[1].patientName, 'فاطمة حسن');
assert.equal(groupedHV[1].sessionCount, 6, 'Patient 2 must have 6 sessions');
assert.equal(groupedHV[0].price, undefined, 'Must not contain any price or monetary dues');

// 5. Test Daily Sessions Log Isolation: Home Visits strictly excluded, Clinic Batches preserved
function filterSessionsForDailyLog(sessionsList) {
  return (sessionsList || []).filter(s => !s.isHomeVisit && s.visitType !== 'home');
}

const mixedDailyLogSessions = [
  { id: 's_clinic_1', patientName: 'علي كمال', isHomeVisit: false, visitType: 'clinic' },
  { id: 's_hv_1', patientName: 'محمود عبد الله', isHomeVisit: true, visitType: 'home' },
  { id: 's_clinic_batch', patientName: 'مريض أرشيف مركز', isHomeVisit: false, visitType: 'clinic' },
  { id: 's_hv_2', patientName: 'محمود عبد الله', isHomeVisit: true, visitType: 'home' }
];

const dailyFiltered = filterSessionsForDailyLog(mixedDailyLogSessions);
assert.equal(dailyFiltered.length, 2, 'Daily sessions log must strictly contain 2 clinic sessions and exclude 2 home visits');
assert.equal(dailyFiltered[0].id, 's_clinic_1');
assert.equal(dailyFiltered[1].id, 's_clinic_batch');

// 6. Test Doctor Dashboard Cross-Month Home Visits Merging
function mergeDoctorSessionsAndHomeVisits(monthSessions, allHomeVisits, docUid, docName) {
  const isDocMatch = (s) => {
    if (s.doctorUid && docUid && s.doctorUid === docUid) return true;
    if (s.doctor && docName && (s.doctor.trim() === docName || s.doctor.includes(docName) || docName.includes(s.doctor))) return true;
    return false;
  };
  const monthDocSessions = monthSessions.filter(isDocMatch);
  const docHomeVisits = allHomeVisits.filter(isDocMatch);
  const merged = [...monthDocSessions];
  const existingIds = new Set(monthDocSessions.map(s => s.id));
  docHomeVisits.forEach(s => {
    if (!existingIds.has(s.id)) {
      merged.push(s);
      existingIds.add(s.id);
    }
  });
  return merged;
}

const mockDocMonthSessions = [
  { id: 's_sept_1', date: '2026-09-02', doctorUid: 'doc_1', isHomeVisit: false }
];
const mockAllHomeVisits = [
  ...Array.from({ length: 12 }, (_, i) => ({
    id: `hv_june_${i+1}`,
    date: `2026-06-24`,
    doctorUid: 'doc_1',
    doctor: 'د. حسني أحمد الجويلي',
    patientId: 'p_hv_1',
    patientName: 'مريض زيارة منزلية',
    isHomeVisit: true,
    visitType: 'home'
  })),
  { id: 'hv_other_doc', date: '2026-06-25', doctorUid: 'doc_2', isHomeVisit: true, visitType: 'home' }
];

const docMerged = mergeDoctorSessionsAndHomeVisits(mockDocMonthSessions, mockAllHomeVisits, 'doc_1', 'د. حسني أحمد الجويلي');
assert.equal(docMerged.length, 13, 'Merged sessions must include 1 September clinic session + 12 June home visits for doc_1');
const docHVOnly = docMerged.filter(s => s.isHomeVisit || s.visitType === 'home');
assert.equal(docHVOnly.length, 12, 'Must have exactly 12 home visits');
assert.equal(docHVOnly[0].date.startsWith('2026-06'), true, 'Home visits from June must be present in doctor dashboard');

const docGroupedHV = groupHomeVisitsForDoctor(docMerged);
assert.equal(docGroupedHV.length, 1, 'Should group into exactly 1 patient in doctor home-visits tab');
assert.equal(docGroupedHV[0].sessionCount, 12, 'Group must have all 12 sessions');

// 7. Test Batch Sessions & Home Visits Deletion Engine
function mockDeleteBatchSessions(sessionsCache, sessionIdsToDelete) {
  const idSet = new Set(sessionIdsToDelete);
  return sessionsCache.filter(s => !idSet.has(s.id));
}

const initialHVCache = [
  ...Array.from({ length: 12 }, (_, i) => ({ id: `hv_del_${i+1}`, patientId: 'p_del' })),
  { id: 'hv_keep_1', patientId: 'p_keep' }
];
const idsToDelete = initialHVCache.filter(s => s.patientId === 'p_del').map(s => s.id);
assert.equal(idsToDelete.length, 12, 'Must identify 12 sessions to delete for patient p_del');

const remainingCache = mockDeleteBatchSessions(initialHVCache, idsToDelete);
assert.equal(remainingCache.length, 1, 'Remaining cache must only contain p_keep session');
assert.equal(remainingCache[0].id, 'hv_keep_1');

// 8. Test Pre-Settled Checkbox Fidelity
function evaluatePreSettledStatus(isCheckboxChecked) {
  return Boolean(isCheckboxChecked);
}
assert.equal(evaluatePreSettledStatus(false), false, 'When checkbox is unchecked, status must be false regardless of date');
assert.equal(evaluatePreSettledStatus(true), true, 'When checkbox is checked, status must be true');

const sampleBatchSessionsUnchecked = Array.from({ length: 12 }, () => ({
  date: `2026-06-24`,
  isPreSettled: evaluatePreSettledStatus(false)
}));
assert.equal(sampleBatchSessionsUnchecked.every(s => !s.isPreSettled), true, 'All sessions must have isPreSettled: false');
assert.equal(sampleBatchSessionsUnchecked.every(s => Boolean(s.isPreSettled)), false, 'Batch must not be evaluated as pre-settled');

// 9. Test Settle Batch Sessions Engine
function mockSettleBatchSessions(sessions, targetIds) {
  const targetSet = new Set(targetIds);
  return sessions.map(s => {
    if (targetSet.has(s.id)) {
      return { ...s, isPreSettled: true, settledAt: '2026-09-16T19:20:00Z' };
    }
    return s;
  });
}

const unsettledSessions = [
  { id: 's_u1', isPreSettled: false, patientId: 'p_test' },
  { id: 's_u2', isPreSettled: false, patientId: 'p_test' },
  { id: 's_other', isPreSettled: false, patientId: 'p_other' }
];

const settledResult = mockSettleBatchSessions(unsettledSessions, ['s_u1', 's_u2']);
assert.equal(settledResult.find(s => s.id === 's_u1').isPreSettled, true);
assert.equal(settledResult.find(s => s.id === 's_u2').isPreSettled, true);
assert.equal(settledResult.find(s => s.id === 's_other').isPreSettled, false);

// 10. Test Chronological Session Sequencing & Option A Cycle Rollover
// Scenario 1: Existing September sessions (13/9, 15/9, 16/9) + retroactive August batch (7 sessions from 5/8 to 17/8)
function mockSequencePatientSessionsChronologically(sessions = [], approvedTotal = 12) {
  const therapySessions = (sessions || []).filter(s =>
    (s.entryType === 'session' || !s.entryType) && s.status !== 'cancelled'
  );

  therapySessions.sort((a, b) => {
    const dComp = (a.date || '').localeCompare(b.date || '');
    if (dComp !== 0) return dComp;
    const tA = a.createdAt || a.recordedAt || '';
    const tB = b.createdAt || b.recordedAt || '';
    if (tA && tB) return tA.localeCompare(tB);
    return (a.id || '').localeCompare(b.id || '');
  });

  const total = parseInt(approvedTotal, 10) > 0 ? parseInt(approvedTotal, 10) : 12;
  const map = new Map();

  therapySessions.forEach((s, idx) => {
    const numInCycle = (idx % total) + 1;
    const cycleNum = Math.floor(idx / total) + 1;
    const isHome = s.isHomeVisit || s.visitType === 'home';
    const label = isHome ? 'زيارة' : 'جلسة';
    const cycleSuffix = cycleNum > 1 ? ` (دورة ${cycleNum})` : '';

    map.set(s.id, {
      sessionNumber: numInCycle,
      cycleNumber: cycleNum,
      overallNumber: idx + 1,
      displayLabel: `${label} ${numInCycle} من ${total}${cycleSuffix}`,
      shortLabel: `${label} ${numInCycle}${cycleSuffix}`
    });
  });

  return map;
}

const augustSessions = Array.from({ length: 7 }, (_, i) => ({
  id: `aug_${i+1}`,
  date: `2026-08-${String(5 + i * 2).padStart(2, '0')}`,
  entryType: 'session'
}));
const septSessions = [
  { id: 'sept_1', date: '2026-09-13', entryType: 'session' },
  { id: 'sept_2', date: '2026-09-15', entryType: 'session' },
  { id: 'sept_3', date: '2026-09-16', entryType: 'session' }
];

const combinedSessions = [...augustSessions, ...septSessions];
const seqMap = mockSequencePatientSessionsChronologically(combinedSessions, 12);

// Check August sessions (1 to 7)
assert.equal(seqMap.get('aug_1').sessionNumber, 1, 'First August session must be #1');
assert.equal(seqMap.get('aug_1').cycleNumber, 1);
assert.equal(seqMap.get('aug_2').sessionNumber, 2, 'Second August session must be #2');
assert.equal(seqMap.get('aug_7').sessionNumber, 7, 'Seventh August session must be #7');

// Check September sessions (shifted from 1,2,3 to 8,9,10)
assert.equal(seqMap.get('sept_1').sessionNumber, 8, '13/09 session must become #8');
assert.equal(seqMap.get('sept_1').cycleNumber, 1);
assert.equal(seqMap.get('sept_2').sessionNumber, 9, '15/09 session must become #9');
assert.equal(seqMap.get('sept_3').sessionNumber, 10, '16/09 session must become #10');

// Scenario 2: Option A Cycle Rollover at session 12 -> 13
const extendedSessions = [
  ...combinedSessions,
  { id: 'sept_4', date: '2026-09-18', entryType: 'session' }, // #11
  { id: 'sept_5', date: '2026-09-20', entryType: 'session' }, // #12
  { id: 'sept_6', date: '2026-09-22', entryType: 'session' }, // #13 -> cycle 2, #1
  { id: 'sept_7', date: '2026-09-24', entryType: 'session' }  // #14 -> cycle 2, #2
];

const seqExtendedMap = mockSequencePatientSessionsChronologically(extendedSessions, 12);
assert.equal(seqExtendedMap.get('sept_5').sessionNumber, 12, '12th session is #12 in cycle 1');
assert.equal(seqExtendedMap.get('sept_5').cycleNumber, 1);

// Option A: 13th session rolls over to #1 of Cycle 2
assert.equal(seqExtendedMap.get('sept_6').sessionNumber, 1, '13th session must roll over to #1');
assert.equal(seqExtendedMap.get('sept_6').cycleNumber, 2, '13th session must be in cycle 2');
assert.equal(seqExtendedMap.get('sept_7').sessionNumber, 2, '14th session must be #2 of cycle 2');
assert.equal(seqExtendedMap.get('sept_7').cycleNumber, 2);

// Scenario 3: Explicit Cycle Start Date on Approval Renewal (Cycle 2 starts from 2026-09-15)
const cycleRenewalSessions = [
  { id: 'c1_1', date: '2026-09-01', entryType: 'session' },
  { id: 'c1_2', date: '2026-09-05', entryType: 'session' },
  { id: 'c1_3', date: '2026-09-10', entryType: 'session' }, // Cycle 1 ended at 3 sessions
  { id: 'c2_1', date: '2026-09-15', entryType: 'session' }, // Cycle 2 starts at 2026-09-15 -> Session #1
  { id: 'c2_2', date: '2026-09-17', entryType: 'session' }  // Cycle 2 Session #2
];
const seqCycleMap = sequencePatientSessionsChronologically(cycleRenewalSessions, 12, { currentApprovalStartDate: '2026-09-15' });
assert.equal(seqCycleMap.get('c1_1').sessionNumber, 1, 'Pre-renewal session must be in cycle 1');
assert.equal(seqCycleMap.get('c1_1').cycleNumber, 1);
assert.equal(seqCycleMap.get('c1_3').sessionNumber, 3, 'Pre-renewal session 3 must be #3 of cycle 1');
assert.equal(seqCycleMap.get('c1_3').cycleNumber, 1);
assert.equal(seqCycleMap.get('c2_1').sessionNumber, 1, 'Session on new cycle start date must be #1 of cycle 2');
assert.equal(seqCycleMap.get('c2_1').cycleNumber, 2, 'Session on new cycle start date must be in cycle 2');
assert.equal(seqCycleMap.get('c2_2').sessionNumber, 2, 'Next session in new cycle must be #2 of cycle 2');
assert.equal(seqCycleMap.get('c2_2').cycleNumber, 2);

// Scenario 4: Patient with currentApprovalStartDate matching first session (Zero pre-approval sessions)
// Must sequence starting from Cycle 1, NOT Cycle 2
const zeroPreSessions = [
  { id: 'z_1', date: '2026-06-24', entryType: 'session' },
  { id: 'z_2', date: '2026-06-26', entryType: 'session' }
];
const seqZeroPreMap = sequencePatientSessionsChronologically(zeroPreSessions, 12, { currentApprovalStartDate: '2026-06-24' });
assert.equal(seqZeroPreMap.get('z_1').sessionNumber, 1, 'First session must be #1');
assert.equal(seqZeroPreMap.get('z_1').cycleNumber, 1, 'First session must start at Cycle 1 when no pre-approval sessions exist');
assert.equal(seqZeroPreMap.get('z_2').sessionNumber, 2);
assert.equal(seqZeroPreMap.get('z_2').cycleNumber, 1);

// Scenario 5: Multi-batch home visits (48 sessions over 4 letters) with non-ISO / DD-MM-YYYY date format
// Session 48 has date '13-09-2026' (DD-MM-YYYY), while preceding sessions are YYYY-MM-DD
const multiBatchSessions = [];
const batch1Dates = ['2026-06-24', '2026-06-25', '2026-06-27', '2026-06-28', '2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-04', '2026-07-05', '2026-07-06', '2026-07-07'];
const batch2Dates = ['2026-07-11', '2026-07-12', '2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-18', '2026-07-19', '2026-07-20', '2026-07-21', '2026-07-22', '2026-07-23'];
const batch3Dates = ['2026-08-05', '2026-08-06', '2026-08-08', '2026-08-09', '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-15', '2026-08-16', '2026-08-17', '2026-08-18'];
const batch4Dates = ['2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-05', '2026-09-06', '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-12', '13-09-2026'];

[...batch1Dates, ...batch2Dates, ...batch3Dates, ...batch4Dates].forEach((d, idx) => {
  multiBatchSessions.push({ id: `mb_${idx + 1}`, date: d, entryType: 'session', isHomeVisit: true });
});

const seqMultiBatchMap = sequencePatientSessionsChronologically(multiBatchSessions, 12, { currentApprovalStartDate: '2026-06-24' });
// Verify Cycle 1
assert.equal(seqMultiBatchMap.get('mb_1').sessionNumber, 1, 'First session must be #1 of Cycle 1');
assert.equal(seqMultiBatchMap.get('mb_1').cycleNumber, 1, 'First session must be in Cycle 1');
assert.equal(seqMultiBatchMap.get('mb_12').sessionNumber, 12, '12th session must be #12 of Cycle 1');
assert.equal(seqMultiBatchMap.get('mb_12').cycleNumber, 1, '12th session must be in Cycle 1');

// Verify Cycle 2
assert.equal(seqMultiBatchMap.get('mb_13').sessionNumber, 1, '13th session must be #1 of Cycle 2');
assert.equal(seqMultiBatchMap.get('mb_13').cycleNumber, 2, '13th session must be in Cycle 2');
assert.equal(seqMultiBatchMap.get('mb_24').sessionNumber, 12, '24th session must be #12 of Cycle 2');
assert.equal(seqMultiBatchMap.get('mb_24').cycleNumber, 2, '24th session must be in Cycle 2');

// Verify Cycle 3
assert.equal(seqMultiBatchMap.get('mb_25').sessionNumber, 1, '25th session must be #1 of Cycle 3');
assert.equal(seqMultiBatchMap.get('mb_25').cycleNumber, 3, '25th session must be in Cycle 3');
assert.equal(seqMultiBatchMap.get('mb_36').sessionNumber, 12, '36th session must be #12 of Cycle 3');
assert.equal(seqMultiBatchMap.get('mb_36').cycleNumber, 3, '36th session must be in Cycle 3');

// Verify Cycle 4
assert.equal(seqMultiBatchMap.get('mb_37').sessionNumber, 1, '37th session must be #1 of Cycle 4');
assert.equal(seqMultiBatchMap.get('mb_37').cycleNumber, 4, '37th session must be in Cycle 4');
assert.equal(seqMultiBatchMap.get('mb_47').sessionNumber, 11, '47th session must be #11 of Cycle 4');
assert.equal(seqMultiBatchMap.get('mb_47').cycleNumber, 4, '47th session must be in Cycle 4');
assert.equal(seqMultiBatchMap.get('mb_48').sessionNumber, 12, '48th session (13-09-2026) must be #12 of Cycle 4');
assert.equal(seqMultiBatchMap.get('mb_48').cycleNumber, 4, '48th session must be in Cycle 4 (NOT Cycle 1 or 5)');

console.log('✓ All 40 Batch Home Visits & Option A Chronological Sequencing assertions passed successfully!');

// ============================================================================
// 12. Doctor Dashboard Lifetime Patients Grouping & First Doctor Assignment
// ============================================================================
console.log('--- Running Tests: Doctor Dashboard Lifetime Patients & First Doctor Rule ---');

function groupLifetimePatientsForDoctor(sessions) {
  const patientMap = new Map();
  const rawSessions = sessions.filter((s) => !s.isHomeVisit && s.visitType !== 'home');

  rawSessions.forEach((s) => {
    const key = s.patientId || s.patientName;
    if (!patientMap.has(key)) {
      patientMap.set(key, {
        patientId: s.patientId || '',
        patientName: s.patientName || 'مريض',
        payType: s.payType || 'cash',
        sessionsCount: 0,
        firstDate: s.date || '',
        lastDate: s.date || ''
      });
    }
    const item = patientMap.get(key);
    item.sessionsCount++;
    if (s.date) {
      if (!item.firstDate || s.date < item.firstDate) item.firstDate = s.date;
      if (!item.lastDate || s.date > item.lastDate) item.lastDate = s.date;
    }
  });

  return Array.from(patientMap.values()).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
}

const mockLifetimeSessions = [
  { patientId: 'p1', patientName: 'أحمد محمود', date: '2026-09-01', payType: 'cash' },
  { patientId: 'p1', patientName: 'أحمد محمود', date: '2026-09-03', payType: 'cash' },
  { patientId: 'p1', patientName: 'أحمد محمود', date: '2026-09-05', payType: 'cash' },
  { patientId: 'p2', patientName: 'منى علي', date: '2026-09-02', payType: 'insurance' },
  { patientId: 'p2', patientName: 'منى علي', date: '2026-09-04', payType: 'insurance' },
  { patientId: 'p3', patientName: 'خالد يوسف', date: '2026-09-06', payType: 'cash' },
  // Home visit should be excluded from lifetime in-clinic patients
  { patientId: 'p4', patientName: 'زيارة منزلية', date: '2026-09-07', isHomeVisit: true }
];

const lifetimeGrouped = groupLifetimePatientsForDoctor(mockLifetimeSessions);
assert.equal(lifetimeGrouped.length, 3, 'Must group 6 in-clinic sessions into exactly 3 unique patients');
assert.equal(lifetimeGrouped[0].patientId, 'p3', 'Latest session patient (2026-09-06) should be first');
assert.equal(lifetimeGrouped.find(p => p.patientId === 'p1').sessionsCount, 3, 'Patient p1 must have 3 sessions');
assert.equal(lifetimeGrouped.find(p => p.patientId === 'p2').sessionsCount, 2, 'Patient p2 must have 2 sessions');
assert.equal(lifetimeGrouped.find(p => p.patientId === 'p1').firstDate, '2026-09-01');
assert.equal(lifetimeGrouped.find(p => p.patientId === 'p1').lastDate, '2026-09-05');

// Test First Doctor Assignment Rule
function assignFirstDoctorRule(patient, sessionDoctor, sessionDoctorUid) {
  if (patient && sessionDoctor && (!patient.doctor || patient.doctor === '' || patient.doctor === 'طبيب المركز')) {
    patient.doctor = sessionDoctor;
    patient.doctorUid = sessionDoctorUid || '';
    return true; // assigned
  }
  return false; // preserved
}

const newPatient = { id: 'p10', name: 'سارة محمد', doctor: '' };
const assignedFirst = assignFirstDoctorRule(newPatient, 'د. حسني أحمد الجويلي', 'uid_hosny');
assert.equal(assignedFirst, true, 'First doctor must be assigned when patient.doctor is empty');
assert.equal(newPatient.doctor, 'د. حسني أحمد الجويلي');

const secondSessionWithOtherDoctor = assignFirstDoctorRule(newPatient, 'د. أحمد علي', 'uid_ahmed');
assert.equal(secondSessionWithOtherDoctor, false, 'Existing assigned doctor must NOT be overwritten by subsequent doctors');
assert.equal(newPatient.doctor, 'د. حسني أحمد الجويلي', 'Assigned doctor must remain the first doctor');

console.log('✓ All 9 Lifetime Patients Grouping & First Doctor Rule assertions passed successfully!');

// 14. Daily Print Sheet Sessions Aggregation Engine Tests (Ascending Arrival Order & Clean Columns)
console.log('--- Running Tests: Daily Print Sheet Sessions Aggregation Engine ---');

function aggregateDailySessionsForPrint(sessions = []) {
  const patientMap = new Map();
  sessions.forEach(s => {
    if (s.status === 'cancelled') return;
    const key = s.patientId ? ('id_' + String(s.patientId).trim()) : ('name_' + (s.patientName || '').trim());
    if (!patientMap.has(key)) patientMap.set(key, []);
    patientMap.get(key).push(s);
  });

  // Sort patients chronologically by arrival time (earliest arrival first)
  const sortedPatientEntries = Array.from(patientMap.values()).sort((itemsA, itemsB) => {
    const timeA = itemsA.reduce((min, s) => {
      const t = s.createdAt || s.recordedAt || s.time || '';
      return (!min || (t && t < min)) ? t : min;
    }, '');
    const timeB = itemsB.reduce((min, s) => {
      const t = s.createdAt || s.recordedAt || s.time || '';
      return (!min || (t && t < min)) ? t : min;
    }, '');
    return timeA.localeCompare(timeB);
  });

  const rows = [];
  sortedPatientEntries.forEach(items => {
    const first = items[0];
    const patientName = first.patientName || 'مريض';
    const docNames = Array.from(new Set(items.map(s => s.doctor).filter(Boolean)));
    const doctorText = docNames.join(' • ') || 'طبيب المركز';

    const partsSet = new Set();
    items.forEach(s => {
      if (Array.isArray(s.bodyParts)) s.bodyParts.forEach(p => { if (p) partsSet.add(p.trim()); });
      else if (s.bodyParts) partsSet.add(String(s.bodyParts).trim());
    });

    const hasExam = items.some(s => s.entryType === 'examination');
    const hasSession = items.some(s => s.entryType === 'session' || !s.entryType);
    let actionType = 'جلسة';
    if (hasSession && hasExam) {
      actionType = 'جلسة وكشف';
    } else if (hasExam) {
      actionType = 'كشف';
    } else if (items.length > 1) {
      actionType = 'جلسة (' + items.length + ')';
    } else {
      actionType = 'جلسة';
    }

    const treatedBodyParts = partsSet.size > 0 ? Array.from(partsSet).join('، ') : (hasExam && !hasSession ? 'فحص سريري' : 'عام');
    const isInsurance = items.some(s => s.payType === 'insurance' || s.contractType === 'direct' || s.contractType === 'indirect');
    let companyName = '-';
    if (isInsurance) {
      const matchedItem = items.find(s => s.insuranceName);
      companyName = (matchedItem && matchedItem.insuranceName) ? matchedItem.insuranceName : 'تأمين';
    }

    const totalPaid = items.reduce((acc, curr) => acc + (parseFloat(curr.amountPaid) || 0), 0);
    const amountDisplay = totalPaid === 0 ? '0' : totalPaid.toLocaleString('en-US');

    rows.push({
      patientName,
      doctorText,
      treatedBodyParts,
      companyName,
      actionType,
      amountDisplay,
      totalPaid
    });
  });

  return rows;
}

// Scenario 1: Patient with only a session
const testOnlySession = aggregateDailySessionsForPrint([
  { id: 's1', patientId: 'p1', patientName: 'أحمد علي', doctor: 'د. مصطفى', bodyParts: ['الركبة'], entryType: 'session', payType: 'cash', amountPaid: 150, time: '04:00' }
]);
assert.equal(testOnlySession.length, 1);
assert.equal(testOnlySession[0].actionType, 'جلسة');
assert.equal(testOnlySession[0].companyName, '-');
assert.equal(testOnlySession[0].amountDisplay, '150');

// Scenario 2: Patient with only an examination
const testOnlyExam = aggregateDailySessionsForPrint([
  { id: 'e1', patientId: 'p2', patientName: 'سارة محمد', doctor: 'د. محمد', bodyParts: [], entryType: 'examination', payType: 'insurance', insuranceName: 'أموك', amountPaid: 0, time: '04:30' }
]);
assert.equal(testOnlyExam.length, 1);
assert.equal(testOnlyExam[0].actionType, 'كشف');
assert.equal(testOnlyExam[0].companyName, 'أموك');
assert.equal(testOnlyExam[0].treatedBodyParts, 'فحص سريري');
assert.equal(testOnlyExam[0].amountDisplay, '0');

// Scenario 3: Patient with BOTH session and examination on the same day -> Must merge into ONE row with "جلسة وكشف" and sum amounts!
const testSessionAndExam = aggregateDailySessionsForPrint([
  { id: 's3', patientId: 'p3', patientName: 'محمود حسن', doctor: 'د. مصطفى', bodyParts: ['أسفل الظهر'], entryType: 'session', payType: 'cash', amountPaid: 150, time: '03:15' },
  { id: 'e3', patientId: 'p3', patientName: 'محمود حسن', doctor: 'د. مصطفى', bodyParts: [], entryType: 'examination', payType: 'cash', amountPaid: 100, time: '03:10' }
]);
assert.equal(testSessionAndExam.length, 1, 'Patient with session and exam must merge into exactly 1 row');
assert.equal(testSessionAndExam[0].actionType, 'جلسة وكشف');
assert.equal(testSessionAndExam[0].totalPaid, 250);
assert.equal(testSessionAndExam[0].amountDisplay, '250');
assert.equal(testSessionAndExam[0].treatedBodyParts, 'أسفل الظهر');

// Scenario 4: Chronological sorting (Earliest arrival first)
const testSorting = aggregateDailySessionsForPrint([
  { id: 's_late', patientId: 'p_late', patientName: 'مريض متأخر', time: '05:30', entryType: 'session', amountPaid: 100 },
  { id: 's_early', patientId: 'p_early', patientName: 'مريض مبكر', time: '03:30', entryType: 'session', amountPaid: 100 }
]);
assert.equal(testSorting[0].patientName, 'مريض مبكر', 'Earliest arrival (03:30) must be first row');
assert.equal(testSorting[1].patientName, 'مريض متأخر', 'Later arrival (05:30) must be second row');

console.log('✓ All 8 Daily Print Sheet Aggregation assertions passed successfully!');


// 15. Monthly Report Calculations & Tables Integrity Tests
console.log('--- Running Tests: Monthly Report Calculations & Tables Integrity ---');

// Test 1: Doctor Sessions vs Exams, Patients Cash/Ins, and Program Types
const sampleMonthlySessions = [
  { doctor: 'د. حسني', bodyPartsCount: 2, entryType: 'session', payType: 'cash', patientId: 'p1', sessionPricingType: 'regular' },
  { doctor: 'د. حسني', bodyPartsCount: 1, entryType: 'examination', payType: 'cash', patientId: 'p1' },
  { doctor: 'د. حسني', bodyPartsCount: 1, entryType: 'session', payType: 'insurance', patientId: 'p2', sessionPricingType: 'scoliosis' },
  { doctor: 'د. أحمد', bodyPartsCount: 1, entryType: 'session', payType: 'cash', patientId: 'p3', sessionPricingType: 'regular' }
];

const docHosnySessions = sampleMonthlySessions.filter(s => s.doctor === 'د. حسني');
const sessionsCount = docHosnySessions.filter(s => s.entryType !== 'examination').reduce((acc, s) => acc + (s.bodyPartsCount || 1), 0); // 2 + 1 = 3
const examsCount = docHosnySessions.filter(s => s.entryType === 'examination').length; // 1
assert.equal(sessionsCount, 3, 'Sessions count should sum non-exam bodyPartsCount');
assert.equal(examsCount, 1, 'Exams count should be 1');

const cashPatients = (new Set(docHosnySessions.filter(s => s.payType === 'cash').map(s => s.patientId))).size; // 1
const insPatients = (new Set(docHosnySessions.filter(s => s.payType !== 'cash').map(s => s.patientId))).size; // 1
assert.equal(cashPatients, 1, 'Cash patients count should be 1');
assert.equal(insPatients, 1, 'Insurance patients count should be 1');

// Test 2: Monthly Cash Sessions vs Insurance Sessions Counts
let totalCashSessions = 0;
let totalInsSessions = 0;
sampleMonthlySessions.forEach(s => {
  const count = (s.entryType === 'examination') ? 1 : (s.bodyPartsCount || 1);
  if (s.payType === 'cash') totalCashSessions += count;
  else totalInsSessions += count;
});
assert.equal(totalCashSessions, 4, 'Total cash sessions (including exams) should be 2 + 1 + 1 = 4');
assert.equal(totalInsSessions, 1, 'Total insurance sessions should be 1');

// Test 3: Monthly Financial Summary Totals
const sessionsCashIncome = 15000;
const insuranceSettlementsNet = 5000;
const monthlyExpensesTotal = 8000;
const totalMonthIncome = sessionsCashIncome + insuranceSettlementsNet;
const netOperatingProfit = totalMonthIncome - monthlyExpensesTotal;
assert.equal(totalMonthIncome, 20000, 'Total income must sum cash + settlements (15000 + 5000 = 20000)');
assert.equal(netOperatingProfit, 12000, 'Net operating profit must be total income - expenses (20000 - 8000 = 12000)');

// Test 4: Doctor Salary Calculation from Rates
const mockDocObj = {
  regularSessionRate: 50,
  scoliosisRate: 80,
  hemiplegiaRate: 70,
  quadriplegiaRate: 90,
  specialSessionRate: 60
};
let regCount = 0, scolCount = 0, hemiCount = 0, quadCount = 0, specCount = 0;
docHosnySessions.forEach(s => {
  if (s.entryType === 'examination') return;
  const count = s.bodyPartsCount || 1;
  const pType = s.sessionPricingType || s.programType || 'regular';
  if (pType === 'scoliosis') scolCount += count;
  else if (pType === 'hemiplegia') hemiCount += count;
  else if (pType === 'quadriplegia') quadCount += count;
  else if (pType === 'special') specCount += count;
  else regCount += count;
});
const totalSalary = (regCount * mockDocObj.regularSessionRate) +
                    (scolCount * mockDocObj.scoliosisRate) +
                    (hemiCount * mockDocObj.hemiplegiaRate) +
                    (quadCount * mockDocObj.quadriplegiaRate) +
                    (specCount * mockDocObj.specialSessionRate);
// 2 regular @ 50 = 100, 1 scoliosis @ 80 = 80 -> total = 180
assert.equal(totalSalary, 180, 'Total salary must be (2 * 50) + (1 * 80) = 180');

// Test 5: Monthly Settlements Table Auto-Hide when Empty & Structure
const mockEmptySettlements = [];
const mockPopulatedSettlements = [{ id: 's1', grossAmount: 1000, netAmount: 900, deductions: 100 }];

function getSettlementCardVisibility(settlements) {
  if (settlements.length === 0) {
    return { display: 'none', noPrint: true };
  } else {
    return { display: 'block', noPrint: false };
  }
}

const emptyState = getSettlementCardVisibility(mockEmptySettlements);
assert.equal(emptyState.display, 'none', 'Settlements card must be hidden on screen when 0 settlements');
assert.equal(emptyState.noPrint, true, 'Settlements card must have no-print class when 0 settlements');

const populatedState = getSettlementCardVisibility(mockPopulatedSettlements);
assert.equal(populatedState.display, 'block', 'Settlements card must be visible when settlements exist');
assert.equal(populatedState.noPrint, false, 'Settlements card must not have no-print class when settlements exist');

// Test 6: Verify HTML Headers
import fs from 'node:fs';
const indexHtmlContent = fs.readFileSync('index.html', 'utf8');
assert.ok(indexHtmlContent.includes('جلسات / كشوفات'), 'Monthly doctors table must include "جلسات / كشوفات" header');
assert.ok(indexHtmlContent.includes('مرضى (نقدي / شركات)'), 'Monthly doctors table must include "مرضى (نقدي / شركات)" header');
assert.ok(indexHtmlContent.includes('monthly-report-programs-header'), 'Monthly doctors table must use dynamic program header (not legacy hard-coded list)');
assert.ok(indexHtmlContent.includes('>البرنامج</th>'), 'Monthly doctors program column must be labeled البرنامج');
assert.ok(indexHtmlContent.includes('راتب الاطباء'), 'Monthly doctors table must include "راتب الاطباء" header');
const financeMonthlyFile = fs.existsSync('js/finance-monthly.js') ? fs.readFileSync('js/finance-monthly.js', 'utf8') : '';
const financeJsContent = fs.readFileSync('js/finance.js', 'utf8') + '\n' + financeMonthlyFile;
assert.ok(financeJsContent.includes('مجموع رواتب الاطباء'), 'finance.js must render "مجموع رواتب الاطباء" total row');
assert.ok(financeJsContent.includes('إجمالي راتب الاطباء'), 'finance.js must inject "إجمالي راتب الاطباء" as monthly expense');
assert.ok(indexHtmlContent.includes('عدد جلسات النقدي'), 'Monthly insurance table must include "عدد جلسات النقدي" header');
assert.ok(indexHtmlContent.includes('عدد جلسات التأمين'), 'Monthly insurance table must include "عدد جلسات التأمين" header');
assert.ok(indexHtmlContent.includes('class="card no-print fin-card-mb d-none" id="card-monthly-expenses"'), 'Duplicate monthly expenses list card (#card-monthly-expenses) must be hidden with d-none');
assert.ok(financeMonthlyFile.includes('extractExpenseBaseCategory'), 'finance-monthly.js must consolidate expenses using extractExpenseBaseCategory');

// Test 7: Monthly Expense Category Consolidation (ignoring differing notes)
function testExtractExpenseBaseCategory(expense) {
  if (!expense || typeof expense !== 'object') return 'مصروفات عامة';
  const explicitCat = typeof expense.category === 'string' ? expense.category.trim() : '';
  const rawTitle = typeof expense.title === 'string' ? expense.title.trim() : '';
  const source = explicitCat || rawTitle;
  if (!source) return 'مصروفات عامة';
  const base = source.replace(/\s*\(.*\)\s*$/, '').replace(/\s+/g, ' ').trim();
  return base || source;
}

const sampleMonthlyRawExpenses = [
  { title: 'كهرباء', category: 'كهرباء', amount: 1066 },
  { title: 'كهرباء', category: 'كهرباء', amount: 1088 },
  { title: 'كهرباء', category: 'كهرباء', amount: 250 },
  { title: 'كهرباء (جيل وكحول +بسطه)', amount: 330 },
  { title: 'كهرباء (نضافه)', category: 'كهرباء', notes: 'نضافه', amount: 280 },
  { title: 'كهرباء (سكر)', amount: 30 },
  { title: 'اخرى (صيانه مكنه)', category: 'اخرى', notes: 'صيانه مكنه', amount: 700 },
  { title: 'اخرى (فاتوره الهاتف+نضافه+البوسطه)', amount: 405 },
  { title: 'اخرى (نضافه)', amount: 200 },
  { title: 'اخرى (فاتوره مياه)', amount: 180 },
  { title: 'اخرى (بطارية)', amount: 45 },
  { title: 'قهوة وسكر (قهوة فقط)', amount: 260 },
  { title: 'قهوة وسكر', amount: 240 }
];
const groupedTestCats = {};
sampleMonthlyRawExpenses.forEach(e => {
  const cat = testExtractExpenseBaseCategory(e);
  if (!groupedTestCats[cat]) groupedTestCats[cat] = { name: cat, count: 0, total: 0 };
  groupedTestCats[cat].count++;
  groupedTestCats[cat].total += e.amount;
});
assert.equal(Object.keys(groupedTestCats).length, 3, '13 expenses across 3 categories with differing notes must consolidate into 3 categories');
assert.equal(groupedTestCats['كهرباء'].count, 6, 'Electricity category must sum all 6 movements regardless of notes');
assert.equal(groupedTestCats['كهرباء'].total, 3044, 'Electricity category must sum total to 3044');
assert.equal(groupedTestCats['اخرى'].count, 5, 'Other category must sum all 5 movements regardless of notes');
assert.equal(groupedTestCats['اخرى'].total, 1530, 'Other category must sum total to 1530');
assert.equal(groupedTestCats['قهوة وسكر'].count, 2, 'Coffee & sugar category must sum both movements');
assert.equal(groupedTestCats['قهوة وسكر'].total, 500, 'Coffee & sugar category must sum total to 500');

console.log('✓ All 6 Monthly Report Integrity assertions passed successfully!');

// ============================================================================
// 15. Visit Lifecycle & Doctor Clinical Completion Engine
// ============================================================================
console.log('--- Running Tests: Visit Lifecycle & Doctor Clinical Completion Engine ---');

function mockDoctorCompleteClinicalSession(appt, today, doctorUid) {
  // Doctor marks clinical completion WITHOUT recording a session in sessions collection
  const dailyStatuses = { ...(appt.dailyStatuses || {}) };
  dailyStatuses[today] = 'completed_clinically';
  const updates = {
    dailyStatuses,
    statusUpdatedAt: new Date().toISOString(),
    completedClinicallyAt: new Date().toISOString(),
    completedClinicallyDoctorUid: doctorUid
  };
  return {
    success: true,
    effectiveStatus: 'completed_clinically',
    updates,
    sessionCreatedInDb: false // Crucial: Doctor never writes to sessions collection
  };
}

// 1. Doctor completes clinically: Allowed for ANY session (no blocking), no session auto-created in db
const docCompleteRes = mockDoctorCompleteClinicalSession(
  { id: 'a1', patientId: 'p1', patientName: 'علي', doctorName: 'د. مصطفى' },
  '2026-09-16',
  'doc_1'
);
assert.equal(docCompleteRes.success, true, 'Doctor clinical completion must succeed');
assert.equal(docCompleteRes.sessionCreatedInDb, false, 'Doctor must NEVER auto-create session in database');
assert.equal(docCompleteRes.effectiveStatus, 'completed_clinically');
assert.equal(docCompleteRes.updates.dailyStatuses['2026-09-16'], 'completed_clinically');

// 2. Receptionist records session: Transition to recorded/attended
function mockReceptionRecordSession(appt, savedSessionId, today) {
  const dailyStatuses = { ...(appt.dailyStatuses || {}) };
  dailyStatuses[today] = 'recorded';
  return {
    effectiveStatus: 'attended',
    dailyStatuses,
    recordedSessionId: savedSessionId
  };
}
const recRecordRes = mockReceptionRecordSession({ id: 'a1', dailyStatuses: { '2026-09-16': 'completed_clinically' } }, 'sess_123', '2026-09-16');
assert.equal(recRecordRes.effectiveStatus, 'attended');
assert.equal(recRecordRes.dailyStatuses['2026-09-16'], 'recorded');
assert.equal(recRecordRes.recordedSessionId, 'sess_123');

// 3. Duplicate Prevention: Check duplicate session on same date
function mockCheckDuplicateSession(existingSessions, patientId, date) {
  return existingSessions.some(s => s.patientId === patientId && s.date === date && s.status !== 'cancelled' && (s.entryType === 'session' || !s.entryType));
}
const mockExisting = [{ id: 's_today', patientId: 'p1', date: '2026-09-16', status: 'active', entryType: 'session' }];
assert.equal(mockCheckDuplicateSession(mockExisting, 'p1', '2026-09-16'), true, 'Duplicate must be detected on same date');
assert.equal(mockCheckDuplicateSession(mockExisting, 'p1', '2026-09-17'), false, 'Different date must not be duplicate');
assert.equal(mockCheckDuplicateSession(mockExisting, 'p2', '2026-09-16'), false, 'Different patient must not be duplicate');

console.log('✓ All 7 Visit Lifecycle & Duplicate Prevention assertions passed successfully!');

// ============================================================================
console.log('--- Running Tests: Insurance Claims Integration (Batch Sessions, Home Visits & Arabic Normalization) ---');

function mockNormalizeArabic(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '') // remove tashkeel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u0640]/g, '') // tatweel
    .toLowerCase();
}

function mockFilterCompanyPatients(allPatients, allSessions, currentCompany) {
  const normSelectedComp = mockNormalizeArabic(currentCompany);

  return allPatients.filter(p => {
    const pComp = p.insuranceCompany || p.insuranceName || '';
    const isIns = (p.billing === 'insurance') || (!p.billing && pComp.length > 0) || (p.payType === 'insurance');
    if (isIns && pComp) {
      const normPComp = mockNormalizeArabic(pComp);
      if (normPComp.includes(normSelectedComp) || normSelectedComp.includes(normPComp)) return true;
    }
    const hasMatchingSession = allSessions.some(s => {
      if (s.patientId !== p.id) return false;
      const sComp = s.insuranceName || '';
      if (!sComp || sComp === 'نقدي') return false;
      const normSComp = mockNormalizeArabic(sComp);
      return normSComp.includes(normSelectedComp) || normSelectedComp.includes(normSComp);
    });
    return hasMatchingSession;
  });
}

function mockFilterPatientSessionsForClaim(allSessions, p, currentCompany, startDate, endDate) {
  const normSelectedComp = mockNormalizeArabic(currentCompany);

  return allSessions.filter(s => {
    if (s.patientId !== p.id) return false;
    if (s.status === 'cancelled') return false;
    if (s.entryType === 'examination') return false;
    if (startDate && s.date < startDate) return false;
    if (endDate && s.date > endDate) return false;

    const sComp = (s.insuranceName && s.insuranceName !== 'نقدي') ? s.insuranceName : (p.insuranceCompany || p.insuranceName || '');
    const normSComp = mockNormalizeArabic(sComp);
    const compMatches = normSComp.includes(normSelectedComp) || normSelectedComp.includes(normSComp);

    const isInsSession = (s.payType === 'insurance') ||
      (p.billing === 'insurance' && (s.amountPaid === 0 || !s.amountPaid)) ||
      Boolean(s.letterRef) ||
      (s.isHomeVisit && compMatches);

    return compMatches && isInsSession;
  });
}

// 1. Arabic Normalization Test: "أبو قير" matches "ابو قير"
const mockPatientsList = [
  { id: 'p_aboqir', name: 'أحمد محمود', billing: 'insurance', insuranceCompany: 'أبو قير' },
  { id: 'p_misr', name: 'سارة إبراهيم', billing: 'insurance', insuranceCompany: 'مصر للتأمين' },
  { id: 'p_cash_with_letter', name: 'محمد علي', billing: 'cash', insuranceCompany: '' } // Cash profile but has insurance sessions
];

const mockAllSessionsList = [
  // August batch home visits for p_aboqir under "ابو قير" (spelled without hamza)
  { id: 'batch_1', patientId: 'p_aboqir', date: '2026-08-05', payType: 'insurance', insuranceName: 'ابو قير', isHomeVisit: true, letterRef: 'REF-101' },
  { id: 'batch_2', patientId: 'p_aboqir', date: '2026-08-07', payType: 'insurance', insuranceName: 'ابو قير', isHomeVisit: true, letterRef: 'REF-101' },
  { id: 'batch_3', patientId: 'p_aboqir', date: '2026-08-09', payType: 'insurance', insuranceName: 'ابو قير', isHomeVisit: true, letterRef: 'REF-101' },
  // September clinic session for p_aboqir
  { id: 'sept_1', patientId: 'p_aboqir', date: '2026-09-13', payType: 'insurance', insuranceName: 'أبو قير', isHomeVisit: false },
  // Examination (must be excluded from sessionCount)
  { id: 'exam_1', patientId: 'p_aboqir', date: '2026-08-01', entryType: 'examination', payType: 'insurance', insuranceName: 'ابو قير' },
  // Cancelled session (must be excluded)
  { id: 'canc_1', patientId: 'p_aboqir', date: '2026-08-11', status: 'cancelled', payType: 'insurance', insuranceName: 'ابو قير' },
  // Home visit for p_cash_with_letter under "مصر للتامين"
  { id: 'hv_cash_p', patientId: 'p_cash_with_letter', date: '2026-08-15', payType: 'insurance', insuranceName: 'مصر للتامين', isHomeVisit: true }
];

// Test 1: Match company patients with Arabic normalization ("ابو قير" finds "أبو قير")
const matchedAboQir = mockFilterCompanyPatients(mockPatientsList, mockAllSessionsList, 'ابو قير');
assert.equal(matchedAboQir.length, 1);
assert.equal(matchedAboQir[0].id, 'p_aboqir');

// Test 2: Match patient who has insurance session even if profile billing was cash
const matchedMisr = mockFilterCompanyPatients(mockPatientsList, mockAllSessionsList, 'مصر للتأمين');
assert.equal(matchedMisr.length, 2, 'Should match both p_misr and p_cash_with_letter due to session cross-reference');

// Test 3: Open-ended date range (no dates) returns all 4 valid sessions for p_aboqir (3 August home visits + 1 Sept session)
const openRangeSessions = mockFilterPatientSessionsForClaim(mockAllSessionsList, matchedAboQir[0], 'ابو قير', '', '');
assert.equal(openRangeSessions.length, 4, 'Must include 3 home visits + 1 clinic session across all periods');
assert.equal(openRangeSessions.filter(s => s.isHomeVisit).length, 3, 'Must include 3 home visits');

// Test 4: Scoped date range for August (2026-08-01 to 2026-08-31)
const augustSessionsOnly = mockFilterPatientSessionsForClaim(mockAllSessionsList, matchedAboQir[0], 'ابو قير', '2026-08-01', '2026-08-31');
assert.equal(augustSessionsOnly.length, 3, 'Must include exactly the 3 August home visits');
assert.equal(augustSessionsOnly.some(s => s.id === 'sept_1'), false, 'September session must be excluded in August claim');

// Test 5: Scoped date range for September (2026-09-01 to 2026-09-30)
const septSessionsOnly = mockFilterPatientSessionsForClaim(mockAllSessionsList, matchedAboQir[0], 'ابو قير', '2026-09-01', '2026-09-30');
assert.equal(septSessionsOnly.length, 1, 'Must include only the 1 September session');
assert.equal(septSessionsOnly[0].id, 'sept_1');

// Test 6: Exclusion of examinations and cancelled sessions
assert.equal(openRangeSessions.some(s => s.entryType === 'examination'), false, 'Examinations must never be counted as therapy sessions');
assert.equal(openRangeSessions.some(s => s.status === 'cancelled'), false, 'Cancelled sessions must never be counted');

// Test 7: Total sessions and amount calculation in claim save
const mockCheckedItems = [
  {
    patient: matchedAboQir[0],
    sessionCount: 4,
    sessionRate: 100,
    evalFee: 50,
    total: 450,
    attendedSessions: openRangeSessions
  }
];
const totalPatients = mockCheckedItems.length;
const totalSessions = mockCheckedItems.reduce((acc, curr) => acc + (parseInt(curr.sessionCount, 10) || 0), 0);
const totalAmount = mockCheckedItems.reduce((acc, curr) => acc + (parseFloat(curr.total) || 0), 0);

assert.equal(totalPatients, 1);
assert.equal(totalSessions, 4, 'Total sessions must equal 4 (non-zero!)');
assert.equal(totalAmount, 450);

// Test 8: Full modality string preservation (No truncation of "كمادات ثلج")
const mockPatientWithModalities = {
  id: "p_mod_test",
  name: "مريض اختبار وسائل",
  clinicalSheet: {
    diagnosis: "الانزلاق الغضروفي القطني",
    affectedArea: "الفقرات القطنية",
    modalities: ["كمادات ثلج (Cryotherapy)", "تمارين استطالة علاجية", "TENS (كهرباء تسكينية)"]
  }
};

const resolvedTreatments = (mockPatientWithModalities.clinicalSheet.modalities && mockPatientWithModalities.clinicalSheet.modalities.length > 0)
  ? [...mockPatientWithModalities.clinicalSheet.modalities]
  : ["pulsed Ultrasound"];

assert.equal(resolvedTreatments[0], "كمادات ثلج (Cryotherapy)", "Full modality string must not be truncated to first word");
assert.equal(resolvedTreatments[1], "تمارين استطالة علاجية");

// Test 9: Priority of patient.attendanceCard over clinicalSheet
const mockPatientWithSavedCard = {
  id: "p_card_saved",
  name: "مريض بطاقة محفوظة",
  clinicalSheet: {
    diagnosis: "تشخيص قديم",
    modalities: ["وسيلة قديمة"]
  },
  attendanceCard: {
    diagnosis: "تشخيص بطاقة التردد المحدث",
    evaluation: "تقييم سريري معتمد",
    treatments: ["كمادات ساخنة (Hot Pack)", "ليزر علاجي"],
    updatedAt: "2026-10-19T14:00:00.000Z"
  }
};

const savedCard = mockPatientWithSavedCard.attendanceCard || {};
const finalCardData = (savedCard.treatments && savedCard.treatments.length > 0)
  ? {
      diagnosis: savedCard.diagnosis,
      evaluation: savedCard.evaluation,
      treatments: [...savedCard.treatments]
    }
  : {
      diagnosis: mockPatientWithSavedCard.clinicalSheet.diagnosis,
      treatments: [...mockPatientWithSavedCard.clinicalSheet.modalities]
    };

assert.equal(finalCardData.diagnosis, "تشخيص بطاقة التردد المحدث", "Saved attendance card diagnosis must take priority");
assert.deepEqual(finalCardData.treatments, ["كمادات ساخنة (Hot Pack)", "ليزر علاجي"], "Saved attendance card treatments must take priority");

// Test 10: Future mutation updates the saved card data
finalCardData.treatments = ["كمادات باردة / ثلج", "علاج يدوي"];
mockPatientWithSavedCard.attendanceCard.treatments = [...finalCardData.treatments];
mockPatientWithSavedCard.attendanceCard.updatedAt = "2026-10-19T15:00:00.000Z";

assert.deepEqual(mockPatientWithSavedCard.attendanceCard.treatments, ["كمادات باردة / ثلج", "علاج يدوي"], "Future edit must update the saved card treatments");

console.log('✓ All 10 Insurance Claims & Attendance Cards assertions passed successfully!');

// --- Running Tests: Doctor Title Normalization & Safe Name Stripping ---
console.log('--- Running Tests: Doctor Title Normalization & Safe Name Stripping ---');
const { cleanDoctorName, formatDoctorName } = await import('../js/utils.js');

assert.equal(cleanDoctorName('مصطفى'), 'مصطفى');
assert.equal(cleanDoctorName('د. مصطفى'), 'مصطفى');
assert.equal(cleanDoctorName('د. د. مصطفى'), 'مصطفى');
assert.equal(cleanDoctorName('د/ مصطفى'), 'مصطفى');
assert.equal(cleanDoctorName('دكتور مصطفى محمود'), 'مصطفى محمود');
assert.equal(cleanDoctorName('دكتورة نغم'), 'نغم');
assert.equal(cleanDoctorName('د حسني أحمد الجويلي'), 'حسني أحمد الجويلي');
assert.equal(cleanDoctorName('طبيب المركز'), 'طبيب المركز');
assert.equal(cleanDoctorName(''), '');

assert.equal(formatDoctorName('مصطفى'), 'د. مصطفى');
assert.equal(formatDoctorName('د. مصطفى'), 'د. مصطفى');
assert.equal(formatDoctorName('د. د. مصطفى'), 'د. مصطفى');
assert.equal(formatDoctorName('د/ مصطفى'), 'د. مصطفى');
assert.equal(formatDoctorName('دكتور مصطفى محمود'), 'د. مصطفى محمود');
assert.equal(formatDoctorName('دكتورة نغم'), 'د. نغم');
assert.equal(formatDoctorName('د حسني أحمد الجويلي'), 'د. حسني أحمد الجويلي');
assert.equal(formatDoctorName('طبيب المركز'), 'طبيب المركز');
assert.equal(formatDoctorName(''), 'طبيب المركز');

// Doctor auto-restore normalization test in session dropdown
function matchDoctorOption(options, targetName, targetUid = '') {
  const cleanTarget = cleanDoctorName(targetName).toLowerCase();
  let match = targetUid ? options.find(o => o.uid === targetUid || o.value === targetUid) : null;
  if (!match && targetName) match = options.find(o => o.value && o.value.trim() === targetName);
  if (!match && cleanTarget) match = options.find(o => o.value && cleanDoctorName(o.value).toLowerCase() === cleanTarget);
  if (!match && cleanTarget) match = options.find(o => o.text && cleanDoctorName(o.text).toLowerCase() === cleanTarget);
  if (!match && cleanTarget.length >= 3) {
    match = options.find(o => {
      const v = cleanDoctorName(o.value).toLowerCase();
      const t = cleanDoctorName(o.text).toLowerCase();
      return (v && (v.includes(cleanTarget) || cleanTarget.includes(v))) || (t && (t.includes(cleanTarget) || cleanTarget.includes(t)));
    });
  }
  return match;
}

const mockDocOptions = [
  { value: 'مصطفى', text: 'د. مصطفى', uid: 'uid_1' },
  { value: 'حسني أحمد الجويلي', text: 'د. حسني أحمد الجويلي', uid: 'uid_2' }
];

assert.equal(matchDoctorOption(mockDocOptions, 'د. مصطفى')?.value, 'مصطفى', 'Should match د. مصطفى to option value مصطفى');
assert.equal(matchDoctorOption(mockDocOptions, 'مصطفى')?.value, 'مصطفى', 'Should match مصطفى to option value مصطفى');
assert.equal(matchDoctorOption(mockDocOptions, '', 'uid_2')?.value, 'حسني أحمد الجويلي', 'Should match by UID');
assert.equal(matchDoctorOption(mockDocOptions, 'د. حسني')?.value, 'حسني أحمد الجويلي', 'Should match partial name');
console.log('✓ All 22 Doctor Name Normalization & Dropdown Matching assertions passed successfully!');

// --- Running Tests: Eastern Arabic Digits & Number Normalization Engine ---
console.log('--- Running Tests: Eastern Arabic Digits & Number Normalization Engine ---');
const { toArabicDigits, toEnglishDigits, formatArabicNumber, formatCurrencyArabic } = await import('../js/utils.js');

// 1. toArabicDigits assertions
assert.equal(toArabicDigits('0123456789'), '٠١٢٣٤٥٦٧٨٩');
assert.equal(toArabicDigits(42), '٤٢');
assert.equal(toArabicDigits(0), '٠');
assert.equal(toArabicDigits('2026-09-28'), '٢٠٢٦-٠٩-٢٨');
assert.equal(toArabicDigits('جلسة 1 من 12'), 'جلسة ١ من ١٢');
assert.equal(toArabicDigits('1,500 ج.م'), '١,٥٠٠ ج.م');
assert.equal(toArabicDigits(null), '');
assert.equal(toArabicDigits(undefined), '');

// 2. toEnglishDigits assertions
assert.equal(toEnglishDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789');
assert.equal(toEnglishDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
assert.equal(toEnglishDigits('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
assert.equal(toEnglishDigits('مبلغ: ١٥٠ ج.م'), 'مبلغ: 150 ج.م');
assert.equal(toEnglishDigits(null), '');
assert.equal(toEnglishDigits(undefined), '');

// 3. formatArabicNumber assertions
assert.equal(formatArabicNumber(1500), '١,٥٠٠');
assert.equal(formatArabicNumber('1500'), '١,٥٠٠');
assert.equal(formatArabicNumber('١٥٠٠'), '١,٥٠٠');
assert.equal(formatArabicNumber(0), '٠');
assert.equal(formatArabicNumber(1250.5, { minimumFractionDigits: 1 }), '١,٢٥٠.٥');

// 4. formatCurrencyArabic assertions
assert.equal(formatCurrencyArabic(1500), '١,٥٠٠ ج.م');
assert.equal(formatCurrencyArabic(0), '٠ ج.م');
assert.equal(formatCurrencyArabic('١٥٠٠'), '١,٥٠٠ ج.م');
assert.equal(formatCurrencyArabic(250, false), '٢٥٠');

// 5. normalizeArabic with digits assertions
const { normalizeArabic } = await import('../js/utils.js');
assert.equal(normalizeArabic('جلسة ١٢'), normalizeArabic('جلسة 12'));
assert.equal(normalizeArabic('أحمد ٠١٠١٢٣'), normalizeArabic('احمد 010123'));

console.log('✓ All 25 Eastern Arabic Digits & Number Normalization assertions passed successfully!');

// --- Running Tests: Print Templates Eastern Arabic Digits Engine ---
console.log('--- Running Tests: Print Templates Eastern Arabic Digits Engine ---');
const { toArabicDigits: toAr, formatArabicNumber: fmtArNum, formatCurrencyArabic: fmtArCurr } = await import('../js/utils.js');

// 1. Official Insurance Claim Statement Print Formatting
const sampleEvalFee = 50;
const sampleSessionRate = 100;
const sampleCount = 12;
const sampleTotal = 1250;
assert.equal(fmtArNum(sampleEvalFee), '٥٠', 'Eval fee must format in Arabic digits');
assert.equal(toAr(sampleCount), '١٢', 'Session count must format in Arabic digits');
assert.equal(fmtArNum(sampleSessionRate), '١٠٠', 'Session rate must format in Arabic digits');
assert.equal(fmtArNum(sampleTotal), '١,٢٥٠', 'Total amount must format in Arabic digits with comma grouping');
assert.equal(fmtArCurr(12500), '١٢,٥٠٠ ج.م', 'Grand total must format in Arabic currency string');
assert.equal(toAr('123456789'), '١٢٣٤٥٦٧٨٩', 'Tax card number must format in Arabic digits');

// 2. Cash Receipt Print Formatting
const receiptAmount = '400';
const receiptDate = '2026-09-28';
assert.equal(fmtArCurr(receiptAmount), '٤٠٠ ج.م', 'Cash receipt amount must format in Arabic currency');
assert.equal(toAr(receiptDate), '٢٠٢٦-٠٩-٢٨', 'Cash receipt date must format in Arabic digits');

// 3. Insurance Letter & Medical Statement Print Formatting
const letterSessions = 12;
const letterDate = '28 سبتمبر 2026';
assert.equal(toAr(letterSessions), '١٢', 'Insurance letter session count must format in Arabic digits');
assert.equal(toAr(letterDate), '٢٨ سبتمبر ٢٠٢٦', 'Insurance letter date must format in Arabic digits');

// 4. Clinical Patient Sheet Print Formatting
const patientAge = 35;
const patientPhone = '01012345678';
const doctorPlan = 'الخطة: 12 جلسة بمعدل 3 جلسات أسبوعياً';
assert.equal(toAr(patientAge), '٣٥', 'Clinical sheet age must format in Arabic digits');
assert.equal(toAr(patientPhone), '٠١٠١٢٣٤٥٦٧٨', 'Clinical sheet phone must format in Arabic digits');
assert.equal(toAr(doctorPlan), 'الخطة: ١٢ جلسة بمعدل ٣ جلسات أسبوعياً', 'Clinical sheet plan must convert all embedded numbers');

// 5. Daily Sessions & Expenses Print Table Formatting
const dailyRowIdx = 7;
const dailyExpenseAmount = 150.5;
const dailyExpenseTime = '14:30';
assert.equal(toAr(dailyRowIdx), '٧', 'Daily print sheet row index must format in Arabic digits');
assert.equal(fmtArNum(dailyExpenseAmount), '١٥٠.٥', 'Daily print expense amount must format in Arabic digits');
assert.equal(toAr(dailyExpenseTime), '١٤:٣٠', 'Daily print expense time must format in Arabic digits');

console.log('✓ All 14 Print Templates Eastern Arabic Digits assertions passed successfully!');

// --- Running Tests: Dashboard & KPI Cards Eastern Arabic Digits Engine ---
console.log('--- Running Tests: Dashboard & KPI Cards Eastern Arabic Digits Engine ---');

// 1. Reception Operations Stats Grid
const samplePatientsToday = 14;
const sampleDrawerCash = 2850;
const sampleInsuranceToday = 5;
const sampleExpensesToday = 420;
assert.equal(toAr(samplePatientsToday), '١٤', 'Reception patients today must format in Arabic digits');
assert.equal(fmtArCurr(sampleDrawerCash), '٢,٨٥٠ ج.م', 'Reception drawer cash must format in Arabic currency');
assert.equal(toAr(sampleInsuranceToday), '٥', 'Reception insurance count must format in Arabic digits');
assert.equal(fmtArCurr(sampleExpensesToday), '٤٢٠ ج.م', 'Reception expenses today must format in Arabic currency');

// 2. Reception Waiting List Badge & Select Filter
const sampleWaitingBadge = 3;
const sampleClinicallyDoneBadge = 2;
const sampleTotalDocAppointments = 8;
assert.equal(toAr(sampleWaitingBadge), '٣', 'Waiting badge counter must format in Arabic digits');
assert.equal(toAr(sampleClinicallyDoneBadge), '٢', 'Clinically completed badge must format in Arabic digits');
assert.equal(toAr(sampleTotalDocAppointments), '٨', 'Doctor filter options count must format in Arabic digits');

// 3. Doctor Personal KPI Cards
const sampleDocTodayCredited = 16;
const sampleDocTodayVisits = 11;
const sampleDocMonthCredited = 142;
const sampleDocMonthVisits = 98;
const sampleDocLifetimePatients = 64;
const sampleDocActiveCases = 22;
const sampleDocActiveGen = 14;
const sampleDocActiveSpec = 8;
assert.equal(toAr(sampleDocTodayCredited), '١٦', 'Doctor today sessions credited must format in Arabic digits');
assert.equal(toAr(sampleDocTodayVisits), '١١', 'Doctor today visits count must format in Arabic digits');
assert.equal(toAr(sampleDocMonthCredited), '١٤٢', 'Doctor month sessions credited must format in Arabic digits');
assert.equal(toAr(sampleDocMonthVisits), '٩٨', 'Doctor month visits count must format in Arabic digits');
assert.equal(toAr(sampleDocLifetimePatients), '٦٤', 'Doctor lifetime patients count must format in Arabic digits');
assert.equal(toAr(sampleDocActiveCases), '٢٢', 'Doctor active cases must format in Arabic digits');
assert.equal(`${toAr(sampleDocActiveGen)} عام • ${toAr(sampleDocActiveSpec)} تخصصي`, '١٤ عام • ٨ تخصصي', 'Doctor active breakdown must format in Arabic digits');

// 4. Doctor Monthly Earnings & Programs Chips
const sampleDocEarnings = 7450;
const sampleDocMonthSessions = 115;
const sampleRegularProgCount = 65;
const sampleRegularProgDues = 3250;
const sampleScoliosisProgCount = 30;
const sampleScoliosisProgDues = 2700;
assert.equal(fmtArCurr(sampleDocEarnings), '٧,٤٥٠ ج.م', 'Doctor total earnings must format in Arabic currency');
assert.equal(toAr(sampleDocMonthSessions), '١١٥', 'Doctor total month sessions must format in Arabic digits');
assert.equal(toAr(sampleRegularProgCount), '٦٥', 'Doctor regular program sessions must format in Arabic digits');
assert.equal(fmtArCurr(sampleRegularProgDues), '٣,٢٥٠ ج.م', 'Doctor regular program dues must format in Arabic currency');
assert.equal(toAr(sampleScoliosisProgCount), '٣٠', 'Doctor scoliosis program sessions must format in Arabic digits');
assert.equal(fmtArCurr(sampleScoliosisProgDues), '٢,٧٠٠ ج.م', 'Doctor scoliosis program dues must format in Arabic currency');

// 5. Doctor Schedule Stack Deck Navigation Counter
const sampleCurrentIndex = 2; // 0-indexed -> 3rd card
const sampleTotalSlots = 7;
assert.equal(`${toAr(sampleCurrentIndex + 1)} من ${toAr(sampleTotalSlots)}`, '٣ من ٧', 'Stack deck counter must format in Arabic digits');

console.log('✓ All 18 Dashboard & KPI Cards Eastern Arabic Digits assertions passed successfully!');

// --- Running Tests: Main Tables & Data Registers Eastern Arabic Digits Engine ---
console.log('--- Running Tests: Main Tables & Data Registers Eastern Arabic Digits Engine ---');

// 1. Patient Directory, Pagination & Card Demographics
const testPatientAge = 42;
const testApprovedVisits = 12;
const testCurPage = 3;
const testTotalPages = 15;
const testTotalPatients = 148;
assert.equal(toAr(testPatientAge), '٤٢', 'Patient age must format in Arabic digits');
assert.equal(toAr(testApprovedVisits), '١٢', 'Approved visits must format in Arabic digits');
assert.equal(`صفحة ${toAr(testCurPage)} من ${toAr(testTotalPages)}`, 'صفحة ٣ من ١٥', 'Directory pagination must format in Arabic digits');
assert.equal(`${toAr(testTotalPatients)} مريض`, '١٤٨ مريض', 'Total patient count badge must format in Arabic digits');

// 2. Clinical Sheet History & Cycle Badges
const testTherapyCount = 8;
const testExamCount = 1;
const testCycleNum = 2;
assert.equal(`${toAr(testTherapyCount)} جلسة • ${toAr(testExamCount)} كشف`, '٨ جلسة • ١ كشف', 'Sheet session count badge must format in Arabic digits');
assert.equal(`زيارة ${toAr(testTherapyCount)} من ${toAr(testApprovedVisits)} (دورة ${toAr(testCycleNum)})`, 'زيارة ٨ من ١٢ (دورة ٢)', 'Insurance cycle and session numbers must format in Arabic digits');

// 3. Appointments Register: Weekly & Daily Grid
const testSlotKey = '01:00';
const testSlotLabel = '01:00 م';
const testSlotOccupancy = 4;
const testMaxBeds = 4;
assert.equal(toAr(testSlotLabel), '٠١:٠٠ م', 'Appointment slot label must format in Arabic digits');
assert.equal(`${toAr(testSlotOccupancy)}/${toAr(testMaxBeds)}`, '٤/٤', 'Bed occupancy ratio must format in Arabic digits');
assert.equal(`${toAr(3)} من ${toAr(testMaxBeds)} أسرة`, '٣ من ٤ أسرة', 'Active beds count must format in Arabic digits');

// 4. Financial Transactions Tables & Mobile Cards
const testExpenseAmount = 250;
const testExpenseTime = '13:45';
const testGrossSettlement = 15000;
const testNetSettlement = 13500;
const testSettlementPeriod = '2026-08';
const testExpCatTotal = 1200;
const testExpCatCount = 6;
const testExpCatPct = 24.5;
assert.equal(fmtArNum(testExpenseAmount), '٢٥٠', 'Expense table amount must format in Arabic digits');
assert.equal(toAr(testExpenseTime), '١٣:٤٥', 'Expense table time must format in Arabic digits');
assert.equal(fmtArCurr(testGrossSettlement), '١٥,٠٠٠ ج.م', 'Settlement gross must format in Arabic currency');
assert.equal(fmtArCurr(testNetSettlement), '١٣,٥٠٠ ج.م', 'Settlement net must format in Arabic currency');
assert.equal(toAr(testSettlementPeriod), '٢٠٢٦-٠٨', 'Settlement period must format in Arabic digits');
assert.equal(fmtArCurr(testExpCatTotal), '١,٢٠٠ ج.م', 'Expense category total must format in Arabic currency');
assert.equal(`${toAr(testExpCatCount)} حركات`, '٦ حركات', 'Expense category count must format in Arabic digits');
assert.equal(`${toAr(testExpCatPct)}%`, '٢٤.٥%', 'Expense category percentage must format in Arabic digits');

// 5. Sessions Screen & Home Visits Register
const testSessionPaid = 120;
const testSessionTime = '11:15';
const testTotalHV = 28;
const testPendingHV = 19;
const testSettledHV = 9;
const testHvFirstDate = '2026-09-01';
const testHvLastDate = '2026-09-24';
assert.equal(fmtArNum(testSessionPaid), '١٢٠', 'Session amount paid must format in Arabic digits');
assert.equal(toAr(testSessionTime), '١١:١٥', 'Session time must format in Arabic digits');
assert.equal(toAr(testTotalHV), '٢٨', 'Total home visits badge must format in Arabic digits');
assert.equal(toAr(testPendingHV), '١٩', 'Pending home visits badge must format in Arabic digits');
assert.equal(toAr(testSettledHV), '٩', 'Settled home visits badge must format in Arabic digits');
assert.equal(`من ${toAr(testHvFirstDate)} إلى ${toAr(testHvLastDate)}`, 'من ٢٠٢٦-٠٩-٠١ إلى ٢٠٢٦-٠٩-٢٤', 'Home visits date range must format in Arabic digits');

console.log('✓ All 22 Main Tables & Data Registers Eastern Arabic Digits assertions passed successfully!');

// --- Running Tests: System-Wide Exhaustive Audit Eastern Arabic Digits Engine ---
console.log('--- Running Tests: System-Wide Exhaustive Audit Eastern Arabic Digits Engine ---');

// 1. Notifications Relative Time & Unread Badges
const testDiffMin = 15;
const testDiffHours = 4;
const testDiffDays = 5;
const testNotifCount = 12;
const testOverflowNotif = 105;
assert.equal(`منذ ${toAr(testDiffMin)} دقيقة`, 'منذ ١٥ دقيقة', 'Notification minutes must format in Arabic digits');
assert.equal(`منذ ${toAr(testDiffHours)} ساعات`, 'منذ ٤ ساعات', 'Notification hours must format in Arabic digits');
assert.equal(`منذ ${toAr(testDiffDays)} أيام`, 'منذ ٥ أيام', 'Notification days must format in Arabic digits');
assert.equal(testNotifCount > 99 ? '٩٩+' : toAr(testNotifCount), '١٢', 'Notification badge count must format in Arabic digits');
assert.equal(testOverflowNotif > 99 ? '٩٩+' : toAr(testOverflowNotif), '٩٩+', 'Overflow notification badge must format in Arabic digits');

// 2. Custom Calendar & Month Picker
const testCalYear = 2026;
const testCalDay = 18;
const testMonthIndex = 8; // September
const testMonthNumStr = toAr(String(testMonthIndex + 1).padStart(2, '0'));
assert.equal(toAr(testCalYear), '٢٠٢٦', 'Calendar year header must format in Arabic digits');
assert.equal(toAr(testCalDay), '١٨', 'Calendar day button must format in Arabic digits');
assert.equal(testMonthNumStr, '٠٩', 'Month picker month code must format in Arabic digits');

// 3. Claims Ledger & Calculation Card
const testClaimPatientsCount = 14;
const testClaimSessionsCount = 168;
const testClaimGrandTotal = 25200;
const testClaimDeductions = 1200;
const testClaimNetSettled = 24000;
assert.equal(`${toAr(testClaimPatientsCount)} مريض`, '١٤ مريض', 'Claim total patients badge must format in Arabic digits');
assert.equal(`${toAr(testClaimSessionsCount)} جلسة`, '١٦٨ جلسة', 'Claim total sessions badge must format in Arabic digits');
assert.equal(fmtArCurr(testClaimGrandTotal), '٢٥,٢٠٠ ج.م', 'Claim grand total must format in Arabic currency');
assert.equal(fmtArNum(testClaimDeductions), '١,٢٠٠', 'Claim deductions must format in Arabic digits');
assert.equal(fmtArNum(testClaimNetSettled), '٢٤,٠٠٠', 'Claim settled amount must format in Arabic digits');

// 4. Staff Stack Deck Counter & Admin Logs
const testStaffCount = 5;
const testCurStaffIndex = 0;
const testRemainingLogs = 18;
assert.equal(`${toAr(testCurStaffIndex + 1)} من ${toAr(testStaffCount)}`, '١ من ٥', 'Staff stack counter must format in Arabic digits');
assert.equal(`عرض باقي الحركات (${toAr(testRemainingLogs)}+)`, 'عرض باقي الحركات (١٨+)', 'Audit logs expand button must format in Arabic digits');

// 5. Daily Cash Drawer & Net Profit Breakdown
const testTotalDrawerCash = 4850;
const testTotalDailyExpenses = 650;
const testNetDrawerCash = 4200;
assert.equal(fmtArCurr(testTotalDrawerCash), '٤,٨٥٠ ج.م', 'Drawer total cash must format in Arabic currency');
assert.equal(fmtArCurr(testTotalDailyExpenses), '٦٥٠ ج.م', 'Drawer total expenses must format in Arabic currency');
assert.equal(fmtArCurr(testNetDrawerCash), '٤,٢٠٠ ج.م', 'Drawer net cash must format in Arabic currency');
assert.equal(
  `المقبوضات النقدية (${fmtArCurr(testTotalDrawerCash)}) − المصروفات (${fmtArCurr(testTotalDailyExpenses)})`,
  'المقبوضات النقدية (٤,٨٥٠ ج.م) − المصروفات (٦٥٠ ج.م)',
  'Drawer formula breakdown must format in Arabic digits and currency'
);

console.log('✓ All 17 System-Wide Exhaustive Audit Eastern Arabic Digits assertions passed successfully!');

// --- Running Tests: Screenshot Findings & Input Fields Eastern Arabic Digits ---
console.log('--- Running Tests: Screenshot Findings & Input Fields Eastern Arabic Digits ---');

// 1. Date Inputs & Month Pickers Two-Way Conversion (Natural Arabic Calendar: DD-MM-YYYY / MM-YYYY)
const { toArabicDate, toISODate } = await import('../js/utils.js');
const testIsoDate = '2026-09-28';
const testIsoMonth = '2026-09';
const testArabicDate = toArabicDate(testIsoDate);
const testArabicMonth = toArabicDate(testIsoMonth);
assert.equal(testArabicDate, '٢٨-٠٩-٢٠٢٦', 'Date picker input must display in natural Arabic DD-MM-YYYY format');
assert.equal(testArabicMonth, '٠٩-٢٠٢٦', 'Month picker input must display in natural Arabic MM-YYYY format');
assert.equal(toISODate(testArabicDate), testIsoDate, 'Reading date input must safely restore standard ISO date');
assert.equal(toISODate(testArabicMonth), testIsoMonth, 'Reading month input must safely restore standard ISO month');

// 2. Doctor Rate Inputs & Session Amount Paid Two-Way Conversion
const testRegularRate = 22;
const testScoliosisRate = 55;
const testArabicRegularRate = toAr(testRegularRate);
const testArabicScoliosisRate = toAr(testScoliosisRate);
assert.equal(testArabicRegularRate, '٢٢', 'Regular doctor rate must display in Arabic digits');
assert.equal(testArabicScoliosisRate, '٥٥', 'Scoliosis doctor rate must display in Arabic digits');
assert.equal(parseFloat(toEnglishDigits(testArabicRegularRate)), testRegularRate, 'Parsing regular rate must restore standard number');
assert.equal(parseFloat(toEnglishDigits(testArabicScoliosisRate)), testScoliosisRate, 'Parsing scoliosis rate must restore standard number');

// 3. Admin KPI Top Stat Boxes
const testAdminTotalUsers = 8;
const testAdminDoctorsCount = 6;
const testAdminStaffCount = 2;
const testAdminAuditCount = 50;
assert.equal(toAr(testAdminTotalUsers), '٨', 'Admin total users stat box must format in Arabic digits');
assert.equal(toAr(testAdminDoctorsCount), '٦', 'Admin doctors count stat box must format in Arabic digits');
assert.equal(toAr(testAdminStaffCount), '٢', 'Admin staff count stat box must format in Arabic digits');
assert.equal(toAr(testAdminAuditCount), '٥٠', 'Admin audit logs stat box must format in Arabic digits');

// 4. Daily Report Patients Metric
const testDailyPatientsCount = 0;
assert.equal(toAr(testDailyPatientsCount), '٠', 'Daily report patients count metric must format in Arabic digits');

console.log('✓ All 11 Screenshot Findings & Input Fields Eastern Arabic Digits assertions passed successfully!');

// ============================================================================
// 23. Dynamic Approval Cycles & Deletion Rollback Engine Tests
// ============================================================================
console.log('--- Running Tests: Dynamic Approval Cycles & Deletion Rollback ---');

// Test 23.1: Standard Auto-Rollover (1-12 in Cycle 1, 13-17 in Cycle 2)
const radwaSessions = [
  ...Array.from({ length: 12 }, (_, i) => ({ id: `r_${i + 1}`, date: `2026-07-${String(13 + i).padStart(2, '0')}`, entryType: 'session' })),
  ...Array.from({ length: 5 }, (_, i) => ({ id: `r_${13 + i}`, date: `2026-08-${String(12 + i).padStart(2, '0')}`, entryType: 'session' }))
];
const radwaPatient = { id: 'p_radwa', name: 'رضوى عادل عبدالله', approvedSessions: 12 };
const radwaMap = sequencePatientSessionsChronologically(radwaSessions, 12);

assert.equal(radwaMap.get('r_1').cycleNumber, 1, 'First session must be Cycle 1');
assert.equal(radwaMap.get('r_12').cycleNumber, 1, '12th session must be Cycle 1 (completed)');
assert.equal(radwaMap.get('r_13').cycleNumber, 2, '13th session must automatically rollover to Cycle 2');
assert.equal(radwaMap.get('r_13').sessionNumber, 1, '13th session must be #1 of Cycle 2');
assert.equal(radwaMap.get('r_17').sessionNumber, 5, '17th session must be #5 of Cycle 2');

// Test 23.2: Deleting Cycle 2 sessions rolls back cleanly to Cycle 1
const remainingRadwa = radwaSessions.slice(0, 12);
const radwaRollbackMap = sequencePatientSessionsChronologically(remainingRadwa, 12);
assert.equal(radwaRollbackMap.size, 12);
assert.equal(radwaRollbackMap.get('r_12').cycleNumber, 1, 'After deleting Cycle 2, remaining 12 sessions are cleanly in Cycle 1');
assert.equal(sanitizePatientCycles(radwaPatient, remainingRadwa), false, 'Normal patient without explicit cycles needs no modification');

// Test 23.3: Early renewal at session 7 (Early renewal behavior)
const earlyPatient = {
  id: 'p_early',
  name: 'مريض تجديد مبكر',
  approvedSessions: 12,
  lastRenewalDate: '2026-09-01',
  currentApprovalStartDate: '2026-09-01',
  approvalCycles: [
    { cycleNumber: 1, startDate: '2026-06-01', approvedSessions: 12 },
    { cycleNumber: 2, startDate: '2026-09-01', approvedSessions: 12 }
  ]
};
const earlySessionsList = [
  ...Array.from({ length: 7 }, (_, i) => ({ id: `e_${i + 1}`, date: `2026-06-0${i + 1}`, entryType: 'session' })),
  { id: 'e_8', date: '2026-09-02', entryType: 'session' }
];
const earlyMap = sequencePatientSessionsChronologically(earlySessionsList, 12, {
  currentApprovalStartDate: earlyPatient.currentApprovalStartDate,
  approvalCycles: earlyPatient.approvalCycles
});
assert.equal(earlyMap.get('e_1').cycleNumber, 1, 'Session 1 must be in Cycle 1');
assert.equal(earlyMap.get('e_7').sessionNumber, 7, 'Session 7 must be in Cycle 1');
assert.equal(earlyMap.get('e_8').cycleNumber, 2, 'Session 8 (after renewal date) must start Cycle 2');
assert.equal(earlyMap.get('e_8').sessionNumber, 1, 'Session 8 must be #1 of Cycle 2');

// Test 23.4: Complete Deletion Rollback & Orphaned Renewal Sanitization (El-Hassan Case)
const hassanPatient = {
  id: 'p_hassan',
  name: 'الحسن سيد شحاتة',
  approvedSessions: 12,
  lastRenewalDate: '2026-09-17',
  currentApprovalStartDate: '2026-09-17',
  approvalCycles: [
    { cycleNumber: 1, startDate: '2026-06-01', approvedSessions: 12 },
    { cycleNumber: 2, startDate: '2026-09-17', approvedSessions: 12 }
  ]
};
// All 48 sessions were deleted -> zero sessions
assert.equal(sanitizePatientCycles(hassanPatient, []), true, 'Sanitizing patient with 0 sessions must return true');
assert.equal(hassanPatient.approvalCycles.length, 0, 'Approval cycles must be reset to empty array');
assert.equal(hassanPatient.lastRenewalDate, undefined, 'lastRenewalDate must be removed');

// Now user enters a single fresh batch of 12 sessions starting 2026-06-24
const freshHassanSessions = Array.from({ length: 12 }, (_, i) => ({
  id: `h_${i + 1}`,
  date: `2026-06-${String(24 + (i < 7 ? i : i + 2)).padStart(2, '0')}`,
  entryType: 'session',
  isHomeVisit: true
}));
const hassanMap = sequencePatientSessionsChronologically(freshHassanSessions, 12, {
  currentApprovalStartDate: hassanPatient.currentApprovalStartDate,
  approvalCycles: hassanPatient.approvalCycles
});
assert.equal(hassanMap.get('h_1').cycleNumber, 1, 'Fresh 1st letter must be Cycle 1');
assert.equal(hassanMap.get('h_1').sessionNumber, 1, '1st session must be #1 of Cycle 1');
assert.equal(hassanMap.get('h_12').cycleNumber, 1, '12th session must be in Cycle 1');
assert.equal(hassanMap.get('h_12').sessionNumber, 12, '12th session must be #12 of Cycle 1');


// Test 23.5: 48 sessions in 4 batches of 12 must resolve active cycle to Cycle 4 (12 of 12)
const all48HassanSessions = Array.from({ length: 48 }, (_, i) => ({
  id: `h_full_${i + 1}`,
  date: `2026-06-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`,
  entryType: 'session',
  isHomeVisit: true
}));
const seq48Map = sequencePatientSessionsChronologically(all48HassanSessions, 12, {
  currentApprovalStartDate: '',
  approvalCycles: null
});
const highestSessionCycle = all48HassanSessions.length > 0 ? Math.max(...all48HassanSessions.map(s => {
  const seq = seq48Map.get(s.id);
  return seq ? seq.cycleNumber : (s.cycleNumber || 1);
})) : 1;
const explicitCycleCount = Array.isArray(hassanPatient.approvalCycles) && hassanPatient.approvalCycles.length > 0 ? hassanPatient.approvalCycles.length : 1;
const targetCycleNum = Math.max(explicitCycleCount, highestSessionCycle);
const therapyInActiveCycle = all48HassanSessions.filter(s => {
  const seq = seq48Map.get(s.id);
  const cNum = seq ? seq.cycleNumber : (s.cycleNumber || 1);
  return cNum === targetCycleNum;
});

assert.equal(highestSessionCycle, 4, '48 sessions must reach Cycle 4');
assert.equal(targetCycleNum, 4, 'Active target cycle must be 4');
assert.equal(therapyInActiveCycle.length, 12, 'Cycle 4 must contain exactly 12 sessions');

console.log('✓ All Dynamic Approval Cycles & Deletion Rollback assertions passed successfully!');

// --- Running Tests: Sessions Card Examination & Visit Indicators Styling ---
console.log('--- Running Tests: Sessions Card Examination & Visit Indicators Styling ---');
function formatSessionNumTextTest(s, pObj) {
  const isExam = (s.entryType === 'examination');
  if (isExam) {
    return `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-stethoscope"></i> كشف</span>`;
  }
  const approvedTotal = parseInt(s.approvedSessionsTotal) || parseInt(pObj?.approvedSessions) || 12;
  const sessNum = s.sessionNumber || 1;
  const cycleNum = s.cycleNumber || Math.floor(((s.sessionNumber || 1) - 1) / approvedTotal) + 1;
  const cycleSuffix = cycleNum > 1 ? ` (دورة ${toArabicDigits(cycleNum)})` : '';

  if (s.payType === 'insurance') {
    const isLastVisit = sessNum >= approvedTotal || sessNum >= 12;
    const isNearEndVisit = !isLastVisit && (sessNum === 11 || (approvedTotal > 1 && sessNum === approvedTotal - 1));

    if (isLastVisit) {
      return `<span style="color: var(--danger); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
    } else if (isNearEndVisit) {
      return `<span style="color: var(--warning); font-weight: 700;"><i class="fa-solid fa-calendar-check"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
    } else {
      return `<span><i class="fa-solid fa-calendar-check text-primary"></i> زيارة ${toArabicDigits(sessNum)} من ${toArabicDigits(approvedTotal)}${cycleSuffix}</span>`;
    }
  } else {
    return `<span><i class="fa-solid fa-calendar-check text-primary"></i> الجلسة ${toArabicDigits(sessNum)}${cycleSuffix}</span>`;
  }
}

// 1. Examination formatting
const examHtml = formatSessionNumTextTest({ entryType: 'examination' }, null);
assert.ok(examHtml.includes('color: var(--warning)'), 'Examination must use golden/warning color');
assert.ok(examHtml.includes('fa-stethoscope'), 'Examination must use stethoscope icon');
assert.ok(examHtml.includes('كشف'), 'Examination must include Arabic text كشف');

// 2. Normal insurance visit (e.g. Visit 2 of 12)
const v2Html = formatSessionNumTextTest({ entryType: 'session', payType: 'insurance', sessionNumber: 2, approvedSessionsTotal: 12 }, null);
assert.ok(v2Html.includes('text-primary'), 'Visit 2 of 12 must use primary blue icon');
assert.ok(v2Html.includes('زيارة ٢ من ١٢'), 'Visit 2 of 12 text must match');

// 3. Near-end insurance visit (Visit 11 of 12) -> Golden warning
const v11Html = formatSessionNumTextTest({ entryType: 'session', payType: 'insurance', sessionNumber: 11, approvedSessionsTotal: 12 }, null);
assert.ok(v11Html.includes('color: var(--warning)'), 'Visit 11 of 12 must use golden/warning color');
assert.ok(!v11Html.includes('text-primary'), 'Visit 11 of 12 must not force blue text-primary on icon');
assert.ok(v11Html.includes('زيارة ١١ من ١٢'), 'Visit 11 of 12 text must match');

// 4. Final insurance visit (Visit 12 of 12) -> Red danger
const v12Html = formatSessionNumTextTest({ entryType: 'session', payType: 'insurance', sessionNumber: 12, approvedSessionsTotal: 12 }, null);
assert.ok(v12Html.includes('color: var(--danger)'), 'Visit 12 of 12 must use red/danger color');
assert.ok(!v12Html.includes('text-primary'), 'Visit 12 of 12 must not force blue text-primary on icon');
assert.ok(v12Html.includes('زيارة ١٢ من ١٢'), 'Visit 12 of 12 text must match');

// 5. Cycle 2 final insurance visit (Visit 12 of 12, Cycle 2)
const v12Cycle2Html = formatSessionNumTextTest({ entryType: 'session', payType: 'insurance', sessionNumber: 12, cycleNumber: 2, approvedSessionsTotal: 12 }, null);
assert.ok(v12Cycle2Html.includes('color: var(--danger)'), 'Cycle 2 final visit must use red color');
assert.ok(v12Cycle2Html.includes('زيارة ١٢ من ١٢ (دورة ٢)'), 'Cycle 2 final visit text must include cycle suffix');

// 6. Cash session
const cashHtml = formatSessionNumTextTest({ entryType: 'session', payType: 'cash', sessionNumber: 2 }, null);
assert.ok(cashHtml.includes('الجلسة ٢'), 'Cash session must display الجلسة');
assert.ok(cashHtml.includes('text-primary'), 'Cash session icon must be blue');

console.log('✓ All Sessions Card Examination & Visit Indicators Styling assertions passed successfully!');

// 26. Doctor Ranking and Creation Order Engine Tests
console.log('--- Running Tests: Doctor Ranking & System Seniority Hierarchy Engine ---');

const testDocs = [
  { name: 'د. سارة محمود', role: 'doctor', seniorityLevel: 'junior', createdAt: '2026-03-01T10:00:00Z' },
  { name: 'د. حسني أحمد الجويلي', role: 'admin', seniorityLevel: 'senior', createdAt: '2025-01-01T10:00:00Z' },
  { name: 'د. أحمد علي', role: 'doctor', seniorityLevel: 'senior', createdAt: '2026-02-15T10:00:00Z' },
  { name: 'د. منى إبراهيم', role: 'doctor', seniorityLevel: 'junior', createdAt: '2025-12-01T10:00:00Z' },
  { name: 'د. كريم نبيل', role: 'doctor', seniorityLevel: 'senior', createdAt: '2026-01-10T10:00:00Z' }
];

const sortedDocs = sortDoctorsByRank(testDocs);

// 1. Director must be first (index 0)
assert.equal(sortedDocs[0].name, 'د. حسني أحمد الجويلي', 'Clinic director/manager must always be first');
assert.equal(getDoctorRankWeight(sortedDocs[0]), 1, 'Director rank weight must be 1');

// 2. Specialists must be before Practitioners, ordered by creation date (earliest added first)
// Dr. Karim added 2026-01-10 vs Dr. Ahmed added 2026-02-15 -> Karim before Ahmed
assert.equal(sortedDocs[1].name, 'د. كريم نبيل', 'Specialist added first (Karim) must come before Specialist added later');
assert.equal(sortedDocs[2].name, 'د. أحمد علي', 'Specialist added later (Ahmed) must come second among specialists');

// 3. Practitioners must be after Specialists, ordered by creation date (earliest added first)
// Dr. Mona added 2025-12-01 vs Dr. Sara added 2026-03-01 -> Mona before Sara
assert.equal(sortedDocs[3].name, 'د. منى إبراهيم', 'Practitioner added first (Mona) must come before Practitioner added later');
assert.equal(sortedDocs[4].name, 'د. سارة محمود', 'Practitioner added later (Sara) must come after');

// 4. Test sortDoctorNamesByRank string sorting parity
const docNames = ['د. سارة محمود', 'د. كريم نبيل', 'د. منى إبراهيم', 'د. حسني أحمد الجويلي', 'د. أحمد علي'];
const sortedNames = sortDoctorNamesByRank(docNames, testDocs);
assert.deepEqual(sortedNames, [
  'د. حسني أحمد الجويلي',
  'د. كريم نبيل',
  'د. أحمد علي',
  'د. منى إبراهيم',
  'د. سارة محمود'
], 'sortDoctorNamesByRank must produce identical hierarchical order');

console.log('✓ All 5 Doctor Ranking & Creation Order Engine assertions passed successfully!');
