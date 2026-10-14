import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dashboardCode = fs.readFileSync(
  path.join(__dirname, '..', 'js', 'doctor-dashboard.js'),
  'utf-8'
);

console.log('--- Running ASCPT Test: Doctor today session body-parts display ---');

const renderStart = dashboardCode.indexOf('  renderTodayTable(sessionsList) {');
assert.ok(renderStart >= 0, 'renderTodayTable must exist');

const renderEnd = dashboardCode.indexOf('  // ================= 1.أ.', renderStart);
assert.ok(renderEnd > renderStart, 'renderTodayTable boundary must be detectable');

const renderCode = dashboardCode.slice(renderStart, renderEnd);
const sessionPartsIndex = renderCode.indexOf('if (Array.isArray(s.bodyParts) && s.bodyParts.length > 0)');
const patientPartsIndex = renderCode.indexOf('bodyPartsList = this.app.patientsManager?.getPatientBodyParts(patientObj) || []');

assert.ok(sessionPartsIndex >= 0, 'Today cards must read session-level bodyParts');
assert.ok(patientPartsIndex >= 0, 'Today cards must retain patient body-parts fallback');
assert.ok(
  sessionPartsIndex < patientPartsIndex,
  'Today cards must prioritize session bodyParts before patient-level body parts'
);

console.log('✓ Doctor today session body-parts display contract passed.');
