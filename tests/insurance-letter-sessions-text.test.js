import assert from 'node:assert/strict';
import {
  buildInsuranceLetterSessionsText,
  resolveInsuranceLetterSessionsText,
  getInsuranceLetterBodyParts
} from '../js/utils.js';

console.log('--- Running ASCPT Unit Tests: Insurance Letter Sessions Sentence ---');

const male = { gender: 'male', clinicalSheet: { bodyParts: ['الظهر', 'الرقبة'] } };
const female = { gender: 'female', clinicalSheet: { bodyParts: ['الركبة'] } };

console.log('Scenario 1: default sentence, gender verb, organs from the case');
assert.equal(buildInsuranceLetterSessionsText(male), 'ويحتاج إلى 12 جلسة علاج طبيعي على الظهر والرقبة');
assert.equal(buildInsuranceLetterSessionsText(female), 'وتحتاج إلى 12 جلسة علاج طبيعي على الركبة');
assert.equal(buildInsuranceLetterSessionsText({ gender: 'male', bodyParts: ['أ', 'ب', 'ج'] }), 'ويحتاج إلى 12 جلسة علاج طبيعي على أ، ب وج');
assert.equal(buildInsuranceLetterSessionsText({ gender: 'female', affectedArea: 'الكتف، الرقبة' }), 'وتحتاج إلى 12 جلسة علاج طبيعي على الكتف والرقبة');

console.log('Scenario 2: unknown gender and no organs stay sensible');
assert.equal(buildInsuranceLetterSessionsText({}), 'ويحتاج/وتحتاج إلى 12 جلسة علاج طبيعي');
assert.deepEqual(getInsuranceLetterBodyParts(null), []);

console.log('Scenario 3: clinical sheet organs win over the old patient field');
assert.deepEqual(getInsuranceLetterBodyParts({ bodyParts: ['قديم'], clinicalSheet: { bodyParts: ['جديد'] } }), ['جديد']);

console.log('Scenario 4: saved customised sentence is restored per case, default otherwise');
const def = buildInsuranceLetterSessionsText(male);
assert.equal(resolveInsuranceLetterSessionsText(def, []), def);
assert.equal(resolveInsuranceLetterSessionsText(def, [{ sessionsText: 'قديم بلا علامة', createdAt: '2026-01-01' }]), def);
assert.equal(resolveInsuranceLetterSessionsText(def, [
  { sessionsText: 'نصي الخاص', sessionsTextCustomized: true, createdAt: '2026-02-01' },
  { sessionsText: 'أقدم', sessionsTextCustomized: true, createdAt: '2026-01-01' }
]), 'نصي الخاص');
assert.equal(resolveInsuranceLetterSessionsText(def, [
  { sessionsText: def, sessionsTextCustomized: false, createdAt: '2026-03-01' },
  { sessionsText: 'نصي الخاص', sessionsTextCustomized: true, createdAt: '2026-02-01' }
]), def, 'a later letter printed with the default goes back to the default');

console.log('Insurance letter sessions sentence tests passed.');
