import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { fetchTenantConfig } from '../api/tenantApi';
import { queryKeys } from '@/shared/lib/queryKeys';
import type { TenantContextValue, TenantStatus } from '../types/tenantTypes';

/**
 * Custom hook to access the active clinic/tenant context.
 *
 * Tenant identity is derived strictly from the authenticated user's profile.
 * Server state is orchestrated and cached via TanStack Query.
 */
export function useTenant(): TenantContextValue {
  const { user, isLoading: isAuthLoading } = useAuth();
  const clinicId = user?.clinicId ?? '';

  const {
    data: config,
    isLoading: isTenantLoading,
    error,
  } = useQuery({
    queryKey: queryKeys.tenant.detail(clinicId),
    queryFn: () => fetchTenantConfig(clinicId),
    enabled: !!clinicId && !isAuthLoading,
    staleTime: 1000 * 60 * 60 * 24, // 24 hours per DATA_ARCHITECTURE.md
  });

  const tenantStatus: TenantStatus = config
    ? config.status
    : error
    ? 'invalid'
    : 'unknown';

  return {
    clinicId,
    clinicName: config?.clinicName ?? '',
    shortName: config?.shortName,
    status: tenantStatus,
    config: config ?? null,
    isLoading: isAuthLoading || (!!clinicId && isTenantLoading),
    error: (error as Error) ?? null,
  };
}
