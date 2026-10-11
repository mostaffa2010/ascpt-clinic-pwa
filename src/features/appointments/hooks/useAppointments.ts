import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchAppointments } from '../api/appointmentApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { Appointment, AppointmentFilterState } from '../types/appointmentTypes';

export function useAppointments(filters?: AppointmentFilterState) {
  const { isAuthenticated } = useAuth();

  const queryKey = filters?.date
    ? queryKeys.appointments.byDate(filters.date)
    : queryKeys.appointments.list({
        date: filters?.date,
        doctorId: filters?.doctorId,
        status: filters?.status,
      });

  const query = useQuery<Appointment[], Error>({
    queryKey,
    queryFn: () => fetchAppointments({ filters }),
    enabled: isAuthenticated,
    staleTime: 1000 * 60 * 2, // 2 minutes fresh window
  });

  return {
    appointments: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
