import type { TenantConfigDto } from '../schemas/tenantSchemas';

export type TenantStatus = 'active' | 'suspended' | 'trial' | 'invalid' | 'unknown';

/**
 * Tenant / Clinic Context Contract
 * Source of truth is the authenticated user's resolved profile, NEVER URL or localStorage.
 */
export interface TenantContextValue {
  clinicId: string;
  clinicName: string;
  shortName?: string;
  status: TenantStatus;
  config: TenantConfigDto | null;
  isLoading: boolean;
  error: Error | null;
}
