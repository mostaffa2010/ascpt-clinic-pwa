/**
 * ASCPT 2.0 New Session Recording Page (/patients/:id/clinical/new)
 */

import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { usePatient } from '@/features/patients/hooks/usePatient';
import {
  useClinicalMutations,
  SessionForm,
  type CreateClinicalSessionFormValues,
  type ClinicalProgramType,
} from '@/features/clinical';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import { ArrowRight } from 'lucide-react';

export function NewSessionPage() {
  const { id: patientId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { patient, isLoading: isPatientLoading, error: patientError } = usePatient(patientId);
  const { useCreateClinicalSession } = useClinicalMutations();
  const createMutation = useCreateClinicalSession();

  const [serverError, setServerError] = useState<string | null>(null);

  if (isPatientLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3" role="status">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل بيانات المريض...</p>
      </div>
    );
  }

  if (patientError || !patient) {
    return (
      <div className="py-8 max-w-2xl mx-auto space-y-4">
        <Link to="/patients">
          <Button variant="ghost" size="sm">
            <ArrowRight className="w-4 h-4 ml-2" />
            الرجوع لسجل المرضى
          </Button>
        </Link>
        <Alert variant="error" title="تعذر العثور على المريض">
          <p className="text-sm mb-3">
            {patientError?.message || 'ملف المريض المطلوب غير موجود.'}
          </p>
        </Alert>
      </div>
    );
  }

  const handleFormSubmit = async (values: CreateClinicalSessionFormValues) => {
    try {
      setServerError(null);
      await createMutation.mutateAsync(values);
      navigate(`/patients/${patient.id}/clinical`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء تسجيل الجلسة';
      setServerError(msg);
    }
  };

  return (
    <div className="py-4 space-y-6 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-slate-200 pb-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => navigate(`/patients/${patient.id}/clinical`)}
          aria-label="الرجوع"
        >
          <ArrowRight className="w-5 h-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            تسجيل جلسة أو كشف سريري
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            تسجيل حركة جديدة للمريض: <span className="font-bold text-slate-700">{patient.name}</span>
          </p>
        </div>
      </div>

      {/* Main Session Form */}
      <SessionForm
        patientId={patient.id}
        patientName={patient.name}
        defaultProgramType={(patient.programType as ClinicalProgramType) || 'regular'}
        onSubmit={handleFormSubmit}
        onCancel={() => navigate(`/patients/${patient.id}/clinical`)}
        isSubmitting={createMutation.isPending}
        serverError={serverError}
      />
    </div>
  );
}
