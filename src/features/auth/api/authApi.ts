import {
  signInWithEmailCredentials,
  signOutUser,
  subscribeToAuthState,
  type FirebaseUser,
  type Unsubscribe,
} from '@/shared/lib/firebase/authAdapter';
import { normalizeError, type AppError } from '@/shared/lib/errors';

/**
 * Feature Authentication API
 *
 * Interfaces with the generic Firebase Auth infrastructure adapter.
 * Contains ZERO direct imports of Firebase Auth primitives.
 */

export async function loginWithCredentials(
  email: string,
  pass: string
): Promise<FirebaseUser> {
  try {
    return await signInWithEmailCredentials(email, pass);
  } catch (error) {
    throw normalizeError(error);
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await signOutUser();
  } catch (error) {
    throw normalizeError(error);
  }
}

export function subscribeToAuthStatus(
  onUserChanged: (user: FirebaseUser | null) => void,
  onError?: (error: AppError) => void
): Unsubscribe {
  return subscribeToAuthState(onUserChanged, onError);
}
