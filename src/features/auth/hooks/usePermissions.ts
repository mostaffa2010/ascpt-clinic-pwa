import { useMemo } from 'react';
import { useAuth } from './useAuth';
import {
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  type Permission,
  type UserRole,
} from '../types/permissions';

export interface UsePermissionsResult {
  role: UserRole | null;
  permissions: Permission[];
  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: readonly Permission[]) => boolean;
  hasAllPermissions: (permissions: readonly Permission[]) => boolean;
}

/**
 * Accesses capability-oriented RBAC permissions for the active user.
 * Components must NEVER implement ad-hoc role string comparisons.
 */
export function usePermissions(): UsePermissionsResult {
  const { role, permissions } = useAuth();

  return useMemo(() => {
    return {
      role,
      permissions,
      hasPermission: (permission: Permission) => hasPermission(permissions, permission),
      hasAnyPermission: (targetPerms: readonly Permission[]) =>
        hasAnyPermission(permissions, targetPerms),
      hasAllPermissions: (targetPerms: readonly Permission[]) =>
        hasAllPermissions(permissions, targetPerms),
    };
  }, [role, permissions]);
}
