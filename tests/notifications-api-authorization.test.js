import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokenApi = fs.readFileSync(path.join(rootDir, 'api/notifications/token.js'), 'utf8');
const sendApi = fs.readFileSync(path.join(rootDir, 'api/notifications/send.js'), 'utf8');
const manager = fs.readFileSync(path.join(rootDir, 'js/notifications.js'), 'utf8');

assert.ok(tokenApi.includes('verifyIdToken'), 'Token API must verify Firebase ID tokens.');
assert.ok(tokenApi.includes("uid !== caller.uid"), 'Token API must prevent acting on another user UID.');
assert.ok(tokenApi.includes("role: caller.profile.role"), 'Token API must use the server-verified role.');
assert.ok(sendApi.includes('verifyIdToken'), 'Send API must verify Firebase ID tokens.');
assert.ok(sendApi.includes("type === 'admin_broadcast'"), 'Broadcast must have an explicit permission boundary.');
assert.ok(sendApi.includes("callerRole !== 'receptionist'"), 'Reception-only notification types must be restricted server-side.');
assert.ok(sendApi.includes("targetType.role !== 'receptionist'"), 'Session-completed notifications must target reception.');
assert.ok(sendApi.includes("targetType.role !== 'admin'"), 'Cash handoff notifications must target admin.');
assert.ok(manager.includes('firebaseAuth?.currentUser'), 'Frontend must obtain the authenticated Firebase user.');
assert.ok(manager.includes('getIdToken()'), 'Frontend must attach a Firebase ID token to server calls.');
assert.ok(manager.includes("'/api/notifications/send'"), 'Frontend must continue using the notification send endpoint.');

console.log('✓ Notification API authorization guardrails passed.');
