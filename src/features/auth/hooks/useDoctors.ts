import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchDoctors, type DoctorSummary } from '../api/userProfileApi';
import { queryKeys } from '@/shared/lib/queryKeys';

/**
 * Hook to retrieve real active clinic doctors and staff from Firestore /users
 * Eliminates hardcoded doctor lists.
 */
export function useDoctors() {
  const { isAuthenticated } = useAuth();

  const query = useQuery<DoctorSummary[], Error>({
    queryKey: queryKeys.auth.doctors(),
    queryFn: () => fetchDoctors(),
    enabled: isAuthenticated,
    staleTime: 1000 * 60 * 15, // 15 minutes fresh window
  });

  return {
    doctors: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
