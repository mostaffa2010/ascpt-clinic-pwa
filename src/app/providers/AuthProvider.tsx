import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import type { AuthUser, AuthContextValue, AuthStatus } from '@/features/auth/types/authTypes';
import {
  loginWithCredentials,
  logoutUser,
  subscribeToAuthStatus,
} from '@/features/auth/api/authApi';
import { fetchUserProfile } from '@/features/auth/api/userProfileApi';
import { normalizeError } from '@/shared/lib/errors';

export const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  initialUser?: AuthUser | null;
}

/**
 * ASCPT 2.0 Application Authentication Provider
 *
 * Implements strict separation:
 * 1. Firebase Auth provides verified identity (UID, email)
 * 2. Firestore /users/{uid} provides application profile, role, clinicId, and permissions
 *
 * ZERO silent admin fallbacks when offline or unconfigured.
 */
export function AuthProvider({ children, initialUser }: AuthProviderProps) {
  const [user, setUser] = useState<AuthUser | null>(initialUser ?? null);
  const [status, setStatus] = useState<AuthStatus>(
    initialUser !== undefined
      ? initialUser
        ? 'authenticated'
        : 'unauthenticated'
      : 'loading'
  );
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    // If an explicit mock user was provided (e.g. in test suites), do not listen to Firebase Auth
    if (initialUser !== undefined) {
      return;
    }

    const unsubscribe = subscribeToAuthStatus(
      async (firebaseUser) => {
        if (!firebaseUser) {
          setUser(null);
          setStatus('unauthenticated');
          setError(null);
          return;
        }

        try {
          // Resolve application profile from Firestore
          const profile = await fetchUserProfile(firebaseUser.uid);

          if (!profile.active) {
            // Inactive staff accounts cannot access the application
            await logoutUser();
            setUser(null);
            setStatus('unauthenticated');
            setError(new Error('حساب المستخدم معطل من قبل الإدارة.'));
            return;
          }

          const resolvedUser: AuthUser = {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: profile.name || firebaseUser.displayName,
            role: profile.role,
            clinicId: profile.clinicId,
            permissions: profile.permissions,
            profile,
          };

          setUser(resolvedUser);
          setStatus('authenticated');
          setError(null);
        } catch (err: unknown) {
          console.error('[AuthProvider] Failed to resolve application profile:', err);
          setUser(null);
          setStatus('error');
          setError(normalizeError(err));
        }
      },
      (listenerError) => {
        console.error('[AuthProvider] Auth listener error:', listenerError);
        setUser(null);
        setStatus('error');
        setError(listenerError);
      }
    );

    return () => unsubscribe();
  }, [initialUser]);

  const logout = useCallback(async () => {
    try {
      await logoutUser();
    } catch (err) {
      console.error('[AuthProvider] Error during logout:', err);
    } finally {
      setUser(null);
      setStatus('unauthenticated');
      setError(null);
    }
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    setStatus('loading');
    setError(null);

    try {
      const fbUser = await loginWithCredentials(email, password);
      const profile = await fetchUserProfile(fbUser.uid);

      if (!profile.active) {
        await logoutUser();
        throw new Error('حساب المستخدم معطل من قبل الإدارة.');
      }

      const resolvedUser: AuthUser = {
        uid: fbUser.uid,
        email: fbUser.email,
        displayName: profile.name || fbUser.displayName,
        role: profile.role,
        clinicId: profile.clinicId,
        permissions: profile.permissions,
        profile,
      };

      setUser(resolvedUser);
      setStatus('authenticated');
    } catch (err: unknown) {
      const normalized = normalizeError(err);
      setError(normalized);
      setStatus('unauthenticated');
      throw normalized;
    }
  }, []);

  const value: AuthContextValue = {
    user,
    role: user?.role ?? null,
    clinicId: user?.clinicId ?? null,
    permissions: user?.permissions ?? [],
    status,
    isAuthenticated: status === 'authenticated' && !!user,
    isLoading: status === 'loading',
    error,
    loginWithEmail,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
