import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import {
  createAppointment,
  updateAppointment,
  updateAppointmentStatus,
  cancelAppointment,
} from '../api/appointmentApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { AppointmentFormValues } from '../schemas/appointmentSchemas';
import type { AppointmentStatus } from '../types/appointmentTypes';

export function useCreateAppointment() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (values: AppointmentFormValues) =>
      createAppointment(values, user?.displayName || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.all,
      });
    },
  });
}

export function useUpdateAppointment() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: string;
      values: Partial<AppointmentFormValues>;
    }) => updateAppointment(id, values, user?.displayName || undefined),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.detail(variables.id),
      });
    },
  });
}

export function useUpdateAppointmentStatus() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({
      id,
      status,
      meta,
    }: {
      id: string;
      status: AppointmentStatus;
      meta?: { cancellationReason?: string; attendedAt?: string };
    }) => updateAppointmentStatus(id, status, meta, user?.displayName || undefined),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.detail(variables.id),
      });
    },
  });
}

export function useCancelAppointment() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      cancelAppointment(id, reason, user?.displayName || undefined),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.appointments.detail(variables.id),
      });
    },
  });
}
