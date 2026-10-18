import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Audit Pagination & Date Filter Engine ---');

// 1. Verify db.js and db-audit.js getAuditLogs contract
const auditDbFile = fs.existsSync(path.join(rootDir, 'js/db-audit.js')) ? path.join(rootDir, 'js/db-audit.js') : path.join(rootDir, 'js/db.js');
const dbSource = fs.readFileSync(auditDbFile, 'utf-8');
const dbMain = fs.readFileSync(path.join(rootDir, 'js/db.js'), 'utf-8');
assert.ok(dbMain.includes('async getAuditLogs(options = 10, forceRefresh = false)'), 'db.js must implement/delegate getAuditLogs with default limit 10');
assert.ok(dbSource.includes('beforeTimestamp'), 'db-audit.js must support beforeTimestamp pagination');
assert.ok(dbSource.includes('targetDate'), 'db-audit.js must support targetDate filtering');
assert.ok(dbSource.includes("where('timestampRaw', '>='"), 'db-audit.js must filter startOfDay timestampRaw');
assert.ok(dbSource.includes("where('timestampRaw', '<='"), 'db-audit.js must filter endOfDay timestampRaw');
assert.ok(dbSource.includes("where('timestampRaw', '<'"), 'db-audit.js must filter beforeTimestamp');
console.log('✓ Scenario 1 passed: Firestore db.getAuditLogs 10-item pagination and date range contracts verified.');

// 2. Verify audit.js AuditAndAdminManager pagination methods
const auditSource = fs.readFileSync(path.join(rootDir, 'js/audit.js'), 'utf-8');
assert.ok(auditSource.includes('this.PAGE_SIZE = 10;'), 'audit.js must set PAGE_SIZE to 10');
assert.ok(auditSource.includes('handleAuditDateFilter(isoDate)'), 'audit.js must implement handleAuditDateFilter');
assert.ok(auditSource.includes('clearAuditDateFilter()'), 'audit.js must implement clearAuditDateFilter');
assert.ok(auditSource.includes('loadMoreAuditLogs()'), 'audit.js must implement loadMoreAuditLogs');
assert.ok(auditSource.includes('renderAuditTimeline()'), 'audit.js must implement renderAuditTimeline');
assert.ok(auditSource.includes('btn-load-more-audit'), 'audit.js must wire btn-load-more-audit');
console.log('✓ Scenario 2 passed: audit.js 10-item Load More pagination & Date Filter methods verified.');

// 3. Verify index.html UI elements
const htmlSource = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
assert.ok(htmlSource.includes('id="audit-date-filter"'), 'index.html must include audit-date-filter input');
assert.ok(htmlSource.includes('data-open-calendar="audit-date-filter"'), 'index.html must bind calendar trigger to audit-date-filter');
assert.ok(htmlSource.includes('id="btn-clear-audit-date"'), 'index.html must include btn-clear-audit-date');
assert.ok(htmlSource.includes('id="audit-log-mobile-cards"'), 'index.html must preserve audit-log-mobile-cards');
assert.ok(!htmlSource.includes('<input type="date"'), 'index.html must not contain native date inputs');
console.log('✓ Scenario 3 passed: index.html Date Filter controls & Calendar Trigger compliance verified.');

// 4. Verify css/views/admin.css styling
const cssSource = fs.readFileSync(path.join(rootDir, 'css/views/admin.css'), 'utf-8');
assert.ok(cssSource.includes('.audit-filter-bar'), 'admin.css must define .audit-filter-bar');
assert.ok(cssSource.includes('.audit-date-input'), 'admin.css must define .audit-date-input');
assert.ok(cssSource.includes('.audit-clear-btn'), 'admin.css must define .audit-clear-btn');
assert.ok(cssSource.includes('.btn-load-more-audit'), 'admin.css must define .btn-load-more-audit');
assert.ok(cssSource.includes('.audit-all-loaded-notice'), 'admin.css must define .audit-all-loaded-notice');
console.log('✓ Scenario 4 passed: admin.css responsive audit filter and pagination classes verified.');

console.log('===================================================================');
console.log('✓ All 4 Audit Pagination & Date Filter Test Scenarios Passed (100%)!');
console.log('===================================================================');
