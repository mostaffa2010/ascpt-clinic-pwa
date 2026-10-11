import { describe, it, expect } from 'vitest';
import { tenantConfigSchema } from '@/features/tenant/schemas/tenantSchemas';
import { fetchTenantConfig } from '@/features/tenant/api/tenantApi';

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

  it('rejects empty or blank clinicId in fetchTenantConfig API call', async () => {
    await expect(fetchTenantConfig('')).rejects.toThrow();
    await expect(fetchTenantConfig('   ')).rejects.toThrow();
  });
});
