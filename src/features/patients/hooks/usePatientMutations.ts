import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { createPatient, updatePatient } from '../api/patientApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { PatientFormValues } from '../schemas/patientSchemas';

export function useCreatePatient() {
  const queryClient = useQueryClient();
  const { clinicId, user } = useAuth();

  return useMutation({
    mutationFn: (values: PatientFormValues) =>
      createPatient(values, user?.displayName || undefined, clinicId || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.all,
      });
    },
  });
}

export function useUpdatePatient() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({
      patientId,
      values,
    }: {
      patientId: string;
      values: Partial<PatientFormValues>;
    }) => updatePatient(patientId, values, user?.displayName || undefined),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.detail(variables.patientId),
      });
    },
  });
}
