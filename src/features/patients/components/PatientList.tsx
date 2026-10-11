import { PatientCard } from './PatientCard';
import { Alert } from '@/shared/components/ui/Alert';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import type { Patient } from '../types/patientTypes';

export interface PatientListProps {
  patients: Patient[];
  isLoading: boolean;
  error: Error | null;
  onRetry?: () => void;
  emptyMessage?: string;
  isSearchActive?: boolean;
}

export function PatientList({
  patients,
  isLoading,
  error,
  onRetry,
  emptyMessage = 'لا يوجد مرضى مسجلين حالياً في هذا القسم.',
  isSearchActive = false,
}: PatientListProps) {
  if (isLoading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center space-y-3">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل سجل المرضى...</p>
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="error" title="تعذر تحميل سجل المرضى" className="my-4">
        <p className="text-sm mb-3">{error.message || 'حدث خطأ أثناء الاتصال بقاعدة البيانات.'}</p>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            إعادة المحاولة
          </Button>
        )}
      </Alert>
    );
  }

  if (patients.length === 0) {
    return (
      <div className="py-12 px-4 text-center border-2 border-dashed border-slate-200 rounded-xl my-4">
        <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
          👥
        </div>
        <h3 className="text-base font-semibold text-slate-800 mb-1">
          {isSearchActive ? 'لم يتم العثور على نتائج للبحث' : 'السجل فارغ'}
        </h3>
        <p className="text-sm text-slate-500 max-w-sm mx-auto">
          {isSearchActive
            ? 'تأكد من كتابة الاسم ثلاثياً بشكل صحيح أو كتابة رقم الموبايل المكون من 11 رقماً.'
            : emptyMessage}
        </p>
      </div>
    );
  }

  return (
    <div
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
      aria-label="قائمة المرضى"
    >
      {patients.map((patient) => (
        <PatientCard key={patient.id} patient={patient} />
      ))}
    </div>
  );
}
