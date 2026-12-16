// =========================================================================
// ASCPT Clinic PWA — Startup Boot Screen Guardrail Tests (v1.1.38)
// The app must never show the dashboard with placeholder zeros while the
// first data batch is still on its way, must open at once on saved data when
// the device is offline, and must never hang on the boot screen either:
// 10s cap + retry, and a straight path to the login screen.
// =========================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Startup Boot Screen ---');

const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const appJs = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf-8');

// -------------------------------------------------------------------------
// 1. The boot screen is the first painted element, outside the app shell
// -------------------------------------------------------------------------
const bootElIndex = html.indexOf('<div id="ascpt-boot-screen"');
const appContainerIndex = html.indexOf('<div class="app-container">');
const bodyIndex = html.indexOf('<body>');

assert.ok(bodyIndex > -1, 'index.html must have a <body>');
assert.ok(bootElIndex > -1, 'index.html must contain #ascpt-boot-screen');
assert.ok(
  bootElIndex > bodyIndex && bootElIndex < appContainerIndex,
  'the boot screen must sit between <body> and .app-container so it paints before the app shell'
);

// -------------------------------------------------------------------------
// 2. Content: splash logo, thin progress indicator, status and retry
// -------------------------------------------------------------------------
const bootHtml = html.slice(bootElIndex, html.indexOf('</script>', bootElIndex));

assert.ok(
  bootHtml.includes('src="./icons/icon-192.png"') && bootHtml.includes('class="boot-screen-logo"'),
  'the boot screen must show the same splash logo the installed app already uses'
);
assert.ok(
  bootHtml.includes('class="boot-screen-track"') && bootHtml.includes('class="boot-screen-bar"'),
  'the boot screen must show a thin progress indicator'
);
assert.ok(
  bootHtml.includes('id="ascpt-boot-status"') && bootHtml.includes('جارٍ تحميل بيانات المركز'),
  'the boot screen must tell the user the clinic data is loading'
);
assert.ok(
  bootHtml.includes('id="ascpt-boot-error"') &&
  bootHtml.includes('id="ascpt-boot-error-text"') &&
  bootHtml.includes('id="ascpt-boot-retry"'),
  'the boot screen must offer a connection message and a retry button'
);
assert.ok(
  bootHtml.includes('role="status"') && bootHtml.includes('aria-live="polite"'),
  'the boot screen must be announced politely to screen readers'
);

// -------------------------------------------------------------------------
// 3. Controller contract used by js/app.js
// -------------------------------------------------------------------------
assert.ok(
  bootHtml.includes('window.ASCPT_BOOT = {') &&
  bootHtml.includes('ready: ready') &&
  bootHtml.includes('dismiss: dismiss') &&
  bootHtml.includes('show: show') &&
  bootHtml.includes('fail: showConnectionError'),
  'the boot controller must expose ready/dismiss/show/fail on window.ASCPT_BOOT'
);
assert.ok(
  /WATCHDOG_MS\s*=\s*10000;/.test(bootHtml),
  'the boot screen must cap the wait at 10 seconds instead of hanging forever'
);
assert.ok(
  bootHtml.includes('navigator.onLine === false'),
  'the controller must be able to tell that the device has no connection'
);
assert.ok(
  bootHtml.includes('window.location.reload()'),
  'the retry button must reload the app for a clean second attempt'
);
assert.ok(
  bootHtml.includes("localStorage.getItem('ascpt_has_session') === 'true'"),
  'the boot screen must only wait for data when there is a session to restore'
);
assert.ok(
  /if \(!hasSession\) \{\s*\n\s*dismiss\(\);/.test(bootHtml),
  'without a session the boot screen must step aside immediately so the login screen shows'
);

// -------------------------------------------------------------------------
// 4. Offline-first: saved data opens at once behind a clear bar
// -------------------------------------------------------------------------
assert.ok(
  bootHtml.includes("LAST_DATA_KEY = 'ascpt_boot_last_data_at'") &&
  /function rememberDataLoaded\(\)[\s\S]{0,160}localStorage\.setItem\(LAST_DATA_KEY/.test(bootHtml),
  'the controller must remember locally that this device has already loaded clinic data'
);
assert.ok(
  /function ready\(\) \{[\s\S]{0,200}rememberDataLoaded\(\);/.test(bootHtml),
  'reaching the data-ready state must record that this device holds saved data'
);

// Boot decision: offline + saved data => reveal now, never arm the watchdog.
const bootDecision = bootHtml.slice(bootHtml.indexOf('if (!hasSession) {'));
assert.ok(
  /else if \(isOffline\(\)\) \{[\s\S]{0,320}if \(readLastDataAt\(\)\) ready\(\);[\s\S]{0,120}else showConnectionError\(\);/.test(bootDecision),
  'offline with saved data must reveal the app immediately; offline with nothing saved must say so'
);
const offlineBranchStart = bootDecision.indexOf('else if (isOffline()) {');
const offlineBranch = bootDecision.slice(offlineBranchStart, bootDecision.indexOf('} else {', offlineBranchStart));
assert.ok(offlineBranch.length > 0, 'the boot decision must branch on the offline state');
assert.ok(
  !offlineBranch.includes('armWatchdog()'),
  'an offline device must not be made to wait for the 10s network timeout'
);

// Watchdog: saved data => open with the bar; no saved data => connection message.
const watchdogBody = bootHtml.slice(bootHtml.indexOf('function armWatchdog()'), bootHtml.indexOf('function hideOverlay()'));
assert.ok(
  /if \(readLastDataAt\(\)\) \{[\s\S]{0,300}showBar\(isOffline\(\) \? 'offline' : 'slow'\);[\s\S]{0,80}return;/.test(watchdogBody),
  'a slow connection on a device that has saved data must open on that data with the bar, not block'
);
assert.ok(
  /return;\s*\}\s*\n\s*showConnectionError\(\);/.test(watchdogBody),
  'the connection message must only follow the no-saved-data branch of the timeout'
);
assert.ok(
  /function showConnectionError\(\)[\s\S]{0,700}بياخد وقت أطول من المعتاد/.test(bootHtml),
  'the "taking longer than usual" wording belongs to the no-saved-data case only'
);
assert.ok(
  /function showConnectionError\(\)[\s\S]{0,400}مفيش بيانات محفوظة على الجهاز ده/.test(bootHtml),
  'a device with no network and no saved data must be told exactly that'
);

// Offline bar lifecycle
assert.ok(
  /function syncBar\(\) \{[\s\S]{0,220}if \(isOffline\(\)\) showBar\('offline'\);[\s\S]{0,80}else hideBar\(\);/.test(bootHtml),
  'the offline bar must follow the live connection state and disappear on reconnect'
);
assert.ok(
  bootHtml.includes("window.addEventListener('online', syncBar)") &&
  bootHtml.includes("window.addEventListener('offline', syncBar)"),
  'the offline bar must react to the online/offline events without touching sync logic'
);
assert.ok(
  /function dismiss\(\)[\s\S]{0,160}hideBar\(\);/.test(bootHtml),
  'the offline bar must never show behind the login screen'
);
assert.ok(
  !bootHtml.includes('onSnapshot') && !bootHtml.includes('firestore') && !bootHtml.includes('db.'),
  'the boot controller must not reach into Firestore or the data layer'
);

// Bar markup lives inside the app content, hidden by default
assert.ok(
  html.includes('id="offline-cache-bar"') && html.includes('id="offline-cache-bar-text"'),
  'index.html must contain the offline / stale-data bar'
);
const barTag = html.slice(html.indexOf('<div id="offline-cache-bar"'), html.indexOf('>', html.indexOf('<div id="offline-cache-bar"')));
assert.ok(barTag.includes('hidden'), 'the offline bar must start hidden');
assert.ok(barTag.includes('role="status"'), 'the offline bar must be announced to screen readers');
assert.ok(
  html.indexOf('id="offline-cache-bar"') > html.indexOf('<main class="main-content">') &&
  html.indexOf('id="offline-cache-bar"') < html.indexOf('<section id="view-dashboard"'),
  'the offline bar must sit at the top of the app content, above every view'
);

// -------------------------------------------------------------------------
// 5. js/app.js hand-off: ready after the first authenticated data pass only
// -------------------------------------------------------------------------
assert.ok(
  /await this\.refreshAll\(\);\s*\n\s*if \(user\) this\.finishBootScreen\(\);/.test(appJs),
  'js/app.js must hide the boot screen right after the first authenticated refreshAll() completes'
);
assert.ok(
  /else \{\s*\n\s*\/\/ لا يوجد مستخدم مسجل[\s\S]{0,200}ASCPT_BOOT\?\.dismiss\?\.\(\)/.test(appJs),
  'js/app.js must dismiss the boot screen when nobody is signed in (offline included)'
);
assert.ok(
  appJs.includes('window.ASCPT_BOOT?.show?.()'),
  'a manual sign-in must re-cover the first data load with the same boot screen'
);
assert.ok(
  /catch \(err\) \{\s*\n\s*\/\/ فشل الدخول[\s\S]{0,120}ASCPT_BOOT\?\.dismiss\?\.\(\)/.test(appJs),
  'a failed sign-in must drop the boot screen and show the login error'
);

const finishBootMatch = appJs.match(/finishBootScreen\(\) \{([\s\S]*?)\n  \}/);
assert.ok(finishBootMatch, 'js/app.js must define finishBootScreen()');
const finishBootBody = finishBootMatch[1];
assert.ok(
  finishBootBody.includes('ASCPT_BOOT?.ready?.()'),
  'finishBootScreen() must call ASCPT_BOOT.ready()'
);
[
  ['db.', 'a database call'],
  ['onSnapshot', 'a realtime listener'],
  ['firestore', 'a Firestore call'],
  ['localStorage', 'a cache write'],
  ['sessionStorage', 'a session write']
].forEach(([needle, label]) => {
  assert.ok(
    !finishBootBody.includes(needle),
    `finishBootScreen() must stay display-only, but it contains ${label} (${needle})`
  );
});

// -------------------------------------------------------------------------
// 6. Styles: hidden state, offline bar, stacking, print safety, no !important
// -------------------------------------------------------------------------
const bootStyleMatch = html.match(/<style>\s*\/\* =+\s*\n\s*Startup Boot Screen[\s\S]*?<\/style>/);
assert.ok(bootStyleMatch, 'index.html must carry the boot screen styles');
const bootCss = bootStyleMatch[0];

assert.ok(
  /#ascpt-boot-screen\.is-hidden \{[\s\S]*?visibility: hidden;/.test(bootCss),
  'the boot screen must disappear through .is-hidden (visibility + opacity)'
);
const zIndexMatch = bootCss.match(/z-index:\s*(\d+);/);
assert.ok(zIndexMatch, 'the boot screen must declare a z-index');
assert.ok(
  Number(zIndexMatch[1]) > 230,
  'the boot screen must stack above the app modals (modal-backdrop uses z-230)'
);
assert.ok(
  /\.offline-cache-bar\[hidden\] \{\s*display: none;/.test(bootCss),
  'the offline bar must be hidden through the hidden attribute'
);
assert.ok(
  /html\[data-theme="dark"\] \.offline-cache-bar/.test(bootCss),
  'the offline bar must have a dark-theme variant'
);
assert.ok(
  /@media print \{\s*#ascpt-boot-screen \{\s*display: none;/.test(bootCss),
  'the boot screen must never print'
);
assert.ok(
  !bootCss.includes('!important'),
  'the boot screen styles must not use !important'
);
assert.ok(
  bootCss.includes('prefers-reduced-motion'),
  'the progress animation must respect prefers-reduced-motion'
);

console.log('✓ 1. Boot screen is the first painted element and carries the splash logo + thin progress bar.');
console.log('✓ 2. Controller exposes ready/dismiss/show/fail with a 10s fallback and a retry.');
console.log('✓ 3. Offline devices open at once on saved data behind a clear bar; nothing saved shows a real message.');
console.log('✓ 4. js/app.js reveals the app only after the first authenticated data pass, and never blocks the login screen.');
console.log('✓ 5. Hand-off stays display-only: no data, listener or cache access.');
console.log('✓ All Startup Boot Screen assertions passed.');
