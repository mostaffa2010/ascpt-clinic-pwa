import { useAuthContext } from '@/app/providers/AuthProvider';

/**
 * Accesses application authentication and profile state
 */
export function useAuth() {
  return useAuthContext();
}
