import { useState } from 'react';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { ProgramsTable } from '@/features/programs/components/ProgramsTable';
import { ProgramModal } from '@/features/programs/components/ProgramModal';
import { useProgramCatalog, useToggleProgramStatus } from '@/features/programs/hooks/usePrograms';

export function ProgramsManagementPage() {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const { data: programs, isLoading, isError, error } = useProgramCatalog();
  const toggleStatusMutation = useToggleProgramStatus();

  const handleToggleStatus = (programId: string, active: boolean) => {
    toggleStatusMutation.mutate({ programId, active });
  };

  return (
    <PageContainer>
      <div className="space-y-6 text-right">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">دليل البرامج العلاجية والتسعير</h1>
            <p className="text-sm text-slate-600 mt-1">
              إدارة برامج العلاج الطبيعي والتأهيل، أسعار الجلسات للمرضى، وأتعاب الأطباء (ممارس / استشاري).
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            onClick={() => setIsCreateOpen(true)}
            className="self-start sm:self-auto"
          >
            + إضافة برنامج جديد
          </Button>
        </div>

        {/* Content */}
        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل دليل البرامج العلاجية...</p>
          </div>
        ) : isError ? (
          <Alert variant="error" title="خطأ في جلب البيانات">
            {error instanceof Error ? error.message : 'تعذر تحميل دليل البرامج العلاجية.'}
          </Alert>
        ) : (
          <ProgramsTable
            programs={programs || []}
            onToggleStatus={handleToggleStatus}
            isUpdatingStatus={toggleStatusMutation.isPending}
          />
        )}

        {isCreateOpen && (
          <ProgramModal
            isOpen={isCreateOpen}
            onClose={() => setIsCreateOpen(false)}
          />
        )}
      </div>
    </PageContainer>
  );
}
