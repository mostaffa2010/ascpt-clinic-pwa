import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDoctorMatch } from '../js/utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.join(__dirname, '..');

console.log('--- Running ASCPT Tests: Doctor UID Attribution Guard ---');

// A populated UID is authoritative: matching names must never override a UID mismatch.
assert.equal(
  isDoctorMatch(
    { doctor: 'د. أحمد علي', doctorUid: 'uid_ahmed_ali' },
    'uid_ahmed_other',
    'د. أحمد علي'
  ),
  false,
  'A conflicting doctorUid must never fall back to a matching doctor name'
);

assert.equal(
  isDoctorMatch(
    { doctor: 'د. أحمد علي', doctorUid: 'uid_ahmed_ali' },
    'uid_ahmed_ali',
    'د. شخص آخر'
  ),
  true,
  'A matching doctorUid must remain authoritative even if the display name differs'
);

// Legacy sessions without doctorUid must keep the existing name-based fallback.
assert.equal(
  isDoctorMatch(
    { doctor: 'د. حسني' },
    'uid_hosny',
    'د. حسني أحمد الجويلي'
  ),
  true,
  'Historical sessions without doctorUid must remain discoverable by name'
);

assert.equal(
  isDoctorMatch(
    { doctor: 'دكتورة ساره' },
    'uid_sara',
    'د. سارة'
  ),
  true,
  'Historical Arabic spelling/title variants must remain compatible'
);

// Source-code guardrails for the full doctor query path.
const sessDbFile = fs.existsSync(path.join(rootDir, 'js/db-sessions.js')) ? path.join(rootDir, 'js/db-sessions.js') : path.join(rootDir, 'js', 'db.js');
const dbSource = fs.readFileSync(sessDbFile, 'utf-8');
assert.ok(
  dbSource.includes('list = list.filter(s => isDoctorMatch(s, docUid, docName));'),
  'getSessionsForDoctor must re-filter all name-variant query results with doctor attribution rules'
);

const sessionsSource = fs.readFileSync(path.join(rootDir, 'js', 'sessions.js'), 'utf-8');
assert.ok(
  sessionsSource.includes('if (!doctorUid)'),
  'New sessions must refuse to save without an authoritative doctorUid'
);

console.log('✓ UID mismatch can no longer be overridden by name matching.');
console.log('✓ Historical sessions without doctorUid keep the legacy fallback.');
console.log('✓ New sessions require doctorUid.');
console.log('==============================================================');
