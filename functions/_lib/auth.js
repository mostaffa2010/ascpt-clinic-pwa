// ========================================================
// ASCPT - Firebase Authentication (Identity Toolkit REST)
// ID token verification with Google's public JWKS (WebCrypto),
// plus the admin user operations the endpoints need.
// Mirrors the error codes the Admin SDK throws, because the
// endpoints map those codes to Arabic messages.
// =========================================================

import { googleFetch } from './google.js';
import { base64DecodeToBytes } from './google.js';

const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let jwksCache = { keys: null, expiresAt: 0 };
const keyCache = new Map();

const REST_ERROR_TO_CODE = {
  EMAIL_EXISTS: 'auth/email-already-exists',
  EMAIL_NOT_FOUND: 'auth/user-not-found',
  INVALID_EMAIL: 'auth/invalid-email',
  INVALID_PASSWORD: 'auth/invalid-password',
  WEAK_PASSWORD: 'auth/weak-password',
  OPERATION_NOT_ALLOWED: 'auth/operation-not-allowed',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'auth/too-many-requests',
  USER_NOT_FOUND: 'auth/user-not-found',
  INVALID_ID_TOKEN: 'auth/invalid-id-token',
  INVALID_IDP_RESPONSE: 'auth/invalid-id-token',
  TOKEN_EXPIRED: 'auth/id-token-expired',
  INVALID_ARGUMENT: 'auth/invalid-argument',
  MISSING_PASSWORD: 'auth/missing-password',
  PASSWORD_LOGIN_DISABLED: 'auth/operation-not-allowed',
  FORBIDDEN_CLAIM: 'auth/internal-error'
};

export class FirebaseAuthError extends Error {
  constructor(code, message, cause) {
    super(message || code);
    this.name = 'FirebaseAuthError';
    this.code = code;
    this.cause = cause;
  }
}

function restErrorCode(payload, status) {
  const raw = payload?.error?.message || '';
  const token = String(raw).split(':')[0].trim().split(' ')[0].trim();
  if (token && REST_ERROR_TO_CODE[token]) return REST_ERROR_TO_CODE[token];
  if (status === 404) return 'auth/user-not-found';
  return 'auth/internal-error';
}

async function identityRequest(env, projectId, path, body) {
  const response = await googleFetch(
    env,
    `${IDENTITY_BASE}/projects/${projectId}/${path}`,
    { method: 'POST', body: JSON.stringify(body || {}) }
  );
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch (_) {
      payload = {};
    }
  }
  if (!response.ok) {
    const code = restErrorCode(payload, response.status);
    throw new FirebaseAuthError(code, payload?.error?.message || `Identity Toolkit request failed (HTTP ${response.status})`);
  }
  return payload;
}

async function loadJwks(env) {
  const now = Date.now();
  if (jwksCache.keys && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }
  const response = await fetch(JWKS_URL);
  if (!response.ok) {
    throw new FirebaseAuthError('auth/internal-error', `Could not load Google signing keys (HTTP ${response.status})`);
  }
  const payload = await response.json();
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const keys = Array.isArray(payload.keys) ? payload.keys : [];
  jwksCache = { keys, expiresAt: now + Math.max(60, maxAge) * 1000 };
  for (const key of keys) {
    keyCache.set(key.kid, key);
  }
  return keys;
}

async function importVerificationKey(env, kid) {
  let jwk = keyCache.get(kid);
  if (!jwk) {
    // Unknown kid: the signing keys may have rotated, so force a refresh.
    jwksCache = { keys: null, expiresAt: 0 };
    await loadJwks(env);
    jwk = keyCache.get(kid);
  }
  if (!jwk) {
    throw new FirebaseAuthError('auth/argument-error', `No matching signing key for kid ${kid}`);
  }
  return crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: jwk.alg || 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
}

function decodeJwtPart(part) {
  const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bytes = base64DecodeToBytes(padded);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function decodeIdToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return { header: decodeJwtPart(parts[0]), payload: decodeJwtPart(parts[1]), signature: parts[2] };
  } catch (_) {
    return null;
  }
}

export async function verifyIdToken(env, projectId, idToken, checkRevoked) {
  const decoded = decodeIdToken(idToken);
  if (!decoded) {
    throw new FirebaseAuthError('auth/argument-error', 'Decoding Firebase ID token failed. Make sure you passed the entire string.');
  }
  const { header, payload, signature } = decoded;

  if (header.alg !== 'RS256' || !header.kid) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token has invalid algorithm or missing kid.');
  }

  const key = await importVerificationKey(env, header.kid);
  const signedData = `${String(idToken).split('.')[0]}.${String(idToken).split('.')[1]}`;
  const signatureBytes = base64DecodeToBytes(
    signature.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (signature.length % 4)) % 4)
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signatureBytes,
    new TextEncoder().encode(signedData)
  );
  if (!valid) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token has invalid signature.');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    throw new FirebaseAuthError('auth/id-token-expired', 'Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 60) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token issued at a future time.');
  }
  if (payload.aud !== projectId) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token has incorrect audience (aud) claim.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token has incorrect issuer (iss) claim.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new FirebaseAuthError('auth/argument-error', 'Firebase ID token has no subject (sub) claim.');
  }

  const result = { ...payload, uid: payload.sub, auth_time: payload.auth_time };

  if (checkRevoked) {
    const user = await getUserById(env, projectId, payload.sub);
    if (!user) {
      throw new FirebaseAuthError('auth/user-not-found', 'There is no user record corresponding to the provided identifier.');
    }
    const validSince = user.validSince ? Date.parse(user.validSince) : 0;
    if (validSince && typeof payload.iat === 'number' && payload.iat * 1000 < validSince) {
      throw new FirebaseAuthError('auth/id-token-revoked', 'Firebase ID token has been revoked.');
    }
  }

  return result;
}

function mapAccount(account) {
  if (!account) return null;
  return {
    uid: account.localId,
    email: account.email,
    emailVerified: account.emailVerified,
    displayName: account.displayName,
    disabled: account.disabled === true || account.disabled === 'true',
    validSince: account.validSince || null
  };
}

export async function getUserById(env, projectId, uid) {
  const payload = await identityRequest(env, projectId, 'accounts:lookup', { localId: [uid] });
  const users = Array.isArray(payload.users) ? payload.users : [];
  return users.length > 0 ? mapAccount(users[0]) : null;
}

export async function createUser(env, projectId, { email, password, displayName }) {
  const payload = await identityRequest(env, projectId, 'accounts', {
    email,
    password,
    displayName
  });
  return { uid: payload.localId };
}

export async function updateUser(env, projectId, uid, updates) {
  const body = { localId: uid };
  if (updates.password !== undefined) body.password = updates.password;
  if (updates.displayName !== undefined) body.displayName = updates.displayName;
  if (updates.disabled !== undefined) body.disableUser = Boolean(updates.disabled);
  const payload = await identityRequest(env, projectId, 'accounts:update', body);
  return { uid: payload.localId || uid };
}

export async function deleteUser(env, projectId, uid) {
  await identityRequest(env, projectId, 'accounts:delete', { localId: uid });
}
