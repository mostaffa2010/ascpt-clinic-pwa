import { describe, it, expect } from 'vitest';
import {
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  ROLE_PERMISSIONS,
  type Permission,
} from '@/features/auth/types/permissions';

describe('RBAC Capability Permissions Utilities', () => {
  const doctorPermissions = ROLE_PERMISSIONS.doctor;
  const receptionistPermissions = ROLE_PERMISSIONS.receptionist;

  it('correctly grants permission when capability is present', () => {
    expect(hasPermission(doctorPermissions, 'clinical:read')).toBe(true);
    expect(hasPermission(doctorPermissions, 'clinical:write')).toBe(true);
    expect(hasPermission(receptionistPermissions, 'patients:write')).toBe(true);
  });

  it('correctly denies permission when capability is absent', () => {
    // Doctors cannot manage users or settings
    expect(hasPermission(doctorPermissions, 'users:manage')).toBe(false);
    expect(hasPermission(doctorPermissions, 'settings:manage')).toBe(false);

    // Receptionists cannot write clinical sheets
    expect(hasPermission(receptionistPermissions, 'clinical:write')).toBe(false);
  });

  it('correctly evaluates hasAnyPermission', () => {
    const requiredPerms: Permission[] = ['users:manage', 'clinical:read'];

    // Doctor has clinical:read, so at least one is satisfied
    expect(hasAnyPermission(doctorPermissions, requiredPerms)).toBe(true);

    // Neither is possessed by receptionist
    expect(hasAnyPermission(receptionistPermissions, ['users:manage', 'clinical:write'])).toBe(
      false
    );
  });

  it('correctly evaluates hasAllPermissions', () => {
    const doctorClinicalPerms: Permission[] = ['patients:read', 'clinical:read', 'clinical:write'];
    expect(hasAllPermissions(doctorPermissions, doctorClinicalPerms)).toBe(true);

    const doctorAndAdminPerms: Permission[] = ['clinical:read', 'users:manage'];
    expect(hasAllPermissions(doctorPermissions, doctorAndAdminPerms)).toBe(false);
  });

  it('handles undefined or empty permission arrays safely', () => {
    expect(hasPermission(undefined, 'patients:read')).toBe(false);
    expect(hasAnyPermission(undefined, ['patients:read'])).toBe(false);
    expect(hasAllPermissions(undefined, ['patients:read'])).toBe(false);
    expect(hasAnyPermission([], ['patients:read'])).toBe(false);
    expect(hasAllPermissions([], ['patients:read'])).toBe(false);
  });
});
