import { jsonResponse } from '../_lib/http.js';

export async function onRequestGet(context) {
  const env = context?.env ?? {};
  const projectId = env.FIREBASE_PROJECT_ID;
  const clientEmail = env.FIREBASE_CLIENT_EMAIL;
  const privateKey = env.FIREBASE_PRIVATE_KEY;

  return jsonResponse(200, {
    ok: true,
    envKeys: Object.keys(env).filter((name) => /FIREBASE|GOOGLE|GCP|SERVICE_ACCOUNT/i.test(name)),
    hasFirebaseProjectId: typeof projectId === 'string' && projectId.length > 0,
    hasFirebaseClientEmail: typeof clientEmail === 'string' && clientEmail.length > 0,
    hasFirebasePrivateKey: typeof privateKey === 'string' && privateKey.length > 0,
    privateKeyLen: typeof privateKey === 'string' ? privateKey.length : 0,
    runtime: typeof process !== 'undefined' ? 'node-ish' : 'worker'
  }, { 'Cache-Control': 'no-store' });
}
