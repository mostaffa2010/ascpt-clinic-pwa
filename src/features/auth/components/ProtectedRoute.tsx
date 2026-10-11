import { type ReactNode } from 'react';
import { Navigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { usePermissions } from '../hooks/usePermissions';
import type { Permission, UserRole } from '../types/permissions';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';

export interface ProtectedRouteProps {
  requiredRole?: UserRole | UserRole[];
  requiredPermission?: Permission;
  requiredAnyPermission?: readonly Permission[];
  children?: ReactNode;
}

/**
 * Route guard component enforcing authentication, profile resolution, and RBAC permissions.
 */
export function ProtectedRoute({
  requiredRole,
  requiredPermission,
  requiredAnyPermission,
  children,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, role } = useAuth();
  const { hasPermission, hasAnyPermission } = usePermissions();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500 font-medium">جاري التحقق من الصلاحيات والبيانات...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Check role requirement
  if (requiredRole) {
    const roles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    if (!role || !roles.includes(role)) {
      return (
        <div className="max-w-md mx-auto my-12 p-4">
          <Alert variant="error" title="غير مصرح">
            ليس لديك الدور الوظيفي المطلوب للوصول إلى هذه الصفحة.
          </Alert>
        </div>
      );
    }
  }

  // Check single permission requirement
  if (requiredPermission && !hasPermission(requiredPermission)) {
    return (
      <div className="max-w-md mx-auto my-12 p-4">
        <Alert variant="error" title="صلاحيات غير كافية">
          حسابك لا يمتلك الصلاحية المطلوبة ({requiredPermission}) لإتمام هذا الإجراء.
        </Alert>
      </div>
    );
  }

  // Check any permission requirement
  if (requiredAnyPermission && !hasAnyPermission(requiredAnyPermission)) {
    return (
      <div className="max-w-md mx-auto my-12 p-4">
        <Alert variant="error" title="صلاحيات غير كافية">
          حسابك لا يمتلك أي من الصلاحيات المطلوبة للوصول إلى هذه الشاشة.
        </Alert>
      </div>
    );
  }

  return children ? <>{children}</> : <Outlet />;
}
