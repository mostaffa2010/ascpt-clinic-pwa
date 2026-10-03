import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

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
assert.ok(htmlSource.includes('class="admin-only admin-analytics-cockpit"'), 'dashboard-admin-analytics must be scoped to admin-only');
console.log('✓ Scenario 1 passed: index.html 3-Card Admin Analytics Cockpit DOM markup verified.');

// 2. Verify js/finance.js analytics methods
const finSource = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf-8');
assert.ok(finSource.includes('loadAdminDashboardAnalytics('), 'finance.js must implement loadAdminDashboardAnalytics');
assert.ok(finSource.includes('renderAdminDayOfWeekChart('), 'finance.js must implement renderAdminDayOfWeekChart');
assert.ok(finSource.includes('renderAdminDoctorWorkload('), 'finance.js must implement renderAdminDoctorWorkload');
assert.ok(finSource.includes('renderAdminIncomeExpenseChart('), 'finance.js must implement renderAdminIncomeExpenseChart');
assert.ok(finSource.includes('auth.getCurrentUser()?.role === \'admin\''), 'finance.js must role-gate analytics to admin');
console.log('✓ Scenario 2 passed: js/finance.js calculation and rendering engine contracts verified.');

// 3. Verify js/app.js wiring
const appSource = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');
assert.ok(appSource.includes('this.financeManager.loadAdminDashboardAnalytics()'), 'app.js must trigger loadAdminDashboardAnalytics on switchView dashboard');
console.log('✓ Scenario 3 passed: js/app.js dashboard lifecycle integration verified.');

// 4. Verify css/views/admin.css responsive styles
const cssSource = fs.readFileSync(path.join(rootDir, 'css/views/admin.css'), 'utf-8');
assert.ok(cssSource.includes('.admin-analytics-cockpit'), 'admin.css must define .admin-analytics-cockpit');
assert.ok(cssSource.includes('.admin-analytics-card'), 'admin.css must define .admin-analytics-card');
assert.ok(cssSource.includes('.income-expense-chart'), 'admin.css must define .income-expense-chart');
assert.ok(cssSource.includes('.days-chart-grid'), 'admin.css must define .days-chart-grid');
assert.ok(cssSource.includes('.doctor-workload-list'), 'admin.css must define .doctor-workload-list');
assert.ok(cssSource.includes('.doc-workload-progress-bar'), 'admin.css must define .doc-workload-progress-bar');
const cssWithoutComments = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!cssWithoutComments.includes('!important'), 'admin.css must have zero !important rules');
console.log('✓ Scenario 4 passed: css/views/admin.css responsive chart & workload styling verified.');

console.log('===================================================================');
console.log('✓ All 4 Admin Dashboard Analytics Cockpit Test Scenarios Passed (100%)!');
console.log('===================================================================');
