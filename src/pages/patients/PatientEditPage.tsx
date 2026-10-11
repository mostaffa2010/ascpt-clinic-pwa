import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { usePatient } from '@/features/patients/hooks/usePatient';
import { useUpdatePatient } from '@/features/patients/hooks/usePatientMutations';
import { PatientForm } from '@/features/patients/components/PatientForm';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Spinner } from '@/shared/components/ui/Spinner';
import { ArrowRight } from 'lucide-react';
import type { PatientFormValues } from '@/features/patients/schemas/patientSchemas';

export function PatientEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { patient, isLoading, error } = usePatient(id);
  const updateMutation = useUpdatePatient();
  const [serverError, setServerError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3" role="status">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل بيانات المريض للتعديل...</p>
      </div>
    );
  }

  if (error || !patient) {
    return (
      <div className="py-8 max-w-2xl mx-auto space-y-4">
        <Link to="/patients">
          <Button variant="ghost" size="sm">
            <ArrowRight className="w-4 h-4 ml-2" />
            الرجوع لسجل المرضى
          </Button>
        </Link>
        <Alert variant="error" title="تعذر فتح ملف المريض">
          {error?.message || 'الملف المطلوب غير متاح للتعديل.'}
        </Alert>
      </div>
    );
  }

  const handleSubmit = async (values: PatientFormValues) => {
    setServerError(null);
    try {
      await updateMutation.mutateAsync({
        patientId: patient.id,
        values,
      });
      navigate(`/patients/${patient.id}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشل حفظ تعديلات المريض.';
      setServerError(message);
    }
  };

  return (
    <div className="py-4 space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link to={`/patients/${patient.id}`}>
          <Button variant="ghost" size="sm" aria-label="الرجوع لملف المريض">
            <ArrowRight className="w-5 h-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">تعديل ملف المريض</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            تعديل بيانات {patient.name} ({patient.phone})
          </p>
        </div>
      </div>

      {/* Form with initial values */}
      <PatientForm
        initialValues={{
          name: patient.name,
          phone: patient.phone,
          age: patient.age ?? undefined,
          gender: patient.gender ?? 'male',
          address: patient.address,
          billing: patient.billing,
          insuranceCompany: patient.insuranceCompany,
          contractType: patient.contractType ?? 'direct',
          approvedSessions: patient.approvedSessions ?? undefined,
          approvedBodyParts: patient.approvedBodyParts ?? undefined,
          diagnosis: patient.diagnosis,
          affectedArea: patient.affectedArea,
          doctor: patient.doctor,
          programType: patient.programType,
          notes: patient.notes,
        }}
        onSubmit={handleSubmit}
        isLoading={updateMutation.isPending}
        serverError={serverError}
        onCancel={() => navigate(`/patients/${patient.id}`)}
        submitLabel="حفظ التعديلات"
      />
    </div>
  );
}
