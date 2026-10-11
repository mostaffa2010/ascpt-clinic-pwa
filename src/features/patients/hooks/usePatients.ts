import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchPatients, searchPatients } from '../api/patientApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { Patient, PatientFilterState } from '../types/patientTypes';

export function usePatients(filters?: PatientFilterState) {
  const { clinicId, isAuthenticated } = useAuth();
  const effectiveClinicId = clinicId ?? '';
  const searchTrimmed = filters?.search?.trim() ?? '';
  const isSearchActive = searchTrimmed.length > 0;

  const listQuery = useQuery<Patient[], Error>({
    queryKey: isSearchActive
      ? queryKeys.patients.search(effectiveClinicId, searchTrimmed)
      : queryKeys.patients.list(effectiveClinicId, {
          billing: filters?.billing !== 'all' ? filters?.billing : undefined,
        }),
    queryFn: () => {
      if (isSearchActive) {
        return searchPatients(effectiveClinicId, searchTrimmed);
      }
      return fetchPatients(effectiveClinicId, { filters });
    },
    enabled: isAuthenticated && Boolean(effectiveClinicId),
    staleTime: 1000 * 60 * 5, // 5 minutes fresh data window
  });

  return {
    patients: listQuery.data ?? [],
    isLoading: listQuery.isLoading,
    isFetching: listQuery.isFetching,
    error: listQuery.error,
    refetch: listQuery.refetch,
    isSearchActive,
  };
}
