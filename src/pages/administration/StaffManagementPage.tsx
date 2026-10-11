import { useState } from 'react';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { StaffTable } from '@/features/administration/components/StaffTable';
import { StaffCreateModal } from '@/features/administration/components/StaffCreateModal';
import { useStaffList, useUpdateStaffStatus } from '@/features/administration/hooks/useStaff';
import { useAuth } from '@/features/auth/hooks/useAuth';
import type { UserRole } from '@/features/auth/types/permissions';

export function StaffManagementPage() {
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const { data: staffList, isLoading, isError, error } = useStaffList({
    search: searchTerm,
    role: roleFilter,
  });

  const updateStatusMutation = useUpdateStaffStatus();

  const handleToggleStatus = (targetUid: string, active: boolean) => {
    updateStatusMutation.mutate({ targetUid, active });
  };

  return (
    <PageContainer>
      <div className="space-y-6 text-right">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">إدارة الموظفين والحسابات</h1>
            <p className="text-sm text-slate-600 mt-1">
              عرض موظفي المركز وتعديل صلاحياتهم وحالات الحسابات.
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            onClick={() => setIsCreateOpen(true)}
            className="self-start sm:self-auto"
          >
            + إضافة موظف جديد
          </Button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 bg-white p-4 rounded-lg border border-slate-200">
          <Input
            placeholder="بحث بالاسم أو البريد الإلكتروني..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />

          <Select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as UserRole | 'all')}
            options={[
              { value: 'all', label: 'جميع الأدوار الوظيفية' },
              { value: 'admin', label: 'مدير المركز (Admin)' },
              { value: 'doctor', label: 'طبيب معالج (Doctor)' },
              { value: 'receptionist', label: 'استقبال وسكرتارية (Receptionist)' },
            ]}
          />
        </div>

        {/* Content */}
        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل بيانات الموظفين...</p>
          </div>
        ) : isError ? (
          <Alert variant="error" title="خطأ في جلب البيانات">
            {(error as any)?.message || 'تعذر تحميل قائمة الموظفين.'}
          </Alert>
        ) : (
          <StaffTable
            staffList={staffList || []}
            currentUserId={user?.uid}
            onToggleStatus={handleToggleStatus}
            isUpdatingStatus={updateStatusMutation.isPending}
          />
        )}

        {isCreateOpen && (
          <StaffCreateModal
            isOpen={isCreateOpen}
            onClose={() => setIsCreateOpen(false)}
          />
        )}
      </div>
    </PageContainer>
  );
}
