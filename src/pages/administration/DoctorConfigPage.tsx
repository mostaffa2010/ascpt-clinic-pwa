import { useParams, Link } from 'react-router-dom';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { DoctorConfigForm } from '@/features/administration/components/DoctorConfigForm';
import { useDoctorProfile } from '@/features/administration/hooks/useDoctorConfig';

export function DoctorConfigPage() {
  const { doctorId } = useParams<{ doctorId: string }>();
  const { data: doctor, isLoading, isError, error } = useDoctorProfile(doctorId || '');

  return (
    <PageContainer>
      <div className="space-y-6 text-right max-w-4xl mx-auto">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              تعديل بيانات وشفت وأسعار الطبيب
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              {doctor?.name || 'طبيب المركز'}
            </p>
          </div>

          <Link to="/administration/doctors">
            <Button variant="outline" size="sm">
              ← العودة لقائمة الأطباء
            </Button>
          </Link>
        </div>

        {isLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" className="text-primary-600" />
            <p className="text-sm text-slate-500 font-medium">جاري تحميل إعدادات الطبيب...</p>
          </div>
        ) : isError || !doctor ? (
          <Alert variant="error" title="خطأ">
            {error instanceof Error ? error.message : 'لم يتم العثور على بيانات الطبيب.'}
          </Alert>
        ) : (
          <DoctorConfigForm doctor={doctor} />
        )}
      </div>
    </PageContainer>
  );
}
