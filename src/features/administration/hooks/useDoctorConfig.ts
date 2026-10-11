import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchDoctorProfile, updateDoctorConfig } from '../api/staffApi';
import type { UpdateDoctorConfigInput } from '../types/doctorTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { staffQueryKeys } from './useStaff';

export const doctorQueryKeys = {
  all: ['administration', 'doctor'] as const,
  detail: (id: string) => ['administration', 'doctor', id] as const,
};

export function useDoctorProfile(doctorId: string) {
  return useQuery({
    queryKey: doctorQueryKeys.detail(doctorId),
    queryFn: () => fetchDoctorProfile(doctorId),
    enabled: Boolean(doctorId),
    staleTime: 1000 * 60 * 2,
  });
}

export function useUpdateDoctorConfig() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: UpdateDoctorConfigInput) => {
      await updateDoctorConfig(
        input,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: doctorQueryKeys.detail(variables.targetUid) });
      queryClient.invalidateQueries({ queryKey: staffQueryKeys.all });
    },
  });
}
