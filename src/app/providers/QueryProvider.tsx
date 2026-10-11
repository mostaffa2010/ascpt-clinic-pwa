import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppError } from '@/shared/lib/errors';

export interface QueryProviderProps {
  children: ReactNode;
  client?: QueryClient;
}

/**
 * Centrally configured TanStack Query v5 provider.
 * Sets conservative default staleTime and retry policies to safeguard
 * Firebase Spark plan quotas without aggressive global assumptions.
 */
export function QueryProvider({ children, client }: QueryProviderProps) {
  const [queryClient] = useState(
    () =>
      client ??
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 1000 * 60 * 5, // 5 minutes default freshness
            gcTime: 1000 * 60 * 30, // 30 minutes cache retention
            retry: (failureCount, error) => {
              if (error instanceof AppError) {
                if (
                  error.category === 'permission' ||
                  error.category === 'not-found' ||
                  error.category === 'validation'
                ) {
                  return false;
                }
              }
              return failureCount < 2;
            },
            refetchOnWindowFocus: false, // Conserves Firestore reads on tab switches
          },
          mutations: {
            retry: false, // Sensitive clinical/financial mutations must not retry blindly
          },
        },
      })
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
