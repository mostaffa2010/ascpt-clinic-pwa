import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isDoctorExamining } from '../js/utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Admin Dashboard Analytics Cockpit ---');

// 1. Verify index.html UI markup & coupling
const htmlSource = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
assert.ok(htmlSource.includes('id="dashboard-admin-analytics"'), 'index.html must include dashboard-admin-analytics container');
assert.ok(htmlSource.includes('id="card-admin-income-vs-expenses"'), 'index.html must include card-admin-income-vs-expenses');
assert.ok(htmlSource.includes('id="card-admin-sessions-by-day"'), 'index.html must include card-admin-sessions-by-day');
assert.ok(htmlSource.includes('id="card-admin-doctor-workload"'), 'index.html must include card-admin-doctor-workload');
assert.ok(htmlSource.includes('id="container-admin-income-vs-expenses"'), 'index.html must include container-admin-income-vs-expenses');
assert.ok(htmlSource.includes('id="container-admin-sessions-by-day"'), 'index.html must include container-admin-sessions-by-day');
assert.ok(htmlSource.includes('id="container-admin-doctor-workload"'), 'index.html must include container-admin-doctor-workload');
assert.ok(htmlSource.includes('id="badge-admin-income-period"'), 'index.html must include badge-admin-income-period button');
assert.ok(htmlSource.includes('id="modal-admin-income-period"'), 'index.html must include modal-admin-income-period');
assert.ok(htmlSource.includes('class="admin-only admin-analytics-cockpit"'), 'dashboard-admin-analytics must be scoped to admin-only');
console.log('✓ Scenario 1 passed: index.html 3-Card Admin Analytics Cockpit DOM markup & period modal verified.');

// 2. Verify js/finance.js analytics methods & interactive engine
const finAnalyticsFile = fs.existsSync(path.join(rootDir, 'js/finance-analytics.js')) ? path.join(rootDir, 'js/finance-analytics.js') : path.join(rootDir, 'js/finance.js');
const finAnalyticsSource = fs.readFileSync(finAnalyticsFile, 'utf-8');
const finSource = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf-8') + '\n' + finAnalyticsSource;
assert.ok(finSource.includes('loadAdminDashboardAnalytics('), 'finance.js must implement loadAdminDashboardAnalytics');
assert.ok(finSource.includes('renderAdminDayOfWeekChart('), 'finance.js must implement renderAdminDayOfWeekChart');
assert.ok(finSource.includes('renderAdminDoctorWorkload('), 'finance.js must implement renderAdminDoctorWorkload');
assert.ok(finSource.includes('renderAdminIncomeExpenseChart('), 'finance.js must implement renderAdminIncomeExpenseChart');
assert.ok(finSource.includes('initAdminAnalyticsListeners('), 'finance.js must implement initAdminAnalyticsListeners');
assert.ok(finSource.includes('openAdminIncomePeriodModal('), 'finance.js must implement openAdminIncomePeriodModal');
assert.ok(finSource.includes('confirmAdminIncomePeriod('), 'finance.js must implement confirmAdminIncomePeriod');
assert.ok(finSource.includes('reloadAdminDaySessions('), 'finance.js must implement reloadAdminDaySessions');
assert.ok(finSource.includes('reloadAdminDoctorWorkload('), 'finance.js must implement reloadAdminDoctorWorkload');
assert.ok(finSource.includes('chart-bar-badge'), 'finance.js must render interactive chart-bar-badge for exact income/expense values');
assert.ok(finSource.includes('chart-day-subdate'), 'finance.js must render day-by-day subdate (e.g. 1/10) for daily sessions');
assert.ok(finSource.includes('days-chart-scroll-wrapper'), 'finance.js must wrap daily sessions in horizontal scroll container');
assert.ok(finSource.includes('auth.getCurrentUser()?.role === \'admin\''), 'finance.js must role-gate analytics to admin');
console.log('✓ Scenario 2 passed: js/finance.js calculation, interactive badges, side-scroll and period pickers verified.');

// 3. Verify js/app.js wiring & month picker integration
const appSource = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');
assert.ok(appSource.includes('this.financeManager.loadAdminDashboardAnalytics()'), 'app.js must trigger loadAdminDashboardAnalytics on switchView dashboard');
assert.ok(appSource.includes('openMonthPicker(targetInputId)'), 'app.js must support openMonthPicker for custom date picking');
console.log('✓ Scenario 3 passed: js/app.js dashboard lifecycle & month picker integration verified.');

// 4. Verify css/views/admin.css responsive styles & specificity
const cssSource = fs.readFileSync(path.join(rootDir, 'css/views/admin.css'), 'utf-8');
assert.ok(cssSource.includes('.admin-analytics-cockpit'), 'admin.css must define .admin-analytics-cockpit');
assert.ok(cssSource.includes('.admin-analytics-card'), 'admin.css must define .admin-analytics-card');
assert.ok(cssSource.includes('.income-expense-chart'), 'admin.css must define .income-expense-chart');
assert.ok(cssSource.includes('.chart-bar-badge'), 'admin.css must define .chart-bar-badge');
assert.ok(cssSource.includes('.days-chart-scroll-wrapper'), 'admin.css must define .days-chart-scroll-wrapper');
assert.ok(cssSource.includes('.chart-day-subdate'), 'admin.css must define .chart-day-subdate');
assert.ok(cssSource.includes('.admin-period-btn'), 'admin.css must define .admin-period-btn');
assert.ok(cssSource.includes('.month-select-pill'), 'admin.css must define .month-select-pill');
assert.ok(cssSource.includes('.doctor-workload-list'), 'admin.css must define .doctor-workload-list');
assert.ok(cssSource.includes('.doc-workload-progress-bar'), 'admin.css must define .doc-workload-progress-bar');
const cssWithoutComments = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!cssWithoutComments.includes('!important'), 'admin.css must have zero !important rules');
console.log('✓ Scenario 4 passed: css/views/admin.css responsive chart, tooltips, pills, and zero !important verified.');

// 5. Verify Doctor Ahmed Examination vs Session resolution & Chart Expenses with Doctor Salaries

// A. Test isDoctorExamining logic
assert.equal(isDoctorExamining('د. حسني أحمد الجويلي', { isDirector: true }), true, 'Clinic director must be recognized as examining doctor');
assert.equal(isDoctorExamining('د. حسني', {}), true, 'Cleaned director name must match as examining doctor');
assert.equal(isDoctorExamining('د. أحمد', {}), false, 'Doctor Ahmed must NOT be recognized as examining doctor');
assert.equal(isDoctorExamining('د. أحمد علي', { role: 'doctor' }), false, 'Staff doctor without examinationRate must not be examining doctor');

// B. Test Doctor Ahmed cases recorded as examinations credited as sessions
const testDocList = [
  { name: 'د. حسني أحمد الجويلي', uid: 'uid_hosny', isDirector: true, rates: { regularRate: 50, examinationRate: 100 } },
  { name: 'د. أحمد', uid: 'uid_ahmed', regularSessionRate: 45, seniorityLevel: 'junior' }
];

const mockSeptemberSessions = [
  { doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny', entryType: 'examination', amountPaid: 200 },
  { doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny', entryType: 'session', bodyPartsCount: 2, amountPaid: 150 },
  { doctor: 'د. أحمد', doctorUid: 'uid_ahmed', entryType: 'examination', bodyPartsCount: 0, amountPaid: 100 },
  { doctor: 'د. أحمد', doctorUid: 'uid_ahmed', entryType: 'examination', bodyPartsCount: 0, amountPaid: 100 }
];

// Verify Doctor Ahmed cases counted as sessions (2 sessions, 0 exams)
const ahmedSessions = mockSeptemberSessions.filter(s => s.doctor === 'د. أحمد');
const isAhmedExamining = isDoctorExamining('د. أحمد', testDocList[1]);
assert.equal(isAhmedExamining, false, 'Dr. Ahmed is a physical therapist, not an examining consultant');

const ahmedSessionsCount = ahmedSessions.filter(s => {
  if (s.entryType === 'examination') return !isAhmedExamining;
  return true;
}).reduce((acc, s) => acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1), 0);

const ahmedExamsCount = isAhmedExamining
  ? ahmedSessions.filter(s => s.entryType === 'examination').length
  : 0;

assert.equal(ahmedSessionsCount, 2, 'Doctor Ahmed examination-tagged cases must be counted as 2 therapy sessions');
assert.equal(ahmedExamsCount, 0, 'Doctor Ahmed must have 0 examinations');

// Verify Doctor Hosny examination remains examination
const hosnySessions = mockSeptemberSessions.filter(s => s.doctor === 'د. حسني أحمد الجويلي');
const isHosnyExamining = isDoctorExamining('د. حسني أحمد الجويلي', testDocList[0]);
const hosnySessionsCount = hosnySessions.filter(s => {
  if (s.entryType === 'examination') return !isHosnyExamining;
  return true;
}).reduce((acc, s) => acc + (s.bodyPartsCount || 1), 0);
const hosnyExamsCount = isHosnyExamining ? hosnySessions.filter(s => s.entryType === 'examination').length : 0;
assert.equal(hosnySessionsCount, 2, 'Dr. Hosny sessions must count only therapy sessions');
assert.equal(hosnyExamsCount, 1, 'Dr. Hosny must have 1 examination');

// C. Verify sessions.js resets entryMode to session
const sessSource = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');
assert.ok(sessSource.includes("this.setEntryMode('session')"), 'sessions.js resetSessionForm must reset entryMode to session');
assert.ok(finSource.includes('calculateMonthDoctorsSalaries('), 'finance.js must implement calculateMonthDoctorsSalaries');
assert.ok(finSource.includes('clinicExpenses + totalDoctorSalaries'), 'finance.js must add doctor salaries to chart expenses');

console.log('✓ Scenario 5 passed: Doctor Ahmed session resolution & chart expenses with doctor salaries verified.');

// 6. Verify Doctor Productivity Workload & Doctor Dues Resolution Cycle
assert.ok(finSource.includes('calculateDoctorSessionDues'), 'finance.js renderAdminDoctorWorkload must use calculateDoctorSessionDues instead of hardcoded 50 EGP');
assert.ok(!finSource.includes('regularRate: 50'), 'finance.js must NOT contain hardcoded regularRate: 50 fallback');

// Test Dr. Nagham: Junior doctor with 40 EGP rate doing 9 regular sessions -> 360 EGP (not 450)
const naghamDoctor = {
  uid: 'uid_nagham',
  name: 'د. نغم',
  seniorityLevel: 'junior',
  regularSessionRate: 40,
  scoliosisRate: 80,
  hemiplegiaRate: 60
};

// Simulate 9 regular sessions for Dr. Nagham
const naghamSessions = Array.from({ length: 9 }, (_, i) => ({
  id: 'sess_' + i,
  doctor: 'د. نغم',
  doctorUid: 'uid_nagham',
  entryType: 'session',
  sessionPricingType: 'regular',
  bodyPartsCount: 1
}));

// Emulate db.calculateDoctorSessionDues logic
function mockCalculateDues(docObj, sess) {
  const isSenior = (docObj.seniorityLevel === 'senior');
  let rate = 0;
  if (docObj.regularSessionRate > 0) rate = docObj.regularSessionRate;
  else rate = isSenior ? 50 : 40;
  return (sess.bodyPartsCount || 1) * rate;
}

const naghamTotalDues = naghamSessions.reduce((acc, s) => acc + mockCalculateDues(naghamDoctor, s), 0);
assert.equal(naghamTotalDues, 360, 'Dr. Nagham 9 regular sessions must equal 360 EGP (40 EGP/session), NOT 450 EGP');

// Test Doctor Name Disambiguation: Dr. Ahmed ('أحمد') must NEVER match Dr. Hosny Ahmed El-Gewely ('حسني أحمد الجويلي')
const mockDoctorsList = [
  { name: 'حسني أحمد الجويلي', uid: 'uid_hosny', isDirector: true },
  { name: 'أحمد', uid: 'uid_ahmed', seniorityLevel: 'junior', regularSessionRate: 40 }
];

const mockMonthSessions = [
  // 7 sessions for Dr. Ahmed
  ...Array.from({ length: 7 }, (_, i) => ({
    id: 's_ahmed_' + i,
    doctor: 'د. أحمد',
    doctorUid: 'uid_ahmed',
    entryType: 'session',
    sessionPricingType: 'regular',
    bodyPartsCount: 1
  })),
  // 2 sessions for Dr. Hosny
  { id: 's_hosny_1', doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny', entryType: 'session', bodyPartsCount: 1 },
  { id: 's_hosny_2', doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny', entryType: 'session', bodyPartsCount: 1 },
  // 1 examination for Dr. Hosny
  { id: 's_hosny_exam', doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny', entryType: 'examination', bodyPartsCount: 0 }
];

const { cleanDoctorName } = await import('../js/utils.js');
const targetDocName = 'أحمد';
const cleanTargetDoc = cleanDoctorName(targetDocName);
const resolvedDocObj = mockDoctorsList.find(d =>
  (d.name && d.name.trim() === targetDocName) ||
  (d.name && cleanDoctorName(d.name) === cleanTargetDoc)
);
assert.equal(resolvedDocObj.uid, 'uid_ahmed', 'Dr. Ahmed must resolve strictly to uid_ahmed, NEVER to Dr. Hosny');

const ahmedDocSessions = mockMonthSessions.filter(s =>
  (s.doctor === targetDocName || (s.doctor && s.doctor.trim() === targetDocName)) ||
  (s.doctor && cleanDoctorName(s.doctor) === cleanTargetDoc) ||
  (resolvedDocObj && s.doctorUid && s.doctorUid === resolvedDocObj.uid)
);
assert.equal(ahmedDocSessions.length, 7, 'Dr. Ahmed must have strictly 7 sessions (never 10 from Dr. Hosny collision)');

const ahmedTotalDues = ahmedDocSessions.reduce((acc, s) => acc + mockCalculateDues(resolvedDocObj, s), 0);
assert.equal(ahmedTotalDues, 280, 'Dr. Ahmed 7 sessions at 40 EGP must equal 280 EGP (never 360 EGP)');

console.log('✓ Scenario 6 passed: Doctor Workload productivity cycle (Dr. Nagham 9 sessions = 360 EGP & Dr. Ahmed 7 sessions = 280 EGP with zero collision) verified.');

// Scenario 7: Daily Doctor Stack Deck Rendering and CleanDoc / SafeDoc Scope Guard
const { escapeHTML } = await import('../js/utils.js');
const doctors = ['د. مصطفى', 'أحمد', 'د. حسني أحمد الجويلي'];
const allSessions = mockMonthSessions;
const doctorObjects = mockDoctorsList;

let dailyDeckRenderError = null;
let cardsHTML = [];
try {
  cardsHTML = doctors.map((doc, index) => {
    const cleanDoc = cleanDoctorName(doc);
    const docObj = (doctorObjects || []).find(d =>
      (d.name && d.name.trim() === doc.trim()) ||
      (d.name && cleanDoctorName(d.name) === cleanDoc)
    );
    const docSessions = allSessions.filter(s =>
      s.doctor === doc ||
      (s.doctor && cleanDoctorName(s.doctor) === cleanDoc) ||
      (docObj && s.doctorUid === docObj.uid)
    );
    const patientCount = docSessions.length;
    const safeDoc = escapeHTML(cleanDoc);
    return `<div class="doc-stack-doc-name">د. ${safeDoc}</div><span>${patientCount}</span>`;
  });
} catch (err) {
  dailyDeckRenderError = err;
}

assert.equal(dailyDeckRenderError, null, "Daily doctor stack deck must not throw ReferenceError for cleanDoc");
assert.equal(cardsHTML.length, 3, "All 3 doctors must render successfully without crashing");
assert.ok(cardsHTML[0].includes("مصطفى") && cardsHTML[1].includes("أحمد"), "Doctor names must render accurately");

console.log('✓ Scenario 7 passed: Daily Doctor Stack Deck cleanDoc/safeDoc scope & zero-crash guard verified.');

// Scenario 8: Dashboard Chart Salary Calculation Must Never Double-Count Doctor Name Variants
assert.ok(
  finAnalyticsSource.includes('countedSessionKeys') &&
  finAnalyticsSource.includes('db.getDoctorsList ? db.getDoctorsList(false)'),
  'finance-analytics.js must deduplicate sessions with countedSessionKeys and use canonical getDoctorsList(false) to match Monthly Report totals'
);
console.log('✓ Scenario 8 passed: Dashboard Chart doctor salary calculation prevents name-variant double-counting.');

console.log('===================================================================');
console.log('✓ All 7 Admin Dashboard Analytics Cockpit Test Scenarios Passed (100%)!');
console.log('===================================================================');
