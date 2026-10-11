import type { ReactNode } from 'react';
import type { AuthUser } from '@/features/auth/types/authTypes';
import { QueryProvider } from './QueryProvider';
import { AuthProvider } from './AuthProvider';

export interface AppProvidersProps {
  children: ReactNode;
  initialUser?: AuthUser | null;
}

/**
 * Top-level application provider composition.
 * Establishes QueryProvider and AuthProvider in the strict architectural hierarchy.
 */
export function AppProviders({ children, initialUser }: AppProvidersProps) {
  return (
    <QueryProvider>
      <AuthProvider initialUser={initialUser}>{children}</AuthProvider>
    </QueryProvider>
  );
}
