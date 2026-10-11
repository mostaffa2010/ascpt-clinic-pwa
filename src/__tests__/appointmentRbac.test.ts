import { describe, it, expect } from 'vitest';
import { ROLE_PERMISSIONS, hasPermission } from '@/features/auth/types/permissions';

describe('Appointment RBAC Capabilities', () => {
  it('grants admin both appointments:read and appointments:write capabilities', () => {
    const adminPermissions = ROLE_PERMISSIONS.admin;
    expect(hasPermission(adminPermissions, 'appointments:read')).toBe(true);
    expect(hasPermission(adminPermissions, 'appointments:write')).toBe(true);
  });

  it('grants doctor both appointments:read and appointments:write capabilities', () => {
    const doctorPermissions = ROLE_PERMISSIONS.doctor;
    expect(hasPermission(doctorPermissions, 'appointments:read')).toBe(true);
    expect(hasPermission(doctorPermissions, 'appointments:write')).toBe(true);
  });

  it('grants receptionist both appointments:read and appointments:write capabilities', () => {
    const receptionistPermissions = ROLE_PERMISSIONS.receptionist;
    expect(hasPermission(receptionistPermissions, 'appointments:read')).toBe(true);
    expect(hasPermission(receptionistPermissions, 'appointments:write')).toBe(true);
  });

  it('grants accountant appointments:read but strictly restricts appointments:write', () => {
    const accountantPermissions = ROLE_PERMISSIONS.accountant;
    expect(hasPermission(accountantPermissions, 'appointments:read')).toBe(true);
    expect(hasPermission(accountantPermissions, 'appointments:write')).toBe(false);
  });
});
