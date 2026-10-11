import { z } from 'zod';

export const tenantStatusSchema = z.enum(['active', 'suspended', 'trial']);

/**
 * Strict Zod Schema for tenant clinic configuration.
 * Validates tenant metadata fetched from the database.
 */
export const tenantConfigSchema = z.object({
  clinicId: z.string().min(1, 'clinicId is required'),
  clinicName: z.string().min(1, 'clinicName is required'),
  shortName: z.string().optional(),
  status: tenantStatusSchema.default('active'),
  logoUrl: z.string().optional(),
  primaryColor: z.string().optional(),
  directorName: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
});

export type TenantConfigDto = z.infer<typeof tenantConfigSchema>;
