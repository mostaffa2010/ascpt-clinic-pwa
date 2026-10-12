import { z } from 'zod';

export const ALL_ROLES = ['admin', 'doctor', 'receptionist'] as const;
export const userRoleSchema = z.enum(ALL_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const ALL_PERMISSIONS = [
  'patients:read',
  'patients:write',
  'appointments:read',
  'appointments:write',
  'clinical:read',
  'clinical:write',
  'finance:read',
  'finance:write',
  'insurance:read',
  'insurance:write',
  'users:manage',
  'settings:manage',
  'audit:read',
] as const;

export const permissionSchema = z.enum(ALL_PERMISSIONS);
export type Permission = z.infer<typeof permissionSchema>;

/**
 * Canonical Role-to-Permissions Mapping for ASCPT 2.0
 */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: [
    'patients:read',
    'patients:write',
    'appointments:read',
    'appointments:write',
    'clinical:read',
    'clinical:write',
    'finance:read',
    'finance:write',
    'insurance:read',
    'insurance:write',
    'users:manage',
    'settings:manage',
    'audit:read',
  ],
  doctor: [
    'patients:read',
    'appointments:read',
    'appointments:write',
    'clinical:read',
    'clinical:write',
    'insurance:read',
  ],
  receptionist: [
    'patients:read',
    'patients:write',
    'appointments:read',
    'appointments:write',
    'finance:write', // Reception registers patient cash payments at desk
    'insurance:read',
    'insurance:write',
  ],
};

/**
 * Checks if a given permission set contains the specified capability
 */
export function hasPermission(
  userPermissions: readonly Permission[] | undefined,
  permission: Permission
): boolean {
  if (!userPermissions) return false;
  return userPermissions.includes(permission);
}

/**
 * Checks if the user has AT LEAST ONE of the required permissions
 */
export function hasAnyPermission(
  userPermissions: readonly Permission[] | undefined,
  permissions: readonly Permission[]
): boolean {
  if (!userPermissions || permissions.length === 0) return false;
  return permissions.some((p) => userPermissions.includes(p));
}

/**
 * Checks if the user has ALL of the required permissions
 */
export function hasAllPermissions(
  userPermissions: readonly Permission[] | undefined,
  permissions: readonly Permission[]
): boolean {
  if (!userPermissions || permissions.length === 0) return false;
  return permissions.every((p) => userPermissions.includes(p));
}
