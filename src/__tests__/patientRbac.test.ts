import { describe, it, expect } from 'vitest';
import { ROLE_PERMISSIONS, hasPermission } from '@/features/auth/types/permissions';

describe('Patient RBAC Capabilities', () => {
  it('grants admin both patients:read and patients:write capabilities', () => {
    const adminPermissions = ROLE_PERMISSIONS.admin;
    expect(hasPermission(adminPermissions, 'patients:read')).toBe(true);
    expect(hasPermission(adminPermissions, 'patients:write')).toBe(true);
  });

  it('grants doctor patients:read but restricts patients:write', () => {
    const doctorPermissions = ROLE_PERMISSIONS.doctor;
    expect(hasPermission(doctorPermissions, 'patients:read')).toBe(true);
    expect(hasPermission(doctorPermissions, 'patients:write')).toBe(false);
  });

  it('grants receptionist both patients:read and patients:write capabilities', () => {
    const receptionistPermissions = ROLE_PERMISSIONS.receptionist;
    expect(hasPermission(receptionistPermissions, 'patients:read')).toBe(true);
    expect(hasPermission(receptionistPermissions, 'patients:write')).toBe(true);
  });

  it('grants accountant patients:read but restricts patients:write', () => {
    const accountantPermissions = ROLE_PERMISSIONS.accountant;
    expect(hasPermission(accountantPermissions, 'patients:read')).toBe(true);
    expect(hasPermission(accountantPermissions, 'patients:write')).toBe(false);
  });
});
