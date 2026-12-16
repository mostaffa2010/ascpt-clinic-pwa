// ========================================================
// ASCPT - Firebase Cloud Messaging v1 (REST)
// sendEachForMulticast equivalent: one HTTP request per device
// token, aggregated into the same success/failure shape the
// Admin SDK returns, including its error codes.
// ========================================================

import { googleFetch } from './google.js';

const FCM_BASE = 'https://fcm.googleapis.com/v1';

const PRIORITY_MAP = {
  min: 'PRIORITY_MIN',
  low: 'PRIORITY_LOW',
  default: 'PRIORITY_DEFAULT',
  high: 'PRIORITY_HIGH',
  max: 'PRIORITY_MAX'
};

const FCM_ERROR_CODES = {
  UNREGISTERED: 'messaging/registration-token-not-registered',
  INVALID_ARGUMENT: 'messaging/invalid-argument',
  SENDER_ID_MISMATCH: 'messaging/mismatched-credential',
  QUOTA_EXCEEDED: 'messaging/quota-exceeded',
  UNAVAILABLE: 'messaging/server-unavailable',
  INTERNAL: 'messaging/internal-error',
  THIRD_PARTY_AUTH_ERROR: 'messaging/third-party-auth-error',
  DEVICE_MESSAGE_RATE_EXCEEDED: 'messaging/message-rate-exceeded',
  TOPICS_MESSAGE_RATE_EXCEEDED: 'messaging/message-rate-exceeded'
};

function mapAndroidConfig(android) {
  if (!android) return undefined;
  const config = {};
  if (android.priority) {
    config.priority = android.priority === 'high' ? 'high' : 'normal';
  }
  if (android.notification) {
    const source = android.notification;
    const notification = {};
    if (source.title !== undefined) notification.title = source.title;
    if (source.body !== undefined) notification.body = source.body;
    if (source.icon !== undefined) notification.icon = source.icon;
    if (source.color !== undefined) notification.color = source.color;
    if (source.sound !== undefined) notification.sound = source.sound;
    if (source.tag !== undefined) notification.tag = source.tag;
    if (source.image !== undefined) notification.image = source.image;
    if (source.channelId !== undefined) notification.channel_id = source.channelId;
    if (source.priority !== undefined) {
      notification.notification_priority = PRIORITY_MAP[source.priority] || 'PRIORITY_DEFAULT';
    }
    if (source.defaultSound !== undefined) notification.default_sound = source.defaultSound;
    if (source.defaultVibrateTimings !== undefined) {
      notification.default_vibrate_timings = source.defaultVibrateTimings;
    }
    if (source.defaultLightSettings !== undefined) {
      notification.default_light_settings = source.defaultLightSettings;
    }
    if (Array.isArray(source.vibrateTimingsMs) && source.vibrateTimingsMs.length > 0) {
      notification.vibrate_timings = source.vibrateTimingsMs.map((ms) => `${ms / 1000}s`);
    }
    config.notification = notification;
  }
  if (android.data) config.data = android.data;
  return config;
}

export function buildFcmMessage(token, message) {
  const payload = { token };

  if (message.notification) payload.notification = message.notification;
  if (message.data) payload.data = message.data;

  const android = mapAndroidConfig(message.android);
  if (android) payload.android = android;

  if (message.webpush) {
    const webpush = {};
    if (message.webpush.headers) webpush.headers = message.webpush.headers;
    if (message.webpush.data) webpush.data = message.webpush.data;
    if (message.webpush.notification) webpush.notification = message.webpush.notification;
    if (message.webpush.fcmOptions) {
      webpush.fcm_options = {};
      if (message.webpush.fcmOptions.link) webpush.fcm_options.link = message.webpush.fcmOptions.link;
      if (message.webpush.fcmOptions.analyticsLabel) {
        webpush.fcm_options.analytics_label = message.webpush.fcmOptions.analyticsLabel;
      }
    }
    payload.webpush = webpush;
  }

  if (message.apns) payload.apns = message.apns;
  return payload;
}

function toMessagingError(status, payload) {
  const details = payload?.error?.details;
  let fcmCode = '';
  if (Array.isArray(details)) {
    for (const detail of details) {
      if (detail && typeof detail.errorCode === 'string') {
        fcmCode = detail.errorCode;
        break;
      }
    }
  }
  if (!fcmCode && status === 404) fcmCode = 'UNREGISTERED';
  const code = FCM_ERROR_CODES[fcmCode] || (status === 401 || status === 403 ? 'messaging/authentication-error' : 'messaging/internal-error');
  const error = new Error(payload?.error?.message || `FCM request failed (HTTP ${status})`);
  error.code = code;
  error.status = status;
  return error;
}

export async function sendEachForMulticast(env, projectId, message) {
  const tokens = Array.isArray(message.tokens) ? message.tokens : [];
  const url = `${FCM_BASE}/projects/${projectId}/messages:send`;
  const responses = [];

  for (const token of tokens) {
    const body = JSON.stringify({ message: buildFcmMessage(token, message) });
    try {
      const response = await googleFetch(env, url, { method: 'POST', body });
      const text = await response.text();
      let payload = {};
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch (_) {
          payload = {};
        }
      }
      if (response.ok) {
        responses.push({ success: true, messageId: payload.name });
      } else {
        responses.push({ success: false, error: toMessagingError(response.status, payload) });
      }
    } catch (transportError) {
      responses.push({ success: false, error: { code: 'messaging/internal-error', message: transportError.message } });
    }
  }

  const successCount = responses.filter((entry) => entry.success).length;
  return {
    successCount,
    failureCount: responses.length - successCount,
    responses
  };
}
