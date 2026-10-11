import { useAuthContext } from '../context/AuthContext';

/**
 * Accesses application authentication and profile state
 */
export function useAuth() {
  return useAuthContext();
}
