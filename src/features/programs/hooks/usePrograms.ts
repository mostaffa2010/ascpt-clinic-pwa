import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchProgramCatalog,
  createProgram,
  updateProgram,
  toggleProgramActive,
  deleteProgram,
} from '../api/programsApi';
import type {
  CreateProgramInput,
  UpdateProgramInput,
} from '../types/programTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';

export const programsQueryKeys = {
  all: ['programs'] as const,
  catalog: () => ['programs', 'catalog'] as const,
};

export function useProgramCatalog() {
  return useQuery({
    queryKey: programsQueryKeys.catalog(),
    queryFn: fetchProgramCatalog,
    staleTime: 1000 * 60 * 5, // 5 minutes (stable clinical configuration)
  });
}

export function useCreateProgram() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateProgramInput) => {
      return await createProgram(
        input,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: programsQueryKeys.all });
    },
  });
}

export function useUpdateProgram() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ programId, input }: { programId: string; input: UpdateProgramInput }) => {
      return await updateProgram(
        programId,
        input,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: programsQueryKeys.all });
    },
  });
}

export function useToggleProgramStatus() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ programId, active }: { programId: string; active: boolean }) => {
      return await toggleProgramActive(
        programId,
        active,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: programsQueryKeys.all });
    },
  });
}

export function useDeleteProgram() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (programId: string) => {
      await deleteProgram(
        programId,
        user?.uid || 'admin',
        user?.displayName || 'مدير المركز'
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: programsQueryKeys.all });
    },
  });
}
