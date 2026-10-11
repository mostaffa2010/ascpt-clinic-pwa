import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchStaffList,
  fetchStaffPage,
  updateStaffStatus,
  createStaffUser,
  deleteStaffUser,
} from '../api/staffApi';
import type {
  StaffFilter,
  StaffPageOptions,
  CreateStaffInput,
  UpdateStaffStatusInput,
} from '../types/staffTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';

export const staffQueryKeys = {
  all: ['administration', 'staff'] as const,
  list: (filter?: StaffFilter) => ['administration', 'staff', 'list', filter] as const,
  page: (options?: StaffPageOptions) => ['administration', 'staff', 'page', options] as const,
};

export function useStaffList(filter?: StaffFilter) {
  return useQuery({
    queryKey: staffQueryKeys.list(filter),
    queryFn: () => fetchStaffList(filter),
    staleTime: 1000 * 60 * 2, // 2 minutes
  });
}

export function useStaffPage(options?: StaffPageOptions) {
  return useQuery({
    queryKey: staffQueryKeys.page(options),
    queryFn: () => fetchStaffPage(options),
    staleTime: 1000 * 60 * 2, // 2 minutes
  });
}

export function useUpdateStaffStatus() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: UpdateStaffStatusInput) => {
      await updateStaffStatus(
        input,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffQueryKeys.all });
    },
  });
}

export function useCreateStaffUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateStaffInput) => {
      return await createStaffUser(input);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffQueryKeys.all });
    },
  });
}

export function useDeleteStaffUser() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (targetUid: string) => {
      await deleteStaffUser(
        targetUid,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffQueryKeys.all });
    },
  });
}
