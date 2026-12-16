// ========================================================
// ASCPT - Firebase Admin facade for Cloudflare Pages Functions
// Same calls the endpoints made against firebase-admin, backed
// by Google REST APIs instead of the Node Admin SDK.
// ========================================================

import { readServiceAccount } from './google.js';
import { FirestoreClient, FieldValue } from './firestore.js';
import {
  verifyIdToken,
  createUser,
  updateUser,
  deleteUser,
  FirebaseAuthError
} from './auth.js';
import { sendEachForMulticast } from './fcm.js';

export { FieldValue, FirebaseAuthError };

export function initAdmin(env) {
  const { projectId } = readServiceAccount(env);

  const auth = {
    async verifyIdToken(idToken, checkRevoked) {
      return verifyIdToken(env, projectId, idToken, Boolean(checkRevoked));
    },
    async createUser(properties) {
      return createUser(env, projectId, properties || {});
    },
    async updateUser(uid, updates) {
      return updateUser(env, projectId, uid, updates || {});
    },
    async deleteUser(uid) {
      return deleteUser(env, projectId, uid);
    }
  };

  const db = new FirestoreClient(env, projectId);

  const messaging = {
    async sendEachForMulticast(message) {
      return sendEachForMulticast(env, projectId, message || {});
    }
  };

  return { auth, db, messaging, projectId };
}

// Identical to the helper both notification endpoints shipped with.
export async function requireAuthenticatedUser(req, auth, db) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    const error = new Error('UNAUTHORIZED');
    error.statusCode = 401;
    throw error;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    const error = new Error('UNAUTHORIZED');
    error.statusCode = 401;
    throw error;
  }
  let decodedToken;
  try {
    decodedToken = await auth.verifyIdToken(idToken);
  } catch (_) {
    const error = new Error('UNAUTHORIZED');
    error.statusCode = 401;
    throw error;
  }
  const uid = decodedToken.uid;
  const profileSnap = await db.collection('users').doc(uid).get();
  if (!profileSnap.exists || profileSnap.data()?.active !== true) {
    const error = new Error('FORBIDDEN');
    error.statusCode = 403;
    throw error;
  }
  return { uid, profile: profileSnap.data() };
}
