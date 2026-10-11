import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { ClinicSettingsForm } from '@/features/administration/components/ClinicSettingsForm';
import { useClinicSettings } from '@/features/administration/hooks/useClinicSettings';

export function ClinicSettingsPage() {
  const { data: settings, isLoading, isError, error } = useClinicSettings();

  return (
    <PageContainer>
      <div className="space-y-6 text-right max-w-4xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">إعدادات وهوية المركز</h1>
          <p className="text-sm text-slate-600 mt-1">
            تخصيص الاسم التجاري، الشعار، بيانات الإدارة، ومعلومات الإيصالات المطبوعة.
          </p>
        </div>

        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل إعدادات المركز...</p>
          </div>
        ) : isError || !settings ? (
          <Alert variant="error" title="خطأ">
            {error instanceof Error ? error.message : 'تعذر تحميل إعدادات المركز.'}
          </Alert>
        ) : (
          <ClinicSettingsForm settings={settings} />
        )}
      </div>
    </PageContainer>
  );
}
