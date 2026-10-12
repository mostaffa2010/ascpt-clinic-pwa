import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchClaims,
  fetchClaimById,
  createInsuranceClaim,
  updateClaimStatus,
  voidInsuranceClaim,
} from '../api/insuranceClaimsApi';
import type {
  CreateInsuranceClaimInput,
  UpdateClaimStatusInput,
  VoidInsuranceClaimInput,
  InsuranceClaimFilters,
  InsuranceClaim,
} from '../types/insuranceClaimTypes';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { AppError } from '@/shared/lib/errors';

export const insuranceClaimsQueryKeys = {
  all: ['insurance', 'claims'] as const,
  list: (filters?: InsuranceClaimFilters, limitCount?: number) =>
    ['insurance', 'claims', 'list', filters, limitCount] as const,
  detail: (claimId: string) => ['insurance', 'claims', 'detail', claimId] as const,
};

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

/**
 * Hook to retrieve paginated insurance claims with optional filtering.
 */
export function useInsuranceClaims(filters?: InsuranceClaimFilters, limitCount: number = 25) {
  return useQuery({
    queryKey: insuranceClaimsQueryKeys.list(filters, limitCount),
    queryFn: () => fetchClaims({ filters, limitCount }),
    staleTime: 60 * 1000,
  });
}

/**
 * Hook to retrieve a single claim by its document ID.
 */
export function useInsuranceClaim(claimId: string) {
  return useQuery({
    queryKey: insuranceClaimsQueryKeys.detail(claimId),
    queryFn: () => fetchClaimById(claimId),
    enabled: Boolean(claimId && claimId.trim()),
    staleTime: 60 * 1000,
  });
}

/**
 * Hook to create a new insurance claim.
 */
export function useCreateInsuranceClaim() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateInsuranceClaimInput): Promise<InsuranceClaim> => {
      const actor = getAuthenticatedActor(user);
      return createInsuranceClaim(input, actor);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
    },
  });
}

/**
 * Hook to update an insurance claim's status.
 */
export function useUpdateClaimStatus() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: UpdateClaimStatusInput): Promise<InsuranceClaim> => {
      const actor = getAuthenticatedActor(user);
      return updateClaimStatus(input, actor);
    },
    onSuccess: (updatedClaim) => {
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
      queryClient.setQueryData(
        insuranceClaimsQueryKeys.detail(updatedClaim.id),
        updatedClaim
      );
    },
  });
}

/**
 * Hook to void an insurance claim.
 */
export function useVoidInsuranceClaim() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: VoidInsuranceClaimInput): Promise<InsuranceClaim> => {
      const actor = getAuthenticatedActor(user);
      return voidInsuranceClaim(input, actor);
    },
    onSuccess: (updatedClaim) => {
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
      queryClient.setQueryData(
        insuranceClaimsQueryKeys.detail(updatedClaim.id),
        updatedClaim
      );
    },
  });
}
