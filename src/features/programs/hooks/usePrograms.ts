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
import { AppError } from '@/shared/lib/errors';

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

/**
 * Extracts verified authenticated actor details.
 * Throws AppError if unauthenticated. Never invents a fake actor or fallback identity.
 */
function getAuthenticatedActor(user: ReturnType<typeof useAuth>['user']) {
  if (!user || !user.uid) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب تسجيل الدخول لإجراء هذه العملية.',
    });
  }
  const name = user.displayName?.trim() || user.email?.trim() || user.uid;
  return {
    uid: user.uid,
    name,
    role: user.role,
  };
}

export function useCreateProgram() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateProgramInput) => {
      const actor = getAuthenticatedActor(user);
      return await createProgram(input, actor.uid, actor.name, actor.role);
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
      const actor = getAuthenticatedActor(user);
      return await updateProgram(programId, input, actor.uid, actor.name, actor.role);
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
      const actor = getAuthenticatedActor(user);
      return await toggleProgramActive(programId, active, actor.uid, actor.name, actor.role);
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
      const actor = getAuthenticatedActor(user);
      await deleteProgram(programId, actor.uid, actor.name, actor.role);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: programsQueryKeys.all });
    },
  });
}
