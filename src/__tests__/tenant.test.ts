import { describe, it, expect, vi } from 'vitest';
import { tenantConfigSchema } from '@/features/tenant/schemas/tenantSchemas';
import { fetchTenantConfig } from '@/features/tenant/api/tenantApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import { AppError } from '@/shared/lib/errors';

describe('Tenant Schema & API Validation', () => {
  it('successfully validates valid tenant clinic data', () => {
    const rawData = {
      clinicId: 'ascpt-alex-01',
      clinicName: 'المركز التخصصي للعلاج الطبيعي',
      shortName: 'ASCPT',
      status: 'active',
      directorName: 'د. حسني الجويلي',
      phone: '0100000000',
    };

    const result = tenantConfigSchema.safeParse(rawData);
    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.clinicName).toBe('المركز التخصصي للعلاج الطبيعي');
      expect(result.data.status).toBe('active');
    }
  });

  it('rejects tenant data with an empty clinicId', () => {
    const rawData = {
      clinicId: '',
      clinicName: 'عيادة بدون معرف',
    };

    const result = tenantConfigSchema.safeParse(rawData);
    expect(result.success).toBe(false);
  });

  it('rejects tenant data with an empty clinicName', () => {
    const rawData = {
      clinicId: 'clinic-123',
      clinicName: '',
    };

    const result = tenantConfigSchema.safeParse(rawData);
    expect(result.success).toBe(false);
  });

  it('rejects tenant data with an invalid status enum', () => {
    const rawData = {
      clinicId: 'clinic-123',
      clinicName: 'المركز التخصصي',
      status: 'non_existent_status',
    };

    const result = tenantConfigSchema.safeParse(rawData);
    expect(result.success).toBe(false);
  });

  it('rejects empty or blank clinicId in fetchTenantConfig API call', async () => {
    await expect(fetchTenantConfig('')).rejects.toThrow();
    await expect(fetchTenantConfig('   ')).rejects.toThrow();
  });

  it('throws an explicit not-found AppError when tenant config is missing (no silent fallback)', async () => {
    vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

    try {
      await fetchTenantConfig('missing-clinic-id');
      expect.fail('Should have thrown AppError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.category).toBe('not-found');
      expect(appErr.code).toBe('tenant-config-not-found');
    }
  });

  it('throws a validation AppError when tenant config document is malformed', async () => {
    vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
      // Missing clinicName
      phone: '0123456789',
    });

    try {
      await fetchTenantConfig('malformed-clinic-id');
      expect.fail('Should have thrown AppError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.category).toBe('validation');
      expect(appErr.code).toBe('invalid-tenant-schema');
    }
  });
});
