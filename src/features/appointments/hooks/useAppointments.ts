import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { resolveAppointmentsForDate, fetchAppointments } from '../api/appointmentApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type {
  AppointmentMaster,
  AppointmentOccurrence,
  AppointmentFilterState,
} from '../types/appointmentTypes';

export function useAppointments(filters?: AppointmentFilterState) {
  const { isAuthenticated } = useAuth();
  const dateStr = filters?.date;

  const queryKey = dateStr
    ? queryKeys.appointments.occurrences(dateStr)
    : queryKeys.appointments.list({
        doctorId: filters?.doctorId,
        status: filters?.status,
      });

  const query = useQuery<AppointmentOccurrence[] | AppointmentMaster[], Error>({
    queryKey,
    queryFn: async () => {
      if (dateStr) {
        let occs = await resolveAppointmentsForDate(dateStr);

        if (filters?.doctorId) {
          occs = occs.filter((o) => o.doctorId === filters.doctorId);
        }
        if (filters?.status && filters.status !== 'all') {
          occs = occs.filter((o) => o.status === filters.status);
        }
        if (filters?.search?.trim()) {
          const q = filters.search.trim().toLowerCase();
          occs = occs.filter(
            (o) =>
              o.patientName.toLowerCase().includes(q) ||
              o.doctorName.toLowerCase().includes(q) ||
              (o.patientPhone && o.patientPhone.includes(q))
          );
        }
        return occs;
      }

      return await fetchAppointments({ filters });
    },
    enabled: isAuthenticated,
    staleTime: 1000 * 60 * 2, // 2 minutes fresh window
  });

  const data = query.data ?? [];
  const isOccurrencesList = Boolean(dateStr);

  const occurrences: AppointmentOccurrence[] = isOccurrencesList
    ? (data as AppointmentOccurrence[])
    : [];

  const appointments: AppointmentMaster[] = isOccurrencesList
    ? (data as AppointmentOccurrence[]).map((o) => o.sourceMaster)
    : (data as AppointmentMaster[]);

  return {
    occurrences,
    appointments,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
