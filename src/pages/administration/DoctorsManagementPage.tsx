import { Link } from 'react-router-dom';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { DoctorTable } from '@/features/administration/components/DoctorTable';
import { useStaffList } from '@/features/administration/hooks/useStaff';

export function DoctorsManagementPage() {
  const { data: doctors, isLoading, isError, error } = useStaffList({
    role: 'doctor',
  });

  return (
    <PageContainer>
      <div className="space-y-6 text-right">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">إعدادات وأسعار الأطباء</h1>
            <p className="text-sm text-slate-600 mt-1">
              إدارة شفتات الأطباء، المستويات المهنية (Seniority)، وأتعاب الكشف والجلسات العلاجية.
            </p>
          </div>

          <Link to="/administration/programs">
            <Button variant="outline" type="button">
              دليل البرامج العلاجية والتسعير ←
            </Button>
          </Link>
        </div>

        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل قائمة الأطباء...</p>
          </div>
        ) : isError ? (
          <Alert variant="error" title="خطأ في جلب البيانات">
            {error instanceof Error ? error.message : 'تعذر تحميل بيانات الأطباء.'}
          </Alert>
        ) : (
          <DoctorTable doctors={doctors || []} />
        )}
      </div>
    </PageContainer>
  );
}
