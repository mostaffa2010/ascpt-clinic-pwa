import { describe, it, expect } from 'vitest';
import { userProfileSchema } from '@/features/auth/schemas/userProfileSchemas';

describe('User Profile Schema Validation', () => {
  it('successfully validates a well-formed Firestore user profile document', () => {
    const rawData = {
      uid: 'doc-user-456',
      name: 'د. حسني أحمد الجويلي',
      email: 'hosny@clinic.com',
      role: 'doctor',
      active: true,
      clinicId: 'ascpt-main-branch',
      shift: 'sat_mon_wed',
      seniorityLevel: 'consultant',
      canExamine: true,
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.name).toBe('د. حسني أحمد الجويلي');
      expect(result.data.role).toBe('doctor');
      expect(result.data.clinicId).toBe('ascpt-main-branch');
    }
  });

  it('accepts a profile document where clinicId is omitted (isolated Firebase project boundary)', () => {
    const rawData = {
      uid: 'user-789',
      name: 'موظف استقبال',
      email: 'reception@clinic.com',
      role: 'receptionist',
      active: true,
      // clinicId is omitted as per SaaS architecture
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.clinicId).toBeUndefined();
      expect(result.data.name).toBe('موظف استقبال');
    }
  });

  it('rejects an invalid profile document with an invalid role', () => {
    const rawData = {
      uid: 'user-000',
      name: 'مخترق محتمل',
      email: 'hacker@clinic.com',
      role: 'super_root_admin', // Invalid role enum!
      clinicId: 'ascpt-main',
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(false);
  });

  it('accepts valid canonical custom permissions', () => {
    const rawData = {
      uid: 'doc-user-123',
      name: 'د. سارة فوزي',
      email: 'sara@clinic.com',
      role: 'doctor',
      active: true,
      clinicId: 'ascpt-branch-01',
      customPermissions: ['finance:read', 'finance:write'],
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.customPermissions).toEqual(['finance:read', 'finance:write']);
    }
  });

  it('rejects unknown or invalid custom permission strings at the Zod boundary', () => {
    const rawData = {
      uid: 'doc-user-123',
      name: 'د. سارة فوزي',
      email: 'sara@clinic.com',
      role: 'doctor',
      active: true,
      clinicId: 'ascpt-branch-01',
      customPermissions: ['finance:read', 'arbitrary:god_mode'], // Invalid permission!
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.includes('customPermissions'));
      expect(issue).toBeDefined();
    }
  });

  it('rejects malformed non-string custom permissions array', () => {
    const rawData = {
      uid: 'doc-user-123',
      name: 'د. سارة فوزي',
      email: 'sara@clinic.com',
      role: 'doctor',
      active: true,
      clinicId: 'ascpt-branch-01',
      customPermissions: [123, null],
    };

    const result = userProfileSchema.safeParse(rawData);
    expect(result.success).toBe(false);
  });
});
