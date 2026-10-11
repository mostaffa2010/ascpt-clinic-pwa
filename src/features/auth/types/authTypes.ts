import type { UserProfile } from './userProfileTypes';
import type { UserRole, Permission } from './permissions';

export type AuthStatus = 'loading' | 'unauthenticated' | 'authenticated' | 'error';

/**
 * Normalized application-level Authenticated User model.
 * Firebase Auth supplies identity; Firestore userProfile supplies role, clinicId, permissions.
 */
export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  role: UserRole;
  clinicId?: string;
  permissions: Permission[];
  profile: UserProfile;
}

export interface AuthContextValue {
  user: AuthUser | null;
  role: UserRole | null;
  clinicId: string | null;
  permissions: Permission[];
  status: AuthStatus;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: Error | null;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  logout: () => Promise<void>;
}
