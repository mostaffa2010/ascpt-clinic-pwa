import { getDocument } from '@/shared/lib/firebase/firestoreAdapter';
import { tenantConfigSchema, type TenantConfigDto } from '../schemas/tenantSchemas';
import { AppError, normalizeError } from '@/shared/lib/errors';

/**
 * Fetches and validates tenant clinic configuration from Firestore
 *
 * Direct database access passes through generic firestoreAdapter and Zod validation.
 * Tenant identity originates exclusively from the authenticated user.
 */
export async function fetchTenantConfig(clinicId: string): Promise<TenantConfigDto> {
  if (!clinicId || typeof clinicId !== 'string' || clinicId.trim() === '') {
    throw new AppError({
      category: 'validation',
      code: 'invalid-clinic-id',
      message: 'معرف العيادة (clinicId) غير صالح أو غير محدد.',
    });
  }

  try {
    const rawData = await getDocument<Record<string, unknown>>('clinic_settings', clinicId);

    if (!rawData) {
      // Fallback: If no custom branding doc exists for this clinicId, provide clean baseline
      return {
        clinicId,
        clinicName: 'المركز التخصصي',
        status: 'active',
      };
    }

    const parseResult = tenantConfigSchema.safeParse({
      clinicId,
      ...rawData,
    });

    if (!parseResult.success) {
      const issueDetails = parseResult.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join(', ');

      throw new AppError({
        category: 'validation',
        code: 'invalid-tenant-schema',
        message: `بيانات العيادة غير مطابقة للمواصفات (${issueDetails})`,
      });
    }

    return parseResult.data;
  } catch (error) {
    throw normalizeError(error);
  }
}
