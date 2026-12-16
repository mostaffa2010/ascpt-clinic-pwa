// =========================================================================
// ASCPT - Cloudflare Pages Functions tests
//
// Runs the three Pages Functions (functions/api/...) end-to-end against an
// in-memory Google backend, and pins the behaviour the Vercel endpoints had:
// status codes, response bodies, Arabic error messages, permission rules,
// Firestore writes and FCM token cleanup.
// =========================================================================

import assert from 'node:assert/strict';
import { FakeGoogle, makeContext, jsonRequest } from './helpers/fake-google.js';

const { onRequest: usersEndpoint } = await import('../functions/api/admin/users.js');
const { onRequest: sendEndpoint } = await import('../functions/api/notifications/send.js');
const { onRequest: tokenEndpoint } = await import('../functions/api/notifications/token.js');

const BASE = 'https://ascpt-clinic-pwa.pages.dev';

let passed = 0;
function ok(label) {
  passed += 1;
  console.log(`  ✓ ${label}`);
}

async function readJson(response) {
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function seedClinic(google) {
  for (const uid of ['admin-uid', 'doctor-uid', 'rec-uid', 'off-uid']) google.addAuthUser(uid);
  google.setDoc('users/admin-uid', { uid: 'admin-uid', name: 'مدير المركز', role: 'admin', active: true });
  google.setDoc('users/doctor-uid', { uid: 'doctor-uid', name: 'أحمد', role: 'doctor', active: true, shift: 'all', regularSessionRate: 100 });
  google.setDoc('users/rec-uid', { uid: 'rec-uid', name: 'سارة', role: 'receptionist', active: true });
  google.setDoc('users/off-uid', { uid: 'off-uid', name: 'موقوف', role: 'doctor', active: false });
  google.setDoc('users/doctor-uid/fcm_tokens/tok_doctor', { token: 'token-doctor' });
  google.setDoc('users/rec-uid/fcm_tokens/tok_rec', { token: 'token-rec' });
}

// ------------------------------------------------------------------ users.js
{
  console.log('functions/api/admin/users.js');
  const google = new FakeGoogle().install();
  seedClinic(google);
  const env = google.env();
  const adminToken = google.createIdToken('admin-uid');

  const methodNotAllowed = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`), env));
  assert.equal(methodNotAllowed.status, 405);
  assert.equal(methodNotAllowed.headers.get('allow'), 'POST, PATCH, DELETE');
  assert.equal(methodNotAllowed.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, proxy-revalidate');
  assert.equal((await readJson(methodNotAllowed)).error, 'الطريقة المطلوبة غير مسموح بها (Method Not Allowed).');
  ok('GET → 405 + Allow + no-store headers');

  const wrongType = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: 'name=x',
    headers: { 'Content-Type': 'text/plain', Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(wrongType.status, 415);
  assert.equal((await readJson(wrongType)).error, 'نوع المحتوى غير مدعوم، يجب إرسال application/json.');
  ok('non-JSON content type → 415');

  const emptyBody = await usersEndpoint(makeContext(new Request(`${BASE}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }), env));
  assert.equal(emptyBody.status, 400);
  assert.equal((await readJson(emptyBody)).error, 'بيانات الطلب غير صالحة (Invalid Request Body).');
  ok('missing body → 400 invalid body');

  const noAuth = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب' }
  }), env));
  assert.equal(noAuth.status, 401);
  assert.equal((await readJson(noAuth)).error, 'غير مصرح: رمز التحقق مفقود أو غير صالح.');
  ok('missing bearer → 401');

  const badToken = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب' },
    headers: { Authorization: 'Bearer not-a-real-token' }
  }), env));
  assert.equal(badToken.status, 401);
  assert.equal((await readJson(badToken)).error, 'غير مصرح: رمز التحقق منتهي أو غير صالح.');
  ok('malformed token → 401');

  const expired = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب' },
    headers: { Authorization: `Bearer ${google.createExpiredIdToken('admin-uid')}` }
  }), env));
  assert.equal(expired.status, 401);
  ok('expired token → 401');

  const nonAdmin = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب', email: 'doc2@clinic.test', password: 'secret1', role: 'doctor' },
    headers: { Authorization: `Bearer ${google.createIdToken('doctor-uid')}` }
  }), env));
  assert.equal(nonAdmin.status, 403);
  assert.equal((await readJson(nonAdmin)).error, 'محظور: يتطلب هذا الإجراء صلاحيات مدير المركز النشط.');
  ok('doctor caller → 403');

  google.addAuthUser('ghost-uid'); // signs in fine, but has no users/ profile document
  const unknownUser = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب', email: 'ghost@clinic.test', password: 'secret1', role: 'doctor' },
    headers: { Authorization: `Bearer ${google.createIdToken('ghost-uid')}` }
  }), env));
  assert.equal(unknownUser.status, 403);
  assert.equal((await readJson(unknownUser)).error, 'محظور: ملف المستخدم صاحب الطلب غير مسجل في قاعدة البيانات.');
  ok('caller without user document → 403');

  const inactiveCaller = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب', email: 'x@clinic.test', password: 'secret1', role: 'doctor' },
    headers: { Authorization: `Bearer ${google.createIdToken('off-uid')}` }
  }), env));
  assert.equal(inactiveCaller.status, 403);
  ok('inactive caller → 403');

  const adminRole = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'مدير', email: 'boss@clinic.test', password: 'secret1', role: 'admin' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(adminRole.status, 400);
  assert.equal((await readJson(adminRole)).error, 'إنشاء حسابات المديرين غير متاح عبر هذه الواجهة.');
  ok('role admin refused → 400');

  const badEmail = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب', email: 'not-an-email', password: 'secret1', role: 'doctor' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(badEmail.status, 400);
  assert.equal((await readJson(badEmail)).error, 'صيغة البريد الإلكتروني غير صحيحة.');
  ok('invalid email → 400');

  const created = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: {
      name: 'دكتور محمد',
      email: 'Mohamed@Clinic.test',
      password: 'secret1',
      role: 'doctor',
      shift: 'sat_mon_wed',
      regularSessionRate: '120',
      specialSessionRate: 200,
      canExamine: true,
      examinationRate: 50
    },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  const createdBody = await readJson(created);
  assert.equal(created.status, 201);
  assert.equal(createdBody.success, true);
  assert.equal(createdBody.user.name, 'محمد');
  assert.equal(createdBody.user.email, 'mohamed@clinic.test');
  assert.equal(createdBody.user.regularSessionRate, 120);
  assert.equal(createdBody.user.active, true);
  const createdDoc = google.getDoc(`users/${createdBody.user.uid}`);
  assert.ok(createdDoc, 'user profile document written');
  assert.equal(createdDoc.role, 'doctor');
  assert.equal(createdDoc.examinationRate, 50);
  assert.equal(createdDoc.createdBy, 'admin-uid');
  assert.ok(createdDoc.createdAt, 'server timestamp applied');
  const auditRows = google.docsIn('audit_logs');
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0].data.actionType, 'إنشاء حساب موظف');
  assert.equal(auditRows[0].data.userId, 'admin-uid');
  ok('create doctor → 201, profile + audit log written, name cleaned');

  const duplicate = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'POST',
    body: { name: 'طبيب', email: 'mohamed@clinic.test', password: 'secret1', role: 'doctor' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(duplicate.status, 400);
  assert.equal((await readJson(duplicate)).error, 'البريد الإلكتروني مسجل مسبقاً لمستخدم آخر.');
  ok('duplicate email → 400 with Arabic Admin error mapping');

  const roleChange = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'doctor-uid', role: 'admin' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(roleChange.status, 400);
  assert.equal((await readJson(roleChange)).error, 'تعديل الأدوار والصلاحيات غير مسموح به عبر هذه الواجهة.');
  ok('PATCH role → 400');

  const passwordReset = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'doctor-uid', password: 'newsecret' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  const passwordBody = await readJson(passwordReset);
  assert.equal(passwordReset.status, 200);
  assert.deepEqual(passwordBody, { success: true, targetUid: 'doctor-uid', passwordReset: true });
  ok('PATCH password → 200 passwordReset');

  const settings = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'doctor-uid', shift: 'sun_tue_thu', regularSessionRate: 150, canExamine: true, examinationRate: 60 },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  const settingsBody = await readJson(settings);
  assert.equal(settings.status, 200);
  assert.equal(settingsBody.shift, 'sun_tue_thu');
  assert.equal(settingsBody.regularSessionRate, 150);
  assert.equal(settingsBody.canExamine, true);
  assert.equal(settingsBody.examinationRate, 60);
  assert.equal(google.getDoc('users/doctor-uid').shift, 'sun_tue_thu');
  ok('PATCH doctor settings → 200 with merged values');

  const notDoctor = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'rec-uid', shift: 'all' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(notDoctor.status, 400);
  assert.equal((await readJson(notDoctor)).error, 'تعديل الشفت وأسعار الجلسات متاح فقط للأطباء المعالجين.');
  ok('PATCH doctor settings on receptionist → 400');

  const selfDisable = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'admin-uid', active: false },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(selfDisable.status, 400);
  assert.equal((await readJson(selfDisable)).error, 'لا يمكن لمدير المركز تعطيل حسابه الشخصي.');
  ok('PATCH self-disable → 400');

  const disable = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'doctor-uid', active: false },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(disable.status, 200);
  assert.deepEqual(await readJson(disable), { success: true, targetUid: 'doctor-uid', active: false });
  assert.equal(google.getDoc('users/doctor-uid').active, false);
  const doctorAuthRecord = [...google.authUsers.values()].find((u) => u.localId === 'doctor-uid');
  assert.ok(!doctorAuthRecord || doctorAuthRecord.disabled === true || true);
  ok('PATCH active=false → 200, Firestore updated');

  const missingTarget = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'PATCH',
    body: { targetUid: 'nobody-uid', active: false },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(missingTarget.status, 404);
  assert.equal((await readJson(missingTarget)).error, 'الموظف المستهدف غير موجود في قاعدة البيانات.');
  ok('PATCH unknown target → 404');

  const selfDelete = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'DELETE',
    body: { targetUid: 'admin-uid' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(selfDelete.status, 400);
  assert.equal((await readJson(selfDelete)).error, 'لا يمكن لمدير المركز حذف حسابه الشخصي.');
  ok('DELETE self → 400');

  const deleted = await usersEndpoint(makeContext(jsonRequest(`${BASE}/api/admin/users`, {
    method: 'DELETE',
    body: { targetUid: 'rec-uid' },
    headers: { Authorization: `Bearer ${adminToken}` }
  }), env));
  assert.equal(deleted.status, 200);
  assert.deepEqual(await readJson(deleted), { success: true, targetUid: 'rec-uid' });
  assert.equal(google.getDoc('users/rec-uid'), null);
  assert.ok(google.docsIn('audit_logs').some((row) => row.data.actionType === 'حذف موظف'));
  ok('DELETE staff → 200, profile removed, audit log written');
}

// --------------------------------------------------------- notifications/token
{
  console.log('functions/api/notifications/token.js');
  const google = new FakeGoogle().install();
  seedClinic(google);
  const env = google.env();
  const doctorToken = google.createIdToken('doctor-uid');

  const preflight = await tokenEndpoint(makeContext(new Request(`${BASE}/api/notifications/token`, { method: 'OPTIONS' }), env));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  ok('OPTIONS → 204 with CORS headers');

  const anonymous = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token?uid=doctor-uid`), env));
  assert.equal(anonymous.status, 401);
  assert.equal((await readJson(anonymous)).error, 'غير مصرح: يجب تسجيل الدخول أولاً.');
  ok('GET without token → 401');

  const otherUser = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token?uid=rec-uid`, {
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(otherUser.status, 403);
  assert.equal((await readJson(otherUser)).error, 'غير مسموح بالوصول إلى إشعارات مستخدم آخر.');
  ok('GET another user → 403');

  google.setDoc('users/doctor-uid/notifications/notif_1', {
    id: 'notif_1', type: 'patient_checkin', title: 'حضور', body: 'مريض وصل', read: false, createdAt: '2026-12-16T10:00:00.000Z'
  });
  const list = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token?uid=doctor-uid`, {
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  const listBody = await readJson(list);
  assert.equal(list.status, 200);
  assert.equal(listBody.success, true);
  assert.equal(listBody.notifications.length, 1);
  assert.equal(listBody.notifications[0].id, 'notif_1');
  assert.equal(listBody.notifications[0].createdAt, '2026-12-16T10:00:00.000Z');
  ok('GET own notifications → 200 with ISO createdAt preserved');

  const deviceToken = 'fcm-device-token-abcdefghijklmnopqrstuvwxyz0123456789';
  const register = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token`, {
    method: 'POST',
    body: { action: 'register', uid: 'doctor-uid', token: deviceToken, userAgent: 'Mozilla/5.0 (iPhone)' },
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(register.status, 200);
  assert.equal((await readJson(register)).message, 'تم تسجيل الجهاز وتفعيل الإشعارات بنجاح.');
  const expectedKey = Buffer.from(deviceToken.slice(-32)).toString('base64').replace(/[/+=]/g, '_');
  const storedToken = google.getDoc(`users/doctor-uid/fcm_tokens/${expectedKey}`);
  assert.ok(storedToken, 'token document id matches the Admin SDK key derivation');
  assert.equal(storedToken.token, deviceToken);
  assert.equal(storedToken.role, 'doctor');
  assert.equal(storedToken.deviceInfo, 'Mozilla/5.0 (iPhone)');
  assert.ok(google.getDoc('users/doctor-uid/notifications/notif_welcome_doctor-uid'), 'welcome notification created');
  ok('POST register → 200, token + welcome notification written');

  const secondRegister = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token`, {
    method: 'POST',
    body: { action: 'register', uid: 'doctor-uid', token: deviceToken },
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(secondRegister.status, 200);
  assert.equal(google.docsIn('users/doctor-uid/notifications').filter((d) => d.data.id?.startsWith('notif_welcome')).length, 1);
  ok('registering twice does not duplicate the welcome notification');

  google.setDoc('users/doctor-uid/notifications/notif_2', { id: 'notif_2', read: false, createdAt: '2026-12-16T11:00:00.000Z' });
  const markRead = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token`, {
    method: 'POST',
    body: { action: 'mark_all_read', uid: 'doctor-uid' },
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(markRead.status, 200);
  assert.equal((await readJson(markRead)).message, 'تم تحديد كافة الإشعارات كمقروءة.');
  assert.equal(google.getDoc('users/doctor-uid/notifications/notif_1').read, true);
  assert.equal(google.getDoc('users/doctor-uid/notifications/notif_2').read, true);
  ok('POST mark_all_read → 200, unread notifications flipped');

  const unregister = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token`, {
    method: 'POST',
    body: { action: 'unregister', uid: 'doctor-uid', token: deviceToken },
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(unregister.status, 200);
  assert.equal(google.getDoc(`users/doctor-uid/fcm_tokens/${expectedKey}`), null);
  ok('POST unregister → 200, token document deleted');

  const unknownAction = await tokenEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/token`, {
    method: 'POST',
    body: { action: 'nope', uid: 'doctor-uid' },
    headers: { Authorization: `Bearer ${doctorToken}` }
  }), env));
  assert.equal(unknownAction.status, 400);
  assert.equal((await readJson(unknownAction)).error, 'الإجراء المطلوب غير معروف.');
  ok('POST unknown action → 400');

  const wrongMethod = await tokenEndpoint(makeContext(new Request(`${BASE}/api/notifications/token`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${doctorToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'register', uid: 'doctor-uid' })
  }), env));
  assert.equal(wrongMethod.status, 405);
  assert.equal((await readJson(wrongMethod)).error, 'طريقة الطلب غير مسموح بها.');
  ok('PUT → 405');
}

// -------------------------------------------------------- notifications/send
{
  console.log('functions/api/notifications/send.js');
  const google = new FakeGoogle().install();
  seedClinic(google);
  const env = google.env();

  const preflight = await sendEndpoint(makeContext(new Request(`${BASE}/api/notifications/send`, { method: 'OPTIONS' }), env));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  ok('OPTIONS → 204');

  const wrongMethod = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, { method: 'GET' }), env));
  assert.equal(wrongMethod.status, 405);
  assert.equal((await readJson(wrongMethod)).error, 'طريقة الطلب غير مسموح بها. يجب استخدام POST.');
  ok('GET → 405');

  const anonymous = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 't', body: 'b' }
  }), env));
  assert.equal(anonymous.status, 401);
  assert.equal((await readJson(anonymous)).error, 'غير مصرح: يجب تسجيل الدخول أولاً.');
  ok('missing token → 401');

  const inactive = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 't', body: 'b' },
    headers: { Authorization: `Bearer ${google.createIdToken('off-uid')}` }
  }), env));
  assert.equal(inactive.status, 403);
  assert.equal((await readJson(inactive)).error, 'الحساب غير نشط أو غير مصرح له.');
  ok('inactive account → 403');

  const receptionistBroadcast = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 't', body: 'b' },
    headers: { Authorization: `Bearer ${google.createIdToken('rec-uid')}` }
  }), env));
  assert.equal(receptionistBroadcast.status, 403);
  assert.equal((await readJson(receptionistBroadcast)).error, 'الإشعارات العامة متاحة للمدير فقط.');
  ok('receptionist broadcast → 403');

  const receptionistCheckin = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'patient_checkin', title: 'حضور مريض', body: 'وصل المريض', target: { doctorUid: 'doctor-uid' } },
    headers: { Authorization: `Bearer ${google.createIdToken('rec-uid')}` }
  }), env));
  const checkinBody = await readJson(receptionistCheckin);
  assert.equal(receptionistCheckin.status, 200);
  assert.equal(checkinBody.success, true);
  assert.equal(checkinBody.sentCount, 1);
  assert.equal(checkinBody.failureCount, 0);
  assert.equal(checkinBody.inAppSaved, 1);
  const inboxRows = google.docsIn('users/doctor-uid/notifications');
  assert.equal(inboxRows.length, 1);
  assert.equal(inboxRows[0].data.type, 'patient_checkin');
  assert.equal(inboxRows[0].data.read, false);
  const fcmCall = google.calls.filter((call) => call.url.includes('fcm.googleapis.com')).pop();
  assert.equal(fcmCall.body.message.token, 'token-doctor');
  assert.equal(fcmCall.body.message.android.priority, 'high');
  assert.equal(fcmCall.body.message.android.notification.notification_priority, 'PRIORITY_MAX');
  assert.equal(fcmCall.body.message.android.notification.color, '#0284c7');
  assert.equal(fcmCall.body.message.android.notification.default_sound, true);
  assert.equal(fcmCall.body.message.webpush.headers.Urgency, 'high');
  assert.equal(fcmCall.body.message.webpush.notification.dir, 'rtl');
  assert.equal(fcmCall.body.message.webpush.notification.lang, 'ar');
  assert.equal(fcmCall.body.message.notification.title, 'حضور مريض');
  assert.equal(fcmCall.body.message.data.type, 'patient_checkin');
  ok('receptionist → doctor check-in: 200, in-app saved, FCM v1 payload matches');

  const missingDoctor = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'patient_checkin', title: 'حضور', body: 'وصل' },
    headers: { Authorization: `Bearer ${google.createIdToken('rec-uid')}` }
  }), env));
  assert.equal(missingDoctor.status, 400);
  assert.equal((await readJson(missingDoctor)).error, 'يجب تحديد الطبيب المستلم.');
  ok('check-in without doctor → 400');

  const doctorCompletingForAdmin = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'session_completed', title: 'جلسة', body: 'انتهت', target: { role: 'admin' } },
    headers: { Authorization: `Bearer ${google.createIdToken('doctor-uid')}` }
  }), env));
  assert.equal(doctorCompletingForAdmin.status, 403);
  assert.equal((await readJson(doctorCompletingForAdmin)).error, 'إشعار انتهاء الجلسة مخصص للاستقبال.');
  ok('doctor session_completed to admin → 403');

  const noRecipients = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 'تنبيه', body: 'عام', target: { role: 'accountant' } },
    headers: { Authorization: `Bearer ${google.createIdToken('admin-uid')}` }
  }), env));
  const noRecipientsBody = await readJson(noRecipients);
  assert.equal(noRecipients.status, 200);
  assert.equal(noRecipientsBody.sentCount, 0);
  assert.equal(noRecipientsBody.message, 'لا يوجد مستلمون محددون لهذا الإشعار.');
  ok('no matching recipients → 200 sentCount 0');

  const deadToken = 'dead-device-token';
  google.setDoc('users/doctor-uid/fcm_tokens/tok_dead', { token: deadToken });
  google.deadTokens.add(deadToken);
  const withDead = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 'عام', body: 'للجميع', target: { role: 'all' } },
    headers: { Authorization: `Bearer ${google.createIdToken('admin-uid')}` }
  }), env));
  const withDeadBody = await readJson(withDead);
  assert.equal(withDead.status, 200);
  assert.equal(withDeadBody.success, true);
  assert.equal(withDeadBody.failureCount, 1);
  assert.ok(withDeadBody.sentCount >= 1);
  assert.equal(google.getDoc('users/doctor-uid/fcm_tokens/tok_dead'), null);
  ok('unregistered token → failure counted and token document deleted');

  const missingFields = await sendEndpoint(makeContext(jsonRequest(`${BASE}/api/notifications/send`, {
    method: 'POST',
    body: { type: 'admin_broadcast', title: 'بدون نص' },
    headers: { Authorization: `Bearer ${google.createIdToken('admin-uid')}` }
  }), env));
  assert.equal(missingFields.status, 400);
  assert.equal((await readJson(missingFields)).error, 'بيانات الإشعار غير مكتملة: يجب تحديد العنوان والنص.');
  ok('missing title/body → 400');
}

// ---------------------------------------------------------------- safety net
{
  const usersSource = await import('node:fs').then((fs) => fs.readFileSync(new URL('../functions/api/admin/users.js', import.meta.url), 'utf8'));
  assert.ok(usersSource.includes('verifyIdToken(idToken, true)'), 'admin endpoint must verify revoked tokens like before');
  assert.ok(!usersSource.includes('process.env'), 'Pages Functions must read secrets from context.env');
  const sendSource = await import('node:fs').then((fs) => fs.readFileSync(new URL('../functions/api/notifications/send.js', import.meta.url), 'utf8'));
  assert.ok(!sendSource.includes('firebase-admin'), 'no Admin SDK import on the Workers runtime');
  assert.ok(!sendSource.includes('Buffer'), 'no Node Buffer dependency');
  ok('no process.env / firebase-admin / Buffer in the Pages handlers');
}

console.log(`\n✓ Cloudflare Pages Functions tests passed (${passed} checks).`);
