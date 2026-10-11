import { describe, it, expect } from 'vitest';
import { ROLE_PERMISSIONS, hasPermission } from '@/features/auth/types/permissions';

describe('Clinical RBAC Capabilities', () => {
  it('grants admin both clinical:read and clinical:write capabilities', () => {
    const adminPermissions = ROLE_PERMISSIONS.admin;
    expect(hasPermission(adminPermissions, 'clinical:read')).toBe(true);
    expect(hasPermission(adminPermissions, 'clinical:write')).toBe(true);
  });

  it('grants doctor both clinical:read and clinical:write capabilities', () => {
    const doctorPermissions = ROLE_PERMISSIONS.doctor;
    expect(hasPermission(doctorPermissions, 'clinical:read')).toBe(true);
    expect(hasPermission(doctorPermissions, 'clinical:write')).toBe(true);
  });

  it('strictly restricts receptionist from clinical:read and clinical:write capabilities', () => {
    const receptionistPermissions = ROLE_PERMISSIONS.receptionist;
    expect(hasPermission(receptionistPermissions, 'clinical:read')).toBe(false);
    expect(hasPermission(receptionistPermissions, 'clinical:write')).toBe(false);
  });

  it('strictly restricts accountant from clinical:read and clinical:write capabilities', () => {
    const accountantPermissions = ROLE_PERMISSIONS.accountant;
    expect(hasPermission(accountantPermissions, 'clinical:read')).toBe(false);
    expect(hasPermission(accountantPermissions, 'clinical:write')).toBe(false);
  });
});
