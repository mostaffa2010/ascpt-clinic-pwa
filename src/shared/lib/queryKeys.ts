/**
 * ASCPT 2.0 Centralized Query Key Factory
 *
 * All TanStack Query cache keys must be defined here to prevent key collisions,
 * enable type safety, and standardize query invalidation.
 *
 * Strictly limited to implemented foundation keys.
 */
export const queryKeys = {
  auth: {
    all: ['auth'] as const,
    currentUser: () => [...queryKeys.auth.all, 'currentUser'] as const,
    userProfile: (uid: string) => [...queryKeys.auth.all, 'profile', uid] as const,
  },
  tenant: {
    all: ['tenant'] as const,
    detail: (clinicId: string) => [...queryKeys.tenant.all, 'detail', clinicId] as const,
  },
} as const;
