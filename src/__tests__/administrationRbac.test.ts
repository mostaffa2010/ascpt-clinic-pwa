import { describe, it, expect } from 'vitest';
import {
  ALL_ROLES,
  ROLE_PERMISSIONS,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
} from '@/features/auth/types/permissions';

describe('Administration Canonical RBAC Model', () => {
  it('confirms the canonical active role model contains exactly 3 production roles', () => {
    expect(ALL_ROLES).toEqual(['admin', 'doctor', 'receptionist']);
    expect(ALL_ROLES).not.toContain('accountant');
  });

  it('grants admin full administrative and audit capabilities', () => {
    const adminPermissions = ROLE_PERMISSIONS.admin;
    expect(hasPermission(adminPermissions, 'users:manage')).toBe(true);
    expect(hasPermission(adminPermissions, 'settings:manage')).toBe(true);
    expect(hasPermission(adminPermissions, 'audit:read')).toBe(true);
    expect(hasAllPermissions(adminPermissions, ['users:manage', 'settings:manage', 'audit:read'])).toBe(true);
  });

  it('strictly prohibits doctors from administrative management capabilities', () => {
    const doctorPermissions = ROLE_PERMISSIONS.doctor;
    expect(hasPermission(doctorPermissions, 'users:manage')).toBe(false);
    expect(hasPermission(doctorPermissions, 'settings:manage')).toBe(false);
    expect(hasPermission(doctorPermissions, 'audit:read')).toBe(false);
    expect(hasAnyPermission(doctorPermissions, ['users:manage', 'settings:manage', 'audit:read'])).toBe(false);
  });

  it('strictly prohibits receptionists from administrative management capabilities', () => {
    const receptionPermissions = ROLE_PERMISSIONS.receptionist;
    expect(hasPermission(receptionPermissions, 'users:manage')).toBe(false);
    expect(hasPermission(receptionPermissions, 'settings:manage')).toBe(false);
    expect(hasPermission(receptionPermissions, 'audit:read')).toBe(false);
    expect(hasAnyPermission(receptionPermissions, ['users:manage', 'settings:manage', 'audit:read'])).toBe(false);
  });
});
