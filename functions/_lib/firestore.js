// ========================================================
// ASCPT - Minimal Firestore REST client
// Implements just the slice of the Admin SDK surface the three
// ASCPT endpoints use: doc get/set/update/delete, collection
// add, where/orderBy/limit queries, batches and server timestamps.
// ========================================================

import { googleFetch } from './google.js';

const SERVER_TIMESTAMP = Symbol('serverTimestamp');

export const FieldValue = {
  serverTimestamp() {
    return SERVER_TIMESTAMP;
  }
};

const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1';

export function encodeValue(value) {
  if (value === SERVER_TIMESTAMP) {
    return undefined;
  }
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeValue).filter(Boolean) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: encodeFields(value) } };
  }
  return { stringValue: String(value) };
}

export function encodeFields(data) {
  const fields = {};
  for (const [key, value] of Object.entries(data || {})) {
    if (value === SERVER_TIMESTAMP) continue;
    fields[key] = encodeValue(value);
  }
  return fields;
}

export function decodeValue(value) {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('arrayValue' in value) {
    const values = value.arrayValue?.values || [];
    return values.map(decodeValue);
  }
  if ('mapValue' in value) return decodeFields(value.mapValue?.fields || {});
  return undefined;
}

export function decodeFields(fields) {
  const data = {};
  for (const [key, value] of Object.entries(fields || {})) {
    data[key] = decodeValue(value);
  }
  return data;
}

function docName(projectId, path) {
  const base = `projects/${projectId}/databases/(default)/documents`;
  return path ? `${base}/${path}` : base;
}

function idFromName(name) {
  const parts = String(name || '').split('/');
  return parts[parts.length - 1];
}

async function parseJson(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    return {};
  }
}

function firestoreError(status, payload, fallback) {
  const message = payload?.error?.message || fallback || `Firestore request failed (HTTP ${status})`;
  const error = new Error(message);
  error.status = status;
  error.code = payload?.error?.status || '';
  return error;
}

class DocumentSnapshot {
  constructor(client, path, data) {
    this.id = idFromName(path);
    this.ref = new DocumentReference(client, path);
    this._data = data;
    this.exists = data !== null;
  }

  data() {
    return this._data === null ? undefined : this._data;
  }
}

class QuerySnapshot {
  constructor(docs) {
    this.docs = docs;
    this.empty = docs.length === 0;
    this.size = docs.length;
  }

  forEach(callback) {
    this.docs.forEach(callback);
  }
}

class DocumentReference {
  constructor(client, path) {
    this.client = client;
    this.path = path;
    this.id = idFromName(path);
  }

  async get() {
    return this.client.getDocument(this.path);
  }

  async set(data, options) {
    return this.client.writeDocument(this.path, data, { merge: Boolean(options?.merge) });
  }

  async update(data) {
    return this.client.updateDocument(this.path, data);
  }

  async delete() {
    return this.client.deleteDocument(this.path);
  }

  collection(name) {
    return new CollectionReference(this.client, `${this.path}/${name}`);
  }
}

class Query {
  constructor(client, collectionPath, state) {
    this.client = client;
    this.collectionPath = collectionPath;
    this.state = state || { filters: [], orderBy: [], limit: null };
  }

  where(field, op, value) {
    return new Query(this.client, this.collectionPath, {
      ...this.state,
      filters: [...this.state.filters, { field, op, value }]
    });
  }

  orderBy(field, direction) {
    return new Query(this.client, this.collectionPath, {
      ...this.state,
      orderBy: [...this.state.orderBy, { field, direction: direction === 'desc' ? 'DESCENDING' : 'ASCENDING' }]
    });
  }

  limit(count) {
    return new Query(this.client, this.collectionPath, { ...this.state, limit: count });
  }

  async get() {
    return this.client.runQuery(this.collectionPath, this.state);
  }
}

class CollectionReference {
  constructor(client, path) {
    this.client = client;
    this.path = path;
  }

  doc(id) {
    return new DocumentReference(this.client, `${this.path}/${id}`);
  }

  async add(data) {
    return this.client.addDocument(this.path, data);
  }

  where(field, op, value) {
    return new Query(this.client, this.path).where(field, op, value);
  }

  orderBy(field, direction) {
    return new Query(this.client, this.path).orderBy(field, direction);
  }

  limit(count) {
    return new Query(this.client, this.path).limit(count);
  }

  async get() {
    return this.client.runQuery(this.path, { filters: [], orderBy: [], limit: null });
  }
}

class WriteBatch {
  constructor(client) {
    this.client = client;
    this.writes = [];
  }

  set(ref, data) {
    this.writes.push(this.client.buildWrite(ref.path, data, { merge: false }));
    return this;
  }

  update(ref, data) {
    this.writes.push(this.client.buildWrite(ref.path, data, { merge: true, isUpdate: true }));
    return this;
  }

  delete(ref) {
    this.writes.push({ delete: docName(this.client.projectId, ref.path) });
    return this;
  }

  async commit() {
    if (this.writes.length === 0) return;
    await this.client.commitWrites(this.writes);
  }
}

export class FirestoreClient {
  constructor(env, projectId) {
    this.env = env;
    this.projectId = projectId;
  }

  collection(path) {
    return new CollectionReference(this, path);
  }

  batch() {
    return new WriteBatch(this);
  }

  buildWrite(path, data, options) {
    const fields = encodeFields(data);
    const transforms = [];
    for (const [key, value] of Object.entries(data || {})) {
      if (value === SERVER_TIMESTAMP) {
        transforms.push({ fieldPath: key, setToServerValue: 'REQUEST_TIME' });
      }
    }
    const write = { update: { name: docName(this.projectId, path), fields } };
    if (options?.merge) {
      write.updateMask = { fieldPaths: Object.keys(data || {}).filter((key) => data[key] !== SERVER_TIMESTAMP) };
      if (write.updateMask.fieldPaths.length === 0) delete write.updateMask;
    }
    if (transforms.length > 0) {
      write.updateTransforms = transforms;
    }
    return write;
  }

  async getDocument(path) {
    const response = await googleFetch(
      this.env,
      `${FIRESTORE_BASE}/${docName(this.projectId, path)}`
    );
    const payload = await parseJson(response);
    if (response.status === 404) {
      return new DocumentSnapshot(this, path, null);
    }
    if (!response.ok) {
      throw firestoreError(response.status, payload, 'Firestore document read failed');
    }
    return new DocumentSnapshot(this, path, decodeFields(payload.fields || {}));
  }

  async writeDocument(path, data, options) {
    const write = this.buildWrite(path, data, { merge: Boolean(options?.merge) });
    if (write.updateMask && write.updateMask.fieldPaths.length === 0) {
      delete write.updateMask;
    }
    await this.commitWrites([write]);
  }

  async updateDocument(path, data) {
    const write = this.buildWrite(path, data, { merge: true, isUpdate: true });
    if (!write.updateMask) {
      write.updateMask = { fieldPaths: Object.keys(data || {}) };
    }
    await this.commitWrites([write]);
  }

  async deleteDocument(path) {
    const response = await googleFetch(
      this.env,
      `${FIRESTORE_BASE}/${docName(this.projectId, path)}`,
      { method: 'DELETE' }
    );
    if (!response.ok && response.status !== 404) {
      const payload = await parseJson(response);
      throw firestoreError(response.status, payload, 'Firestore document delete failed');
    }
  }

  async addDocument(collectionPath, data) {
    const response = await googleFetch(
      this.env,
      `${FIRESTORE_BASE}/${docName(this.projectId, collectionPath)}`,
      { method: 'POST', body: JSON.stringify({ fields: encodeFields(data) }) }
    );
    const payload = await parseJson(response);
    if (!response.ok) {
      throw firestoreError(response.status, payload, 'Firestore document create failed');
    }
    return new DocumentReference(this, idFromName(payload.name || ''));
  }

  async commitWrites(writes) {
    const response = await googleFetch(
      this.env,
      `${FIRESTORE_BASE}/projects/${this.projectId}/databases/(default)/documents:commit`,
      { method: 'POST', body: JSON.stringify({ writes }) }
    );
    if (!response.ok) {
      const payload = await parseJson(response);
      throw firestoreError(response.status, payload, 'Firestore commit failed');
    }
  }

  buildStructuredQuery(collectionPath, state, pageToken) {
    const segments = collectionPath.split('/');
    const collectionId = segments[segments.length - 1];
    const structuredQuery = {
      from: [{ collectionId }]
    };

    const filters = (state.filters || []).map((filter) => ({
      fieldFilter: {
        field: { fieldPath: filter.field },
        op: filter.op === '==' ? 'EQUAL' : filter.op === '!=' ? 'NOT_EQUAL' : filter.op === '<' ? 'LESS_THAN' : filter.op === '>' ? 'GREATER_THAN' : filter.op,
        value: encodeValue(filter.value)
      }
    }));
    if (filters.length === 1) {
      structuredQuery.where = filters[0];
    } else if (filters.length > 1) {
      structuredQuery.where = { compositeFilter: { op: 'AND', filters } };
    }

    if (state.orderBy && state.orderBy.length > 0) {
      structuredQuery.orderBy = state.orderBy.map((order) => ({
        field: { fieldPath: order.field },
        direction: order.direction
      }));
    }

    if (state.limit) {
      structuredQuery.limit = state.limit;
    }

    if (pageToken) {
      structuredQuery.startAfter = { values: [{ referenceValue: pageToken }] };
    }

    return structuredQuery;
  }

  async runQuery(collectionPath, state) {
    const segments = collectionPath.split('/');
    const collectionId = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join('/');
    const parent = docName(this.projectId, parentPath);
    const url = `${FIRESTORE_BASE}/${parent}/documents:runQuery`;

    const docs = [];
    let pageToken = null;
    const pageSize = state.limit || 300;

    for (let page = 0; page < 40; page += 1) {
      const queryState = state.limit ? state : { ...state, limit: pageSize };
      const structuredQuery = this.buildStructuredQuery(collectionPath, queryState, pageToken);
      const response = await googleFetch(this.env, url, {
        method: 'POST',
        body: JSON.stringify({ structuredQuery })
      });
      const payload = await parseJson(response);
      if (!response.ok) {
        throw firestoreError(response.status, payload, `Firestore query on ${collectionId} failed`);
      }
      const rows = Array.isArray(payload) ? payload : [];
      let lastName = null;
      for (const row of rows) {
        if (!row.document) continue;
        docs.push(new DocumentSnapshot(this, row.document.name.slice(row.document.name.indexOf('/documents/') + '/documents/'.length), decodeFields(row.document.fields || {})));
        lastName = row.document.name;
      }
      if (state.limit) break;
      if (rows.length < pageSize || !lastName) break;
      pageToken = lastName;
    }

    return new QuerySnapshot(docs);
  }
}
