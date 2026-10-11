import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useCreatePatient } from '@/features/patients/hooks/usePatientMutations';
import { PatientForm } from '@/features/patients/components/PatientForm';
import { Button } from '@/shared/components/ui/Button';
import { ArrowRight } from 'lucide-react';
import type { PatientFormValues } from '@/features/patients/schemas/patientSchemas';

export function PatientCreatePage() {
  const navigate = useNavigate();
  const createMutation = useCreatePatient();
  const [serverError, setServerError] = useState<string | null>(null);

  const handleSubmit = async (values: PatientFormValues) => {
    setServerError(null);
    try {
      const newId = await createMutation.mutateAsync(values);
      navigate(`/patients/${newId}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل المريض في قاعدة البيانات.';
      setServerError(message);
    }
  };

  return (
    <div className="py-4 space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link to="/patients">
          <Button variant="ghost" size="sm" aria-label="الرجوع لسجل المرضى">
            <ArrowRight className="w-5 h-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">تسجيل مريض جديد</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            إدخال الملف الأساسي والبيانات الديموغرافية والتعاقدية
          </p>
        </div>
      </div>

      {/* Form */}
      <PatientForm
        onSubmit={handleSubmit}
        isLoading={createMutation.isPending}
        serverError={serverError}
        onCancel={() => navigate('/patients')}
        submitLabel="تسجيل المريض وحفظ الملف"
      />
    </div>
  );
}
