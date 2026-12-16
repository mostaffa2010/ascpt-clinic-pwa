import assert from 'node:assert/strict';
import { onRequestGet } from '../functions/api/health.js';

const privateKey = 'fake-private-key-for-test-only';
const env = {
  FIREBASE_PROJECT_ID: 'fake-project',
  FIREBASE_CLIENT_EMAIL: 'fake@example.test',
  FIREBASE_PRIVATE_KEY: privateKey,
  GOOGLE_APPLICATION_CREDENTIALS: '/fake/path',
  unrelated: 'must-not-be-listed'
};
const response = await onRequestGet({ env });
const responseText = await response.text();
const result = JSON.parse(responseText);

assert.equal(response.status, 200);
assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
assert.equal(response.headers.get('cache-control'), 'no-store');
assert.deepEqual(result, {
  ok: true,
  envKeys: [
    'FIREBASE_PROJECT_ID',
    'FIREBASE_CLIENT_EMAIL',
    'FIREBASE_PRIVATE_KEY',
    'GOOGLE_APPLICATION_CREDENTIALS'
  ],
  hasFirebaseProjectId: true,
  hasFirebaseClientEmail: true,
  hasFirebasePrivateKey: true,
  privateKeyLen: privateKey.length,
  runtime: typeof process !== 'undefined' ? 'node-ish' : 'worker'
});
assert.equal(responseText.includes(privateKey), false);
assert.equal(responseText.includes('fake-project'), false);
assert.equal(responseText.includes('fake@example.test'), false);
assert.equal(responseText.includes('/fake/path'), false);

const emptyResponse = await onRequestGet({ env: {} });
const emptyResult = await emptyResponse.json();
assert.deepEqual(emptyResult, {
  ok: true,
  envKeys: [],
  hasFirebaseProjectId: false,
  hasFirebaseClientEmail: false,
  hasFirebasePrivateKey: false,
  privateKeyLen: 0,
  runtime: typeof process !== 'undefined' ? 'node-ish' : 'worker'
});

console.log('  ✓ health endpoint reports only matching env names and safe metadata');

const blankEnv = {
  FIREBASE_PROJECT_ID: '',
  FIREBASE_CLIENT_EMAIL: '',
  FIREBASE_PRIVATE_KEY: ''
};
const blankResponse = await onRequestGet({ env: blankEnv });
const blankResult = await blankResponse.json();
assert.deepEqual(blankResult.envKeys, Object.keys(blankEnv));
assert.equal(blankResult.hasFirebaseProjectId, false);
assert.equal(blankResult.hasFirebaseClientEmail, false);
assert.equal(blankResult.hasFirebasePrivateKey, false);
assert.equal(blankResult.privateKeyLen, 0);
