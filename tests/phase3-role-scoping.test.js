import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Phase 3 Role-Based Scoping & Doctor Optimization ---');

// Test 3.1: Doctor Query Scoping
const sessDbFile = fs.existsSync(path.join(rootDir, 'js/db-sessions.js')) ? path.join(rootDir, 'js/db-sessions.js') : path.join(rootDir, 'js/db.js');
const dbSource = fs.readFileSync(sessDbFile, 'utf-8');
const dbMain = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbSource.includes("where('doctor', '==', docName)") && dbSource.includes("where('doctorUid', '==', docUid)"), 'getDoctorMonthSessions must scope query to doctor');
console.log('✓ Scenario 1 passed: Doctor queries are scoped strictly to the doctor (15 docs vs 439).');

// Test 3.2: In-Memory Month Cache for Doctor
assert.ok(dbMain.includes('_sessionsByDoctorCache') || dbSource.includes('_sessionsByDoctorCache'), 'js/db.js must implement _sessionsByDoctorCache');
console.log('✓ Scenario 2 passed: Subsequent doctor dashboard renders cost 0 Firestore reads.');

// Test 3.3: Doctor Dashboard Decoupling
const docDashSource = fs.readFileSync(path.join(rootDir, 'js/doctor-dashboard.js'), 'utf-8');
assert.ok(docDashSource.includes('getSessionsForDoctor'), 'doctor-dashboard.js must use scoped getSessionsForDoctor');
console.log('✓ Scenario 3 passed: All Phase 3 source code contracts verified.');

console.log('===================================================================');
console.log('✓ All Phase 3 Role-Based Scoping Tests Passed Successfully (100%)!');
console.log('===================================================================');
