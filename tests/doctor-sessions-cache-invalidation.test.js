import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const sessDbFile = fs.existsSync(path.join(__dirname, '..', 'js', 'db-sessions.js')) ? path.join(__dirname, '..', 'js', 'db-sessions.js') : path.join(__dirname, '..', 'js', 'db.js');
const dbCode = fs.readFileSync(sessDbFile, 'utf-8');
const dbMain = fs.readFileSync(path.join(__dirname, '..', 'js', 'db.js'), 'utf-8');

console.log('--- Running ASCPT Test: IndexedDB cache invalidation API contract ---');

assert.ok(dbMain.includes('async remove(key)') || dbCode.includes('async remove(key)'), 'AsyncIdbCache must expose remove(key)');
assert.equal(
  ((dbMain + dbCode).match(/idbCache\.delete\s*\(/g) || []).length,
  0,
  'db.js must not call unsupported idbCache.delete()'
);
assert.ok(
  dbCode.includes('idbCache.remove("ascpt_doc_sessions_doc_"'),
  'Doctor-session cache invalidation must use idbCache.remove()'
);
assert.ok(
  dbCode.includes("idbCache.remove('ascpt_sessions_date_'"),
  'Session date cache invalidation must use idbCache.remove()'
);
assert.ok(
  dbCode.includes("idbCache.remove('ascpt_sessions_month_'"),
  'Session month cache invalidation must use idbCache.remove()'
);

console.log('✓ IndexedDB cache invalidation API contract passed.');
