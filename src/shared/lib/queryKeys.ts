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
    doctors: () => [...queryKeys.auth.all, 'doctors'] as const,
  },
  tenant: {
    all: ['tenant'] as const,
    detail: (clinicId: string) => [...queryKeys.tenant.all, 'detail', clinicId] as const,
  },
  patients: {
    all: ['patients'] as const,
    list: (filters?: { search?: string; billing?: string; page?: number }) =>
      [...queryKeys.patients.all, 'list', filters ?? {}] as const,
    detail: (id: string) =>
      [...queryKeys.patients.all, 'detail', id] as const,
    search: (query: string) =>
      [...queryKeys.patients.all, 'search', query] as const,
  },
  appointments: {
    all: ['appointments'] as const,
    list: (filters?: { date?: string; doctorId?: string; status?: string }) =>
      [...queryKeys.appointments.all, 'list', filters ?? {}] as const,
    byDate: (date: string) =>
      [...queryKeys.appointments.all, 'byDate', date] as const,
    occurrences: (date: string) =>
      [...queryKeys.appointments.all, 'occurrences', date] as const,
    detail: (id: string) =>
      [...queryKeys.appointments.all, 'detail', id] as const,
  },
} as const;
