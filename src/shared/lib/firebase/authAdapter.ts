import {
  onAuthStateChanged,
  signOut,
  signInWithEmailAndPassword,
  type User as FirebaseUser,
  type Unsubscribe,
} from 'firebase/auth';
import { initializeFirebase } from './client';
import { normalizeError, type AppError } from '../errors/AppError';

export type { FirebaseUser, Unsubscribe };

/**
 * Generic Firebase Auth Infrastructure Adapter
 *
 * Exclusively handles low-level Firebase Auth SDK interactions.
 * Zero UI code, zero business logic.
 */

export function subscribeToAuthState(
  onUserChanged: (user: FirebaseUser | null) => void,
  onError?: (error: AppError) => void
): Unsubscribe {
  const { auth, isConfigured } = initializeFirebase();

  if (!isConfigured || !auth) {
    onUserChanged(null);
    return () => {};
  }

  return onAuthStateChanged(
    auth,
    (user) => {
      onUserChanged(user);
    },
    (error) => {
      const normalized = normalizeError(error);
      if (onError) {
        onError(normalized);
      }
    }
  );
}

export async function signOutUser(): Promise<void> {
  const { auth, isConfigured } = initializeFirebase();
  if (!isConfigured || !auth) {
    return;
  }

  try {
    await signOut(auth);
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function signInWithEmailCredentials(
  email: string,
  pass: string
): Promise<FirebaseUser> {
  const { auth, isConfigured } = initializeFirebase();
  if (!isConfigured || !auth) {
    throw normalizeError(new Error('Firebase Auth is not configured.'));
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email, pass);
    return cred.user;
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function getCurrentUserToken(forceRefresh = false): Promise<string | null> {
  const { auth, isConfigured } = initializeFirebase();
  if (!isConfigured || !auth || !auth.currentUser) {
    return null;
  }

  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}
