import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchAppointmentById } from '../api/appointmentApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { Appointment } from '../types/appointmentTypes';

export function useAppointment(id: string | undefined) {
  const { isAuthenticated } = useAuth();

  const query = useQuery<Appointment, Error>({
    queryKey: id ? queryKeys.appointments.detail(id) : ['appointments', 'detail', 'none'],
    queryFn: () => {
      if (!id) throw new Error('معرف الموعد مطلوب');
      return fetchAppointmentById(id);
    },
    enabled: isAuthenticated && Boolean(id),
    staleTime: 1000 * 60 * 5,
  });

  return {
    appointment: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
