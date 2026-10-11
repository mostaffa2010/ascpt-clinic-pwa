import type { ReactNode } from 'react';
import { QueryProvider } from './QueryProvider';
import { AuthProvider } from './AuthProvider';

export interface AppProvidersProps {
  children: ReactNode;
}

/**
 * Top-level application provider composition.
 * Establishes QueryProvider and AuthProvider in the strict architectural hierarchy.
 */
export function AppProviders({ children }: AppProvidersProps) {
  return (
    <QueryProvider>
      <AuthProvider>{children}</AuthProvider>
    </QueryProvider>
  );
}
