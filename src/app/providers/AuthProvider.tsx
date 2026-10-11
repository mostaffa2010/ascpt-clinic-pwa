import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import type { AuthUser, AuthContextValue, UserRole } from '@/shared/types/auth';
import {
  subscribeToAuthState,
  signOutUser,
  signInWithEmailCredentials,
} from '@/shared/lib/firebase/authAdapter';
import { initializeFirebase } from '@/shared/lib/firebase/client';
import { normalizeError } from '@/shared/lib/errors';

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  initialUser?: AuthUser | null;
}

/**
 * Application-level Authentication Provider
 *
 * Exposes a normalized auth contract without leaking Firebase Auth specifics to UI.
 * Uses authAdapter for low-level SDK communication.
 * Safely defaults to an unauthenticated state if Firebase credentials are not yet configured.
 */
export function AuthProvider({ children, initialUser }: AuthProviderProps) {
  const [user, setUser] = useState<AuthUser | null>(initialUser ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialUser === undefined);

  useEffect(() => {
    // If an initial mock user is supplied (e.g. in tests), skip Firebase Auth listener
    if (initialUser !== undefined) {
      setIsLoading(false);
      return;
    }

    const unsubscribe = subscribeToAuthState(
      (firebaseUser) => {
        if (firebaseUser) {
          setUser({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            role: null, // Custom claims / Firestore user profile resolved in Phase 3
          });
        } else {
          setUser(null);
        }
        setIsLoading(false);
      },
      (error) => {
        console.error('[AuthProvider] Auth listener error:', error);
        setUser(null);
        setIsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [initialUser]);

  const logout = useCallback(async () => {
    await signOutUser();
    setUser(null);
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const { isConfigured } = initializeFirebase();
    if (!isConfigured) {
      // In dev/placeholder mode when Firebase is not connected, set a placeholder development user
      setUser({
        uid: 'dev-user-001',
        email,
        displayName: 'Development User',
        role: 'admin' as UserRole,
      });
      return;
    }

    try {
      const fbUser = await signInWithEmailCredentials(email, password);
      setUser({
        uid: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName,
        role: null,
      });
    } catch (error) {
      throw normalizeError(error);
    }
  }, []);

  const value: AuthContextValue = {
    user,
    role: user?.role ?? null,
    isAuthenticated: !!user,
    isLoading,
    logout,
    loginWithEmail,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
