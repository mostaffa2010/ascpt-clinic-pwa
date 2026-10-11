/**
 * ASCPT 2.0 Centralized Query Key Factory
 *
 * All TanStack Query cache keys must be defined here to prevent key collisions,
 * enable type safety, and standardize query invalidation.
 *
 * Only foundation keys are registered here. Feature-specific query keys
 * must be added during their respective feature phases.
 */
export const queryKeys = {
  auth: {
    all: ['auth'] as const,
    currentUser: () => [...queryKeys.auth.all, 'currentUser'] as const,
    userProfile: (uid: string) => [...queryKeys.auth.all, 'profile', uid] as const,
  },
} as const;
