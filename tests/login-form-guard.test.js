// =========================================================================
// ASCPT Clinic PWA — Login Screen Trap Guardrail Tests (v1.1.39)
// The login modal is painted by CSS (body.not-authenticated) long before
// js/app.js binds its handlers. Clicking "تسجيل الدخول" in that window used to
// be a native form post that reloaded the whole app. These assertions keep the
// button disabled until the form is wired, keep a capture-phase submit guard in
// place until then, and keep the login logic itself untouched.
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = import.meta.url ? fileURLToPath(import.meta.url) : '';
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Login Screen Trap ---');

const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const appJs = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');

// -------------------------------------------------------------------------
// 1. The login button starts disabled and says why
// -------------------------------------------------------------------------
const btnMatch = html.match(/<button[^>]*id="btn-do-login"[^>]*>[\s\S]*?<\/button>/);
assert.ok(btnMatch, 'index.html must contain the #btn-do-login button');
const btnTag = btnMatch[0].slice(0, btnMatch[0].indexOf('>') + 1);
assert.ok(/\bdisabled\b/.test(btnTag), 'the login button must start disabled so a click cannot submit before the app is wired');
assert.ok(/aria-busy="true"/.test(btnTag), 'the disabled login button must announce that it is still preparing');
assert.ok(
  btnMatch[0].includes('جاري التجهيز'),
  'the disabled login button must say it is still preparing instead of looking broken'
);

// -------------------------------------------------------------------------
// 2. A capture-phase submit guard covers Enter and any other submit path
// -------------------------------------------------------------------------
assert.ok(
  html.includes("var form = document.getElementById('form-login');"),
  'index.html must carry the inline login submit guard'
);
const guardStart = html.indexOf('var form = document.getElementById(\'form-login\');');
const guardBlock = html.slice(guardStart, guardStart + 700);
assert.ok(
  guardBlock.includes("addEventListener('submit'") && guardBlock.includes(', true)'),
  'the guard must listen on submit in the capture phase'
);
assert.ok(
  guardBlock.includes('if (window.__ascptAuthReady) return;'),
  'the guard must step aside as soon as the app reports the form is wired'
);
assert.ok(
  guardBlock.includes('event.preventDefault()') && guardBlock.includes('event.stopImmediatePropagation()'),
  'the guard must cancel the native submit and stop it reaching the browser default'
);
assert.ok(
  html.indexOf("var form = document.getElementById('form-login');") < html.indexOf('<script type="module" src="js/app.js'),
  'the guard must run before the app module so it is armed as soon as the form exists'
);

// -------------------------------------------------------------------------
// 3. js/app.js lifts the guard exactly when it binds the form
// -------------------------------------------------------------------------
const bindStart = appJs.indexOf('bindModalsAndAuth() {');
assert.ok(bindStart > -1, 'js/app.js must keep bindModalsAndAuth()');
const bindBlock = appJs.slice(bindStart, bindStart + 1400);
assert.ok(
  bindBlock.includes('btnLogin.disabled = false;'),
  'binding the login form must enable the button'
);
assert.ok(
  bindBlock.includes("btnLogin.removeAttribute('aria-busy')"),
  'binding the login form must clear the preparing state'
);
assert.ok(
  bindBlock.includes("btnText.textContent = 'تسجيل الدخول'"),
  'binding the login form must restore the real button label'
);
assert.ok(
  bindBlock.includes('window.__ascptAuthReady = true;'),
  'binding the login form must release the inline submit guard'
);
assert.ok(
  !bindBlock.slice(0, bindBlock.indexOf('formLogin.addEventListener')).includes('await '),
  'enabling the button and attaching the handlers must happen in one synchronous step, with no await between'
);

// -------------------------------------------------------------------------
// 4. Login logic itself is untouched: one call, same guards
// -------------------------------------------------------------------------
const loginCalls = [...appJs.matchAll(/auth\.login\(/g)];
assert.equal(loginCalls.length, 1, 'js/app.js must still call auth.login exactly once');
assert.ok(
  appJs.includes("if (!email || !password) {"),
  'the login handler must keep its empty-field guard'
);
assert.ok(
  appJs.includes('btnText.textContent = \'جاري تسجيل الدخول...\''),
  'the login handler must keep its in-progress label'
);
assert.ok(
  appJs.includes("errMsg.textContent = err.message || 'فشل تسجيل الدخول، يرجى مراجعة البيانات.'"),
  'the login handler must keep its error reporting'
);

// -------------------------------------------------------------------------
// 5. The boot screen hand-off stays where it was (regression)
// -------------------------------------------------------------------------
assert.ok(
  /await this\.refreshAll\(\);\s*\n\s*if \(user\) this\.finishBootScreen\(\);/.test(appJs),
  'the boot screen must still be released only after the first authenticated data pass'
);

console.log('✓ 1. The login button starts disabled, labelled "جاري التجهيز...".');
console.log('✓ 2. A capture-phase submit guard blocks the native post until the form is wired.');
console.log('✓ 3. js/app.js enables the button and releases the guard in the same step that binds the form.');
console.log('✓ 4. Login logic is unchanged: one auth.login call, same guards and messages.');
console.log('✓ All Login Screen Trap assertions passed.');
