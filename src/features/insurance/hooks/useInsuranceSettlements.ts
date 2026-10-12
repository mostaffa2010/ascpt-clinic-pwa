import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchSettlements,
  fetchSettlementById,
  recordInsuranceSettlement,
  voidInsuranceSettlement,
  recoverInsuranceSettlementReconciliation,
} from '../api/insuranceSettlementsApi';
import type {
  RecordInsuranceSettlementInput,
  VoidInsuranceSettlementInput,
  InsuranceSettlementFilters,
  InsuranceSettlement,
} from '../types/insuranceSettlementTypes';
import { insuranceClaimsQueryKeys } from './useInsuranceClaims';
import { financeQueryKeys } from '@/features/finance/hooks/useFinance';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { AppError } from '@/shared/lib/errors';

export const insuranceSettlementsQueryKeys = {
  all: ['insurance', 'settlements'] as const,
  list: (filters?: InsuranceSettlementFilters, limitCount?: number) =>
    ['insurance', 'settlements', 'list', filters, limitCount] as const,
  detail: (settlementId: string) => ['insurance', 'settlements', 'detail', settlementId] as const,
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
 * Hook to retrieve paginated insurance settlements.
 */
export function useInsuranceSettlements(
  filters?: InsuranceSettlementFilters,
  limitCount: number = 25
) {
  return useQuery({
    queryKey: insuranceSettlementsQueryKeys.list(filters, limitCount),
    queryFn: () => fetchSettlements({ filters, limitCount }),
    staleTime: 60 * 1000,
  });
}

/**
 * Hook to retrieve a single settlement by document ID.
 */
export function useInsuranceSettlement(settlementId: string) {
  return useQuery({
    queryKey: insuranceSettlementsQueryKeys.detail(settlementId),
    queryFn: () => fetchSettlementById(settlementId),
    enabled: Boolean(settlementId && settlementId.trim()),
    staleTime: 60 * 1000,
  });
}

/**
 * Hook to record a new insurance settlement payment.
 */
export function useRecordInsuranceSettlement() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: RecordInsuranceSettlementInput): Promise<InsuranceSettlement> => {
      const actor = getAuthenticatedActor(user);
      return recordInsuranceSettlement(input, actor);
    },
    onSuccess: (savedSettlement) => {
      // Invalidate settlements
      queryClient.invalidateQueries({ queryKey: insuranceSettlementsQueryKeys.all });
      // Invalidate claims (since settlement updates claim balance & status)
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
      // Invalidate finance (since settlement posts financial transaction & alters drawer/revenue)
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });

      if (savedSettlement.claimId) {
        queryClient.invalidateQueries({
          queryKey: insuranceClaimsQueryKeys.detail(savedSettlement.claimId),
        });
      }
    },
  });
}

/**
 * Hook to void an insurance settlement.
 */
export function useVoidInsuranceSettlement() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: VoidInsuranceSettlementInput): Promise<InsuranceSettlement> => {
      const actor = getAuthenticatedActor(user);
      return voidInsuranceSettlement(input, actor);
    },
    onSuccess: (voidedSettlement) => {
      queryClient.invalidateQueries({ queryKey: insuranceSettlementsQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });

      if (voidedSettlement.claimId) {
        queryClient.invalidateQueries({
          queryKey: insuranceClaimsQueryKeys.detail(voidedSettlement.claimId),
        });
      }
    },
  });
}

/**
 * Hook to recover an uncompleted settlement reconciliation.
 */
export function useRecoverSettlementReconciliation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (settlementId: string) => {
      const actor = getAuthenticatedActor(user);
      return recoverInsuranceSettlementReconciliation(settlementId, actor);
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: insuranceSettlementsQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: insuranceClaimsQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: financeQueryKeys.all });
      if (result.claim?.id) {
        queryClient.invalidateQueries({
          queryKey: insuranceClaimsQueryKeys.detail(result.claim.id),
        });
      }
    },
  });
}

