import { useState } from 'react';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { StaffTable } from '@/features/administration/components/StaffTable';
import { StaffCreateModal } from '@/features/administration/components/StaffCreateModal';
import { useStaffPage, useUpdateStaffStatus } from '@/features/administration/hooks/useStaff';
import { useAuth } from '@/features/auth/hooks/useAuth';
import type { UserRole } from '@/features/auth/types/permissions';

const PAGE_SIZE = 20;

export function StaffManagementPage() {
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  // Cursor-based pagination state
  const [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);

  const currentCursor = cursorHistory[pageIndex];

  const handleRoleChange = (newRole: UserRole | 'all') => {
    setRoleFilter(newRole);
    setCursorHistory([undefined]);
    setPageIndex(0);
  };

  const { data: pageData, isLoading, isError, error } = useStaffPage({
    pageSize: PAGE_SIZE,
    cursor: currentCursor,
    role: roleFilter !== 'all' ? roleFilter : undefined,
  });

  const updateStatusMutation = useUpdateStaffStatus();

  const handleToggleStatus = (targetUid: string, active: boolean) => {
    updateStatusMutation.mutate({ targetUid, active });
  };

  const handleNextPage = () => {
    if (pageData?.hasNextPage && pageData.nextCursor) {
      const nextHistory = [...cursorHistory.slice(0, pageIndex + 1), pageData.nextCursor];
      setCursorHistory(nextHistory);
      setPageIndex(pageIndex + 1);
    }
  };

  const handlePreviousPage = () => {
    if (pageIndex > 0) {
      setPageIndex(pageIndex - 1);
    }
  };

  // Filter items in current page by search term if provided
  const rawItems = pageData?.items || [];
  const filteredStaff = searchTerm.trim()
    ? rawItems.filter((staff) => {
        const query = searchTerm.toLowerCase();
        return (
          staff.name.toLowerCase().includes(query) ||
          staff.email.toLowerCase().includes(query)
        );
      })
    : rawItems;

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
            onChange={(e) => handleRoleChange(e.target.value as UserRole | 'all')}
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
            {error instanceof Error ? error.message : 'تعذر تحميل قائمة الموظفين.'}
          </Alert>
        ) : (
          <>
            <StaffTable
              staffList={filteredStaff}
              currentUserId={user?.uid}
              onToggleStatus={handleToggleStatus}
              isUpdatingStatus={updateStatusMutation.isPending}
            />

            {/* Pagination Controls */}
            {pageData && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-4 rounded-lg border border-slate-200 text-sm">
                <span className="text-slate-600">
                  الصفحة {pageIndex + 1} &bull; عرض {filteredStaff.length} موظف
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handlePreviousPage}
                    disabled={pageIndex === 0}
                  >
                    السابق
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleNextPage}
                    disabled={!pageData.hasNextPage}
                  >
                    التالي
                  </Button>
                </div>
              </div>
            )}
          </>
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
