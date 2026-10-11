import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { AuditLogViewer } from '@/features/administration/components/AuditLogViewer';
import { useAuditLogs } from '@/features/administration/hooks/useAuditLogs';

export function AuditLogPage() {
  const { data: logs, isLoading, isError, error } = useAuditLogs({
    limitCount: 50,
  });

  return (
    <PageContainer>
      <div className="space-y-6 text-right max-w-4xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">سجل حركات الرقابة والنظام</h1>
          <p className="text-sm text-slate-600 mt-1">
            سجل غير قابل للتعديل يوثق جميع العمليات الإدارية الحساسة لضمان الشفافية والأمان.
          </p>
        </div>

        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل سجل الحركات...</p>
          </div>
        ) : isError ? (
          <Alert variant="error" title="خطأ">
            {error instanceof Error ? error.message : 'تعذر تحميل سجل الحركات.'}
          </Alert>
        ) : (
          <AuditLogViewer logs={logs || []} />
        )}
      </div>
    </PageContainer>
  );
}
