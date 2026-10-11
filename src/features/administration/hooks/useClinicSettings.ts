import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchClinicSettings, updateClinicSettings } from '../api/clinicSettingsApi';
import type { UpdateClinicSettingsInput } from '../types/clinicSettingsTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';

export const clinicSettingsQueryKeys = {
  all: ['administration', 'clinicSettings'] as const,
};

export function useClinicSettings() {
  return useQuery({
    queryKey: clinicSettingsQueryKeys.all,
    queryFn: () => fetchClinicSettings(),
    staleTime: 1000 * 60 * 5, // 5 minutes
  });
}

export function useUpdateClinicSettings() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: UpdateClinicSettingsInput) => {
      return await updateClinicSettings(
        input,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clinicSettingsQueryKeys.all });
    },
  });
}
