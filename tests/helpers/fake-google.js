// =========================================================================
// In-memory stand-in for the Google REST APIs the Cloudflare Pages
// Functions call: OAuth token exchange, securetoken JWKS, Identity
// Toolkit accounts, Firestore documents/runQuery/commit and FCM v1.
// Lets the endpoints run end-to-end in Node without network or secrets.
// =========================================================================

import crypto from 'node:crypto';

function encodeValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') return { mapValue: { fields: encodeFields(value) } };
  return { stringValue: String(value) };
}

function encodeFields(data) {
  const fields = {};
  for (const [key, value] of Object.entries(data || {})) {
    fields[key] = encodeValue(value);
  }
  return fields;
}

function decodeValue(value) {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('arrayValue' in value) return (value.arrayValue?.values || []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue?.fields || {});
  return undefined;
}

function decodeFields(fields) {
  const data = {};
  for (const [key, value] of Object.entries(fields || {})) {
    data[key] = decodeValue(value);
  }
  return data;
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

export class FakeGoogle {
  constructor({ projectId = 'ascpt-clinic-pwa', kid } = {}) {
    this.projectId = projectId;
    this.kid = kid || `kid_${Math.random().toString(36).slice(2, 10)}`;
    this.docs = new Map();
    this.authUsers = new Map();
    this.deadTokens = new Set();
    this.calls = [];
    this.tokenRequests = 0;

    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwk = publicKey.export({ format: 'jwk' });
    this.publicJwk = { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', use: 'sig', kid: this.kid };
  }

  // ---------- documents ----------
  docPath(path) {
    return `projects/${this.projectId}/databases/(default)/documents/${path}`;
  }

  setDoc(path, data) {
    this.docs.set(path, { ...data });
    return path;
  }

  getDoc(path) {
    return this.docs.get(path) || null;
  }

  docsIn(collectionPath) {
    const prefix = `${collectionPath}/`;
    const out = [];
    for (const [path, data] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/')) continue;
      out.push({ id: rest, path, data });
    }
    return out;
  }

  addAuthUser(uid, { email = `${uid}@clinic.test`, displayName = '', disabled = false, validSince = null } = {}) {
    this.authUsers.set(email.toLowerCase(), { localId: uid, email: email.toLowerCase(), displayName, disabled, validSince });
  }

  // ---------- ID tokens ----------
  createIdToken(uid, { expiresInSeconds = 3600, issuedAt } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', kid: this.kid, typ: 'JWT' };
    const payload = {
      iss: `https://securetoken.google.com/${this.projectId}`,
      aud: this.projectId,
      sub: uid,
      user_id: uid,
      iat: issuedAt ?? now,
      exp: now + expiresInSeconds,
      auth_time: issuedAt ?? now,
      email: `${uid}@clinic.test`
    };
    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const unsigned = `${b64(header)}.${b64(payload)}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), this.privateKeyPem).toString('base64url');
    return `${unsigned}.${signature}`;
  }

  createExpiredIdToken(uid) {
    return this.createIdToken(uid, { expiresInSeconds: -60, issuedAt: Math.floor(Date.now() / 1000) - 7200 });
  }

  env() {
    return {
      FIREBASE_PROJECT_ID: this.projectId,
      FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@ascpt-clinic-pwa.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: this.privateKeyPem.replace(/\n/g, '\\n')
    };
  }

  // ---------- fetch ----------
  install() {
    globalThis.fetch = (input, init) => this.handle(typeof input === 'string' ? input : input.url, init || {});
    return this;
  }

  async handle(url, init) {
    const method = (init.method || 'GET').toUpperCase();
    const bodyText = init.body ? String(init.body) : '';
    let body = {};
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch (_) {
        body = {};
      }
    }
    this.calls.push({ method, url, body });

    if (url === 'https://oauth2.googleapis.com/token') {
      this.tokenRequests += 1;
      return jsonResponse(200, { access_token: 'fake-access-token', expires_in: 3600, token_type: 'Bearer' });
    }

    if (url.includes('/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [this.publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
      });
    }

    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/projects/')) {
      return this.handleIdentity(url, method, body);
    }

    if (url.startsWith('https://firestore.googleapis.com/v1/')) {
      return this.handleFirestore(url, method, body);
    }

    if (url.startsWith('https://fcm.googleapis.com/v1/projects/')) {
      return this.handleFcm(url, body);
    }

    return jsonResponse(404, { error: { message: `Unexpected URL ${url}`, status: 'NOT_FOUND' } });
  }

  handleIdentity(url, method, body) {
    if (url.endsWith('/accounts')) {
      const email = String(body.email || '').toLowerCase();
      if (this.authUsers.has(email)) {
        return jsonResponse(400, { error: { code: 400, message: 'EMAIL_EXISTS', status: 'INVALID_ARGUMENT' } });
      }
      if (!body.password || String(body.password).length < 6) {
        return jsonResponse(400, { error: { code: 400, message: 'WEAK_PASSWORD : Password should be at least 6 characters', status: 'INVALID_ARGUMENT' } });
      }
      const localId = `uid_${this.authUsers.size + 1}_${Math.random().toString(36).slice(2, 8)}`;
      this.authUsers.set(email, { localId, email, displayName: body.displayName, disabled: false, validSince: null });
      return jsonResponse(200, { localId, email, displayName: body.displayName });
    }

    if (url.endsWith('/accounts:lookup')) {
      const ids = Array.isArray(body.localId) ? body.localId : [];
      const users = [];
      for (const record of this.authUsers.values()) {
        if (ids.includes(record.localId)) {
          users.push({
            localId: record.localId,
            email: record.email,
            displayName: record.displayName,
            disabled: record.disabled,
            validSince: record.validSince || undefined
          });
        }
      }
      return jsonResponse(200, users.length > 0 ? { users } : {});
    }

    if (url.endsWith('/accounts:update')) {
      let found = null;
      for (const record of this.authUsers.values()) {
        if (record.localId === body.localId) found = record;
      }
      if (!found) {
        return jsonResponse(400, { error: { code: 400, message: 'USER_NOT_FOUND', status: 'INVALID_ARGUMENT' } });
      }
      if (body.password !== undefined) found.password = body.password;
      if (body.displayName !== undefined) found.displayName = body.displayName;
      if (body.disableUser !== undefined) found.disabled = Boolean(body.disableUser);
      return jsonResponse(200, { localId: found.localId });
    }

    if (url.endsWith('/accounts:delete')) {
      for (const [email, record] of this.authUsers.entries()) {
        if (record.localId === body.localId) this.authUsers.delete(email);
      }
      return jsonResponse(200, { kind: 'identitytoolkit#GetAccountInfoResponse' });
    }

    return jsonResponse(404, { error: { message: `Unexpected identity URL ${url}`, status: 'NOT_FOUND' } });
  }

  handleFirestore(url, method, body) {
    const marker = '/documents/';
    const markerIndex = url.indexOf(marker);
    const afterDocuments = markerIndex >= 0 ? url.slice(markerIndex + marker.length) : '';

    if (url.endsWith('/documents:commit')) {
      for (const write of body.writes || []) {
        if (write.delete) {
          const path = write.delete.slice(write.delete.indexOf('/documents/') + '/documents/'.length);
          this.docs.delete(path);
          continue;
        }
        if (!write.update) continue;
        const path = write.update.name.slice(write.update.name.indexOf('/documents/') + '/documents/'.length);
        const incoming = decodeFields(write.update.fields || {});
        if (write.updateMask) {
          const existing = this.docs.get(path) || {};
          const merged = { ...existing };
          for (const fieldPath of write.updateMask.fieldPaths || []) {
            merged[fieldPath] = incoming[fieldPath];
          }
          this.docs.set(path, merged);
        } else {
          this.docs.set(path, incoming);
        }
        for (const transform of write.updateTransforms || []) {
          const current = this.docs.get(path) || {};
          current[transform.fieldPath] = new Date().toISOString();
          this.docs.set(path, current);
        }
      }
      return jsonResponse(200, { commitTime: new Date().toISOString() });
    }

    if (url.endsWith('/documents:runQuery')) {
      const query = body.structuredQuery || {};
      const from = (query.from || [{}])[0];
      const parentPath = afterDocuments.replace(/^\/+/, '').replace(/documents:runQuery$/, '').replace(/\/$/, '');
      const collectionPath = parentPath ? `${parentPath}/${from.collectionId}` : from.collectionId;
      let rows = this.docsIn(collectionPath);

      const filters = query.where
        ? (query.where.compositeFilter ? query.where.compositeFilter.filters : [query.where])
        : [];
      for (const filter of filters) {
        if (!filter.fieldFilter) continue;
        const { field, op, value } = filter.fieldFilter;
        const expected = decodeValue(value);
        rows = rows.filter((row) => {
          if (op === 'EQUAL') return row.data[field.fieldPath] === expected;
          if (op === 'NOT_EQUAL') return row.data[field.fieldPath] !== expected;
          return true;
        });
      }

      const orderBy = query.orderBy || [];
      if (orderBy.length > 0) {
        const { field, direction } = orderBy[0];
        rows = rows.sort((a, b) => {
          const av = String(a.data[field.fieldPath] ?? '');
          const bv = String(b.data[field.fieldPath] ?? '');
          return direction === 'DESCENDING' ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }

      if (query.limit) rows = rows.slice(0, query.limit);
      return jsonResponse(
        200,
        rows.map((row) => ({
          document: { name: this.docPath(row.path), fields: encodeFields(row.data) },
          readTime: new Date().toISOString()
        }))
      );
    }

    const path = decodeURIComponent(afterDocuments.replace(/^\/+/, ''));
    if (method === 'GET') {
      const data = this.docs.get(path);
      if (!data) {
        return jsonResponse(404, { error: { code: 404, message: 'Document not found', status: 'NOT_FOUND' } });
      }
      return jsonResponse(200, { name: this.docPath(path), fields: encodeFields(data) });
    }
    if (method === 'DELETE') {
      this.docs.delete(path);
      return jsonResponse(200, {});
    }
    if (method === 'POST') {
      const id = `auto_${Math.random().toString(36).slice(2, 10)}`;
      this.docs.set(`${path}/${id}`, decodeFields(body.fields || {}));
      return jsonResponse(200, { name: this.docPath(`${path}/${id}`), fields: body.fields });
    }
    if (method === 'PATCH') {
      const fields = decodeFields(body.fields || {});
      this.docs.set(path, fields);
      return jsonResponse(200, { name: this.docPath(path), fields: body.fields });
    }
    return jsonResponse(405, { error: { message: 'Unsupported method', status: 'FAILED_PRECONDITION' } });
  }

  handleFcm(url, body) {
    const token = body?.message?.token;
    if (!token) {
      return jsonResponse(400, {
        error: { code: 400, message: 'The registration token is not set', status: 'INVALID_ARGUMENT' }
      });
    }
    if (this.deadTokens.has(token)) {
      return jsonResponse(404, {
        error: {
          code: 404,
          message: 'Requested entity was not found.',
          status: 'NOT_FOUND',
          details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }]
        }
      });
    }
    return jsonResponse(200, { name: `projects/${this.projectId}/messages/${Math.random().toString(36).slice(2, 10)}` });
  }
}

export function makeContext(request, env) {
  return { request, env, params: {}, data: {}, next: async () => new Response('') };
}

export function jsonRequest(url, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
      init.headers['Content-Type'] = 'application/json';
    }
  }
  return new Request(url, init);
}
