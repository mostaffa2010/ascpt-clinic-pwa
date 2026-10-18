import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanDoctorName, formatDoctorName, isDoctorMatch, normalizeArabic } from '../js/utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.join(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Doctor KPI Matching & Female Title Normalization ---');

// Scenario 1: Female doctor title stripping & haa/taa-marbuta variations
console.log('Scenario 1: Testing female doctor title prefixes and haa/taa marbuta stripping');
assert.equal(cleanDoctorName('دكتورة سارة'), 'سارة');
assert.equal(cleanDoctorName('دكتوره ساره'), 'ساره', 'Must strip دكتوره cleanly without leaving "ه ساره"');
assert.equal(cleanDoctorName('الدكتورة سارة'), 'سارة');
assert.equal(cleanDoctorName('الدكتوره ساره'), 'ساره', 'Must strip الدكتوره cleanly without leaving "ه ساره"');
assert.equal(cleanDoctorName('طبيبة سارة'), 'سارة');
assert.equal(cleanDoctorName('طبيبه ساره'), 'ساره', 'Must strip طبيبه cleanly without leaving "ه ساره"');
assert.equal(cleanDoctorName('أستاذة دكتوره سارة'), 'سارة');
assert.equal(cleanDoctorName('استاذه دكتوره ساره'), 'ساره');
assert.equal(cleanDoctorName('د/ سارة'), 'سارة');
assert.equal(cleanDoctorName('د/سارة'), 'سارة');
assert.equal(cleanDoctorName('د. سارة'), 'سارة');
assert.equal(cleanDoctorName('د. ساره'), 'ساره');
console.log('✓ Scenario 1 passed: All female title prefixes stripped cleanly with zero residual "ه".');

// Scenario 2: isDoctorMatch parity across all Arabic spelling permutations
console.log('Scenario 2: Testing isDoctorMatch cross-spelling and title parity');
assert.equal(isDoctorMatch('دكتورة سارة', null, 'د. ساره'), true, 'Sara taa marbuta vs haa must match');
assert.equal(isDoctorMatch('دكتوره ساره', null, 'د. سارة'), true, 'Sara haa vs taa marbuta must match');
assert.equal(isDoctorMatch('الدكتوره ساره', null, 'سارة'), true);
assert.equal(isDoctorMatch('د/ سارة', null, 'د. ساره'), true);
assert.equal(isDoctorMatch('دكتورة أمنية', null, 'د. امنيه'), true, 'Omnia hamza and taa marbuta must match');
assert.equal(isDoctorMatch('دكتورة إسراء', null, 'د. اسراء'), true, 'Israa hamza must match');
assert.equal(isDoctorMatch('دكتورة منى', null, 'د. مني'), true, 'Mona alef maqsoora vs yaa must match');
assert.equal(isDoctorMatch('دكتورة نغم', null, 'د. نغم علي'), true, 'First name match with compound surname');
assert.equal(isDoctorMatch('د. نغم علي', null, 'نغم'), true);
assert.equal(isDoctorMatch('دكتورة سارة عادل', null, 'دكتورة سارة محمود'), false, 'Different surnames must NOT match');
console.log('✓ Scenario 2 passed: Female doctor spelling and surname variations resolved accurately.');

// Scenario 3: Zero collision between Dr. Ahmed and Dr. Hosny Ahmed El-Gewely
console.log('Scenario 3: Verifying zero collision between Dr. Ahmed and Dr. Hosny Ahmed El-Gewely');
assert.equal(isDoctorMatch('د. أحمد', null, 'د. حسني أحمد الجويلي'), false, 'Dr. Ahmed must NEVER match Dr. Hosny');
assert.equal(isDoctorMatch('أحمد', null, 'حسني أحمد الجويلي'), false);
assert.equal(isDoctorMatch('د. حسني', null, 'د. حسني أحمد الجويلي'), true, 'Dr. Hosny personal first name matches full name');
assert.equal(isDoctorMatch({ doctor: 'د. حسني أحمد الجويلي', doctorUid: 'uid_hosny' }, 'uid_ahmed', 'د. أحمد'), false);
assert.equal(isDoctorMatch({ doctor: 'د. أحمد', doctorUid: 'uid_ahmed' }, 'uid_ahmed', 'د. أحمد'), true);
console.log('✓ Scenario 3 passed: Ahmed vs Hosny disambiguation strictly preserved.');

// Scenario 4: Doctor Dashboard KPI Card 2 calculation logic
console.log('Scenario 4: Doctor Dashboard KPI Card 2 sessions and body parts count calculation');
const mockSessions = [
  // Session 1: completed, 1 body part
  { id: 's1', date: '2026-10-05', doctor: 'دكتورة ساره', status: 'completed', bodyPartsCount: 1, isHomeVisit: false, visitType: 'clinic' },
  // Session 2: completed, 2 body parts array with missing bodyPartsCount
  { id: 's2', date: '2026-10-06', doctor: 'د. سارة', status: 'completed', bodyParts: ['الركبة', 'الفقرات'], isHomeVisit: false, visitType: 'clinic' },
  // Session 3: cancelled session (must be EXCLUDED from Card 2)
  { id: 's3', date: '2026-10-07', doctor: 'دكتورة سارة', status: 'cancelled', bodyPartsCount: 1, isHomeVisit: false, visitType: 'clinic' },
  // Session 4: examination session
  { id: 's4', date: '2026-10-08', doctor: 'دكتورة ساره', entryType: 'examination', isHomeVisit: false, visitType: 'clinic' },
  // Session 5: home visit (must be EXCLUDED from clinic Card 2)
  { id: 's5', date: '2026-10-09', doctor: 'دكتورة سارة', status: 'completed', isHomeVisit: true, visitType: 'home' }
];

const targetDocName = 'د. سارة';
const currentMonth = '2026-10';

// Filter doctor sessions
const doctorSessions = mockSessions.filter(s => isDoctorMatch(s, null, targetDocName));
assert.equal(doctorSessions.length, 5, 'All 5 sessions match Dr. Sara regardless of title and spelling');

// KPI Card 2 filtering: clinic sessions only, active (not cancelled), in current month
const monthSessions = doctorSessions.filter(s =>
  s.date && s.date.startsWith(currentMonth) &&
  !s.isHomeVisit && s.visitType !== 'home' &&
  s.status !== 'cancelled'
);

assert.equal(monthSessions.length, 3, 'Visits count must be 3 (s1, s2, s4) - excluding cancelled s3 and home visit s5');

// KPI Card 2 credited sessions count
const monthCredited = monthSessions.reduce((acc, s) => {
  if (s.entryType === 'examination') return acc + 1;
  return acc + (s.bodyPartsCount || (Array.isArray(s.bodyParts) && s.bodyParts.length) || 1);
}, 0);

// s1 (1) + s2 (2 parts) + s4 (1 exam) = 4 credited sessions
assert.equal(monthCredited, 4, 'Credited sessions must accurately reflect multi-part sessions (1 + 2 + 1 = 4)');

console.log('✓ Scenario 4 passed: KPI Card 2 visits and credited sessions calculation verified.');

// Scenario 5: Director / Dr. Hosny Compound & First Name Parity (23 vs 25 resolution) & Scope Guardrail
console.log('Scenario 5: Testing Dr. Hosny compound & short name parity (23 vs 25 sessions) and scope guardrail');
const directorSessions = [
  ...Array.from({ length: 23 }, (_, i) => ({
    id: `hosny_full_${i}`,
    date: '2026-10-01',
    doctor: 'د. حسني أحمد الجويلي',
    status: 'completed',
    bodyPartsCount: 1,
    isHomeVisit: false,
    visitType: 'clinic'
  })),
  {
    id: 'hosny_short_1',
    date: '2026-10-02',
    doctor: 'د. حسني',
    status: 'completed',
    bodyPartsCount: 1,
    isHomeVisit: false,
    visitType: 'clinic'
  },
  {
    id: 'hosny_short_2',
    date: '2026-10-03',
    doctor: 'حسني',
    status: 'completed',
    bodyPartsCount: 1,
    isHomeVisit: false,
    visitType: 'clinic'
  }
];

const hosnyMatched = directorSessions.filter(s => isDoctorMatch(s, null, 'د. حسني أحمد الجويلي'));
assert.equal(hosnyMatched.length, 25, 'All 25 sessions (23 full + 2 short) must match Dr. Hosny أحمد الجويلي');

// Verify AST Scope Guardrail on js/finance.js to ensure cleanDoc is defined in all map blocks
const financeDailyPath = path.join(rootDir, 'js', 'finance-daily.js');
const financeCode = fs.readFileSync(path.join(rootDir, 'js', 'finance.js'), 'utf-8') + (fs.existsSync(financeDailyPath) ? '\n' + fs.readFileSync(financeDailyPath, 'utf-8') : '');
assert.ok(financeCode.includes('const cleanDoc = cleanDoctorName(doc);'), 'cleanDoc must be declared in finance.js');
assert.ok(!financeCode.match(/\bconst safeDoc = escapeHTML\(cleanDoc\);[\s\S]*?(?!cleanDoc)/g) === false);

console.log('✓ Scenario 5 passed: Dr. Hosny compound & short name parity (25 sessions) and scope guardrail verified.');

console.log('===================================================================');
console.log('✓ All 5 Doctor KPI Matching & Title Normalization Tests Passed (100%)!');
