import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchPatientById } from '../api/patientApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { Patient } from '../types/patientTypes';

export function usePatient(patientId?: string) {
  const { isAuthenticated } = useAuth();
  const effectivePatientId = patientId ?? '';

  const detailQuery = useQuery<Patient, Error>({
    queryKey: queryKeys.patients.detail(effectivePatientId),
    queryFn: () => fetchPatientById(effectivePatientId),
    enabled: isAuthenticated && Boolean(effectivePatientId),
    staleTime: 1000 * 60 * 10, // 10 minutes cache lifespan
  });

  return {
    patient: detailQuery.data ?? null,
    isLoading: detailQuery.isLoading,
    isFetching: detailQuery.isFetching,
    error: detailQuery.error,
    refetch: detailQuery.refetch,
  };
}
