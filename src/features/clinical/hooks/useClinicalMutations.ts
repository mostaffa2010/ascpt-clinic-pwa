/**
 * ASCPT 2.0 Clinical Mutations Hooks
 *
 * Implements server-confirmed mutations for sensitive medical operations.
 * Strictly NO blind optimistic updates.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import {
  createClinicalSession,
  updateClinicalSession,
  deleteClinicalSession,
} from '../api/clinicalSessionApi';
import { updateClinicalProfile } from '../api/clinicalProfileApi';
import type {
  CreateClinicalSessionFormValues,
  UpdateClinicalSessionFormValues,
} from '../schemas/clinicalSessionSchemas';
import type { ClinicalProfileFormValues } from '../schemas/clinicalProfileSchemas';
import { queryKeys } from '@/shared/lib/queryKeys';

export function useCreateClinicalSession() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateClinicalSessionFormValues) =>
      createClinicalSession(input, user?.displayName || undefined),
    onSuccess: (newSession) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.patientHistory(newSession.patientId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.detail(newSession.patientId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.dailyQueue(newSession.date),
      });
      if (newSession.doctorId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.clinical.doctorDailyQueue(newSession.doctorId, newSession.date),
        });
      }
    },
  });
}

export function useUpdateClinicalSession() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({
      sessionId,
      updates,
    }: {
      sessionId: string;
      updates: UpdateClinicalSessionFormValues;
    }) => updateClinicalSession(sessionId, updates, user?.displayName || undefined),
    onSuccess: (updatedSession) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.sessionDetail(updatedSession.id),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.patientHistory(updatedSession.patientId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.dailyQueue(updatedSession.date),
      });
    },
  });
}

export function useDeleteClinicalSession() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ sessionId }: { sessionId: string }) =>
      deleteClinicalSession(sessionId, user?.displayName || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.all,
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.all,
      });
    },
  });
}

export function useUpdateClinicalProfile() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({
      patientId,
      profile,
    }: {
      patientId: string;
      profile: ClinicalProfileFormValues;
    }) => updateClinicalProfile(patientId, profile, user?.displayName || undefined),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.clinical.patientProfile(variables.patientId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.patients.detail(variables.patientId),
      });
    },
  });
}

export function useClinicalMutations() {
  const createMutation = useCreateClinicalSession();
  const updateMutation = useUpdateClinicalSession();
  const deleteMutation = useDeleteClinicalSession();
  const updateProfileMutation = useUpdateClinicalProfile();

  return {
    useCreateClinicalSession: () => createMutation,
    useUpdateClinicalSession: () => updateMutation,
    useDeleteClinicalSession: () => deleteMutation,
    useUpdateClinicalProfile: () => updateProfileMutation,
    createSession: createMutation,
    updateSession: updateMutation,
    deleteSession: deleteMutation,
    updateProfile: updateProfileMutation,
  };
}
