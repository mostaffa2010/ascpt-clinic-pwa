import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppointmentForm,
  useCreateAppointment,
  type AppointmentFormValues,
} from '@/features/appointments';
import { usePatients } from '@/features/patients';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';

export function AppointmentCreatePage() {
  const navigate = useNavigate();
  const createMutation = useCreateAppointment();
  const { patients } = usePatients();
  const [serverError, setServerError] = useState<string | null>(null);

  const handleSubmit = async (values: AppointmentFormValues) => {
    setServerError(null);
    try {
      await createMutation.mutateAsync(values);
      navigate('/appointments');
    } catch (err: unknown) {
      if (err instanceof Error) {
        setServerError(err.message);
      } else {
        setServerError('تعذر تسجيل الموعد. يرجى مراجعة البيانات والمحاولة مرة أخرى.');
      }
    }
  };

  const patientOptions = patients.map((p) => ({
    id: p.id,
    name: p.name,
    phone: p.phone,
  }));

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            حجز موعد جديد بالمركز
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            تسجيل حجز موعد جديد أو تثبيت جدول أسبوعي دوري لمريض
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>نموذج حجز الموعد</CardTitle>
        </CardHeader>
        <CardContent>
          <AppointmentForm
            availablePatients={patientOptions}
            onSubmit={handleSubmit}
            onCancel={() => navigate('/appointments')}
            isSubmitting={createMutation.isPending}
            serverError={serverError}
          />
        </CardContent>
      </Card>
    </div>
  );
}
