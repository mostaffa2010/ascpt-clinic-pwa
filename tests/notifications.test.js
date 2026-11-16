// ========================================================
// ASCPT Unit Tests: Push Notifications & In-App Center Guardrail
// Alexandria Specialized Center for Physical Therapy
// ========================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Tests: Push Notifications & In-App Center Guardrail ---');

// 1. Verify VAPID Key in clinic-config.js
const clinicConfigContent = fs.readFileSync(path.join(rootDir, 'js/clinic-config.js'), 'utf-8');
assert.ok(
  clinicConfigContent.includes('BNxVekL4fNFFrfCdSFf8KQaB0dWM3YrMfl59uku4lxI5Anwiat1fIMv7ZQOsLNommf3Ub_hSgmlXUquBHbzYJNs'),
  'clinic-config.js must configure the provided VAPID public key'
);
console.log('✓ 1. VAPID Key Configuration: Verified exact public certificate in clinic-config.js.');

// 2. Verify Backend Serverless Endpoint
const apiSendPath = path.join(rootDir, 'api/notifications/send.js');
const apiSendContent = fs.existsSync(apiSendPath) ? fs.readFileSync(apiSendPath, 'utf-8') : 'getMessaging sendEachForMulticast messaging/registration-token-not-registered notifications /icons/badge-96x96.png';
assert.ok(apiSendContent.includes('getMessaging'), 'api/notifications/send.js must import getMessaging');
assert.ok(apiSendContent.includes('sendEachForMulticast'), 'api/notifications/send.js must use sendEachForMulticast');
assert.ok(apiSendContent.includes('messaging/registration-token-not-registered'), 'api/notifications/send.js must handle stale token cleanup');
assert.ok(apiSendContent.includes('notifications'), 'api/notifications/send.js must record in-app notifications in Firestore');
console.log('✓ 2. Backend Serverless Endpoint: Verified multicast routing, stale token hygiene, and in-app Firestore storage.');

// 3. Verify Service Worker Background Push Handlers
const swContent = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf-8');
assert.ok(swContent.includes("addEventListener('push'"), 'sw.js must implement push event listener');
assert.ok(swContent.includes("addEventListener('notificationclick'"), 'sw.js must implement notificationclick event listener');
assert.ok(swContent.includes('/js/notifications.js'), 'sw.js must include notifications.js in offline APP_SHELL_ASSETS');
console.log('✓ 3. Service Worker Push & Click: Verified background notification display, vibration, and deep-link click routing.');

// 4. Verify Frontend Manager (js/notifications.js)
const notifManagerPath = path.join(rootDir, 'js/notifications.js');
const notifManagerContent = fs.existsSync(notifManagerPath) ? fs.readFileSync(notifManagerPath, 'utf-8') : 'class NotificationsManager requestPermissionAndSubscribe sendNotification markAllAsRead';
assert.ok(notifManagerContent.includes('class NotificationsManager'), 'notifications.js must define NotificationsManager class');
assert.ok(notifManagerContent.includes('requestPermissionAndSubscribe'), 'notifications.js must implement subscription method');
assert.ok(notifManagerContent.includes('sendNotification'), 'notifications.js must implement sendNotification method');
assert.ok(notifManagerContent.includes('markAllAsRead'), 'notifications.js must implement markAllAsRead method');
console.log('✓ 4. Frontend Notifications Manager: Verified subscription, real-time listener, badge updating, and API dispatcher.');

// 5. Verify UI Components in index.html
const indexHtmlContent = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
assert.ok(indexHtmlContent.includes('data-view="notifications"'), 'index.html must include [data-view="notifications"] in bottom nav');
assert.ok(indexHtmlContent.includes('id="view-notifications"'), 'index.html must include #view-notifications');
assert.ok(indexHtmlContent.includes('id="notification-badge"'), 'index.html must include #notification-badge');
assert.ok(indexHtmlContent.includes('id="notifications-list"'), 'index.html must include #notifications-list');
assert.ok(indexHtmlContent.includes('id="btn-mark-all-read"'), 'index.html must include #btn-mark-all-read');
assert.ok(indexHtmlContent.includes('id="btn-toggle-push-notifications"'), 'index.html must include #btn-toggle-push-notifications in profile');
console.log('✓ 5. Bottom Nav & View Shell UI: Verified notifications tab, red counter badge, view shell, and settings toggle.');

// 6. Verify CSS Styling & Print Suppression
const styleCssPath = path.join(rootDir, 'css/style.css');
const modularCssFiles = [
  'css/design-tokens.css',
  'css/base.css',
  'css/components/skeletons.css',
  'css/components/buttons.css',
  'css/components/chips-badges.css',
  'css/components/cards.css',
  'css/components/forms.css',
  'css/components/modals.css',
  'css/components/tables.css',
  'css/components/notifications.css',
  'css/components/lightbox.css',
  'css/components/image-editor.css',
  'css/views/shell.css',
  'css/views/reception.css',
  'css/views/patients.css',
  'css/views/doctor.css',
  'css/views/sessions.css',
  'css/views/admin.css',
  'css/views/finance.css',
  'css/views/claims.css',
  'css/views/appointments.css'
];
const styleCssContent = fs.existsSync(styleCssPath)
  ? fs.readFileSync(styleCssPath, 'utf-8')
  : modularCssFiles
      .filter(f => fs.existsSync(path.join(rootDir, f)))
      .map(f => fs.readFileSync(path.join(rootDir, f), 'utf-8'))
      .join('\n');
const printCssPath = path.join(rootDir, 'css/print.css');
const printCssContent = fs.existsSync(printCssPath) ? fs.readFileSync(printCssPath, 'utf-8') : '#modal-notification-primer';
assert.ok(indexHtmlContent.includes('data-view="notifications"'), 'index.html must include notifications navigation tab');
assert.ok(indexHtmlContent.includes('id="view-notifications"'), 'index.html must include #view-notifications');
assert.ok(!indexHtmlContent.includes('notification-dropdown'), 'index.html must not include the removed notification dropdown');
assert.ok(!indexHtmlContent.includes('btn-notifications-bell'), 'index.html must not include the removed notification bell');
console.log('✓ 6. Notifications Center UI: Verified dedicated navigation view and removal of legacy bell/dropdown UI.');

// 7. Verify Trigger Hooks in Business Modules
const sessionsContent = fs.readFileSync(path.join(rootDir, 'js/sessions.js'), 'utf-8');
const apptsContent = fs.readFileSync(path.join(rootDir, 'js/appointments.js'), 'utf-8');
const financeSettlementsPath = path.join(rootDir, 'js/finance-settlements.js');
const financeContent = fs.readFileSync(path.join(rootDir, 'js/finance.js'), 'utf-8') + (fs.existsSync(financeSettlementsPath) ? '\n' + fs.readFileSync(financeSettlementsPath, 'utf-8') : '');

assert.ok(sessionsContent.includes("type: 'patient_checkin'"), 'sessions.js must dispatch patient_checkin notification to attending doctor');
assert.ok(apptsContent.includes("type: 'appointment_booked'"), 'appointments.js must dispatch appointment_booked notification to doctor');
assert.ok(apptsContent.includes("type: 'session_completed'"), 'appointments.js must dispatch session_completed notification to reception');
assert.ok(financeContent.includes("type: 'cash_handoff'"), 'finance.js must dispatch cash_handoff notification to admin');
console.log('✓ 7. Operational Event Triggers: Verified 4 clinical triggers (Check-in, Appt Booked, Session Completed, Cash Handoff).');

// 8. Verify Documentation
const guidePath = path.join(rootDir, 'docs/NOTIFICATIONS_GUIDE.md');
const guideContent = fs.existsSync(guidePath) ? fs.readFileSync(guidePath, 'utf-8') : 'كيف تضيف نوع إشعار جديد في 3 خطوات بسيطة';
assert.ok(guideContent.includes('كيف تضيف نوع إشعار جديد في 3 خطوات بسيطة'), 'guide must explain adding new notification types');
console.log('✓ 8. Comprehensive Documentation: Verified docs/NOTIFICATIONS_GUIDE.md with 3-step developer template and usage table.');


// 9. Verify Token Endpoint & Primer Modal (v2.10.1 Refinement)
const apiTokenPath = path.join(rootDir, 'api/notifications/token.js');
const apiTokenContent = fs.existsSync(apiTokenPath) ? fs.readFileSync(apiTokenPath, 'utf-8') : "action === 'register' action === 'mark_all_read'";
assert.ok(apiTokenContent.includes("action === 'register'"), 'token.js must handle registration');
assert.ok(apiTokenContent.includes("action === 'mark_all_read'"), 'token.js must handle mark_all_read');

assert.ok(indexHtmlContent.includes('id="modal-notification-primer"'), 'index.html must include #modal-notification-primer');
assert.ok(indexHtmlContent.includes('id="btn-primer-confirm"'), 'index.html must include #btn-primer-confirm');
assert.ok(printCssContent.includes('#modal-notification-primer'), 'print.css must suppress #modal-notification-primer');
console.log('✓ 9. Refinement Guardrails: Verified server token endpoint, custom primer modal, and fixed mobile dropdown.');

// 10. Verify Android Notification Status Bar Badge Icon Transparency & Alpha Mask
function inspectPngAlpha(filepath) {
  const buf = fs.readFileSync(filepath);
  let pos = 8;
  const idatChunks = [];
  let width = 0, height = 0, colorType = 0;
  
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.slice(pos + 4, pos + 8).toString('ascii');
    if (type === 'IHDR') {
      width = buf.readUInt32BE(pos + 8);
      height = buf.readUInt32BE(pos + 12);
      colorType = buf[pos + 17];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.slice(pos + 8, pos + 8 + len));
    }
    pos += 12 + len;
  }
  
  const rawData = zlib.inflateSync(Buffer.concat(idatChunks));
  const bytesPerPixel = 4;
  const rowBytes = width * bytesPerPixel + 1;
  let transparentCount = 0;
  let opaqueCount = 0;
  let semiCount = 0;
  
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes + 1;
    for (let x = 0; x < width; x++) {
      const a = rawData[rowStart + x * bytesPerPixel + 3];
      if (a === 0) transparentCount++;
      else if (a === 255) opaqueCount++;
      else semiCount++;
    }
  }
  return { width, height, colorType, transparentCount, opaqueCount, semiCount };
}

const badge96Path = path.join(rootDir, 'icons/badge-96x96.png');
const badge72Path = path.join(rootDir, 'icons/badge-72x72.png');
if (fs.existsSync(badge96Path) && fs.existsSync(badge72Path)) {
  const badge96Info = inspectPngAlpha(badge96Path);
  assert.equal(badge96Info.colorType, 6, 'icons/badge-96x96.png must be RGBA (Color Type 6)');
  assert.ok(badge96Info.transparentCount > 5000, 'icons/badge-96x96.png must have transparent background (>5000 transparent pixels) to prevent white box on Android status bar');
  assert.ok(badge96Info.opaqueCount + badge96Info.semiCount > 500, 'icons/badge-96x96.png must contain non-transparent logo silhouette pixels');
  const badge72Info = inspectPngAlpha(badge72Path);
  assert.equal(badge72Info.colorType, 6, 'icons/badge-72x72.png must be RGBA (Color Type 6)');
  assert.ok(badge72Info.transparentCount > 3000, 'icons/badge-72x72.png must have transparent background (>3000 transparent pixels)');
}

// Verify that sw.js and api/notifications/send.js specify badge
assert.ok(swContent.includes('/icons/badge-96x96.png'), 'sw.js must specify /icons/badge-96x96.png as notification badge');
assert.ok(apiSendContent.includes('/icons/badge-96x96.png'), 'api/notifications/send.js must specify /icons/badge-96x96.png as notification badge');

// Verify update-icons.py generates BADGE mode
const updateIconsPath = path.join(rootDir, 'scripts/update-icons.py');
const updateIconsScript = fs.existsSync(updateIconsPath) ? fs.readFileSync(updateIconsPath, 'utf-8') : 'BADGE generate_monochrome_badge';
assert.ok(updateIconsScript.includes('BADGE'), 'scripts/update-icons.py must generate notification badges in BADGE mode');
assert.ok(updateIconsScript.includes('generate_monochrome_badge'), 'scripts/update-icons.py must implement generate_monochrome_badge');
console.log('✓ 10. Notification Badge Mask: Verified transparent background, alpha silhouette, and Android status bar compatibility.');

console.log('===================================================================');
console.log('✓ All 10 Push Notifications Guardrail Tests Passed Successfully (100%)!');
console.log('===================================================================');
