/**
 * App-level re-export of AuthProvider from features/auth.
 *
 * Preserves strict top-down FSD dependency direction:
 * src/app -> src/features/auth -> src/shared
 *
 * Feature slices never import from src/app.
 */
export {
  AuthProvider,
  useAuthContext,
  AuthContext,
  type AuthProviderProps,
} from '@/features/auth';
