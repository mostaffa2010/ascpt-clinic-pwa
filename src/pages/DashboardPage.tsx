import { useAuth } from '@/features/auth/hooks/useAuth';
import { useTenant } from '@/features/tenant/hooks/useTenant';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Stack } from '@/shared/components/layout/Stack';

/**
 * Structural dashboard placeholder demonstrating active authentication,
 * resolved tenant identity, and capability permissions.
 */
export function DashboardPage() {
  const { user, role, permissions } = useAuth();
  const { clinicName, clinicId, status } = useTenant();

  return (
    <div className="py-4 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">
          لوحة التحكم — الهيكل الأساسي (Phase 3 Foundation)
        </h1>
        <p className="text-slate-600 text-sm">
          تم تفعيل نظام المصادقة، هوية المستأجر (Tenant Context)، والصلاحيات المعتمدة (RBAC).
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* User Identity Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>بيانات المستخدم الحالي</CardTitle>
              {role && (
                <Badge variant={role === 'admin' ? 'purple' : role === 'doctor' ? 'info' : 'success'}>
                  {role}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">الاسم:</span>
              <span className="font-semibold text-slate-900">{user?.displayName || 'غير محدد'}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">البريد الإلكتروني:</span>
              <span className="font-medium text-slate-900">{user?.email || 'غير محدد'}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">معرف الحساب (UID):</span>
              <span className="font-mono text-xs text-slate-600">{user?.uid || 'غير متوفر'}</span>
            </div>
          </CardContent>
        </Card>

        {/* Tenant Clinic Card */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>هوية العيادة (Tenant Context)</CardTitle>
              <Badge
                variant={
                  status === 'active'
                    ? 'success'
                    : status === 'suspended' || status === 'invalid'
                    ? 'danger'
                    : 'neutral'
                }
              >
                {status}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">اسم العيادة:</span>
              <span className="font-semibold text-slate-900">{clinicName || 'غير متوفر'}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">معرف العيادة (clinicId):</span>
              <span className="font-mono text-xs text-slate-600">{clinicId || 'غير محدد'}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-500">حالة العزل:</span>
              <span className="text-xs text-success-800 font-medium">مفعل عبر هوية المستخدم</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Permissions Breakdown Card */}
      <Card>
        <CardHeader>
          <CardTitle>صلاحيات الحساب النشط (RBAC Capabilities)</CardTitle>
        </CardHeader>
        <CardContent>
          <Stack direction="row" wrap gap="2">
            {permissions.length > 0 ? (
              permissions.map((perm) => (
                <Badge key={perm} variant="neutral" size="sm">
                  {perm}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-slate-400">لا توجد صلاحيات مسندة</span>
            )}
          </Stack>
        </CardContent>
      </Card>
    </div>
  );
}
