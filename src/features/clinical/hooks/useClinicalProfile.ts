/**
 * ASCPT 2.0 Patient Clinical Profile Query Hook
 */

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchClinicalProfile } from '../api/clinicalProfileApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { ClinicalProfile } from '../types/clinicalProfileTypes';

export function useClinicalProfile(patientId: string | undefined) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<ClinicalProfile | null, Error>({
    queryKey: patientId ? queryKeys.clinical.patientProfile(patientId) : ['clinical', 'profile-empty'],
    queryFn: () => (patientId ? fetchClinicalProfile(patientId) : Promise.resolve(null)),
    enabled: Boolean(isAuthenticated && patientId),
    staleTime: 1000 * 60 * 5, // 5 minutes fresh window
  });

  return {
    profile: query.data ?? null,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
