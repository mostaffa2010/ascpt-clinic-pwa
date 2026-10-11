import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import { getFirebaseConfig } from './config';
import { AppError } from '../errors/AppError';

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let firestoreInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;

/**
 * Initializes and returns the Firebase modular client instances.
 * Uses persistent multi-tab IndexedDB cache for Firestore when in the browser.
 */
export function initializeFirebase(): {
  app: FirebaseApp | null;
  auth: Auth | null;
  firestore: Firestore | null;
  storage: FirebaseStorage | null;
  isConfigured: boolean;
} {
  const { config, isConfigured } = getFirebaseConfig();

  if (!isConfigured || !config) {
    return {
      app: null,
      auth: null,
      firestore: null,
      storage: null,
      isConfigured: false,
    };
  }

  if (!appInstance) {
    appInstance = getApps().length > 0 ? getApp() : initializeApp({
      apiKey: config.VITE_FIREBASE_API_KEY,
      authDomain: config.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: config.VITE_FIREBASE_PROJECT_ID,
      storageBucket: config.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: config.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: config.VITE_FIREBASE_APP_ID,
    });

    authInstance = getAuth(appInstance);

    // Multi-tab offline persistence is only enabled in browser environments
    if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
      try {
        firestoreInstance = initializeFirestore(appInstance, {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        });
      } catch {
        // Fallback if Firestore was already initialized
        firestoreInstance = getFirestore(appInstance);
      }
    } else {
      firestoreInstance = getFirestore(appInstance);
    }

    storageInstance = getStorage(appInstance);
  }

  return {
    app: appInstance,
    auth: authInstance,
    firestore: firestoreInstance,
    storage: storageInstance,
    isConfigured: true,
  };
}

export function getFirestoreInstance(): Firestore {
  const { firestore, isConfigured } = initializeFirebase();
  if (!isConfigured || !firestore) {
    throw new AppError({
      category: 'network',
      message: 'Firebase is not configured. Please supply VITE_FIREBASE_* environment variables.',
    });
  }
  return firestore;
}

export function getAuthInstance(): Auth {
  const { auth, isConfigured } = initializeFirebase();
  if (!isConfigured || !auth) {
    throw new AppError({
      category: 'network',
      message: 'Firebase is not configured. Please supply VITE_FIREBASE_* environment variables.',
    });
  }
  return auth;
}

export function getStorageInstance(): FirebaseStorage {
  const { storage, isConfigured } = initializeFirebase();
  if (!isConfigured || !storage) {
    throw new AppError({
      category: 'network',
      message: 'Firebase is not configured. Please supply VITE_FIREBASE_* environment variables.',
    });
  }
  return storage;
}
