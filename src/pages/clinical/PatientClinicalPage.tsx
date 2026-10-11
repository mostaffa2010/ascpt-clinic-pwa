/**
 * ASCPT 2.0 Patient Clinical Page (/patients/:id/clinical)
 *
 * Provides a dedicated medical workspace for a specific patient:
 * - Patient overview banner
 * - Clinical Sheet / Medical Documentation Profile Card
 * - Chronological Session History List
 * - Modals for updating profile and session details
 */

import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { usePatient } from '@/features/patients/hooks/usePatient';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import {
  usePatientSessions,
  useClinicalProfile,
  useClinicalMutations,
  ClinicalProfileCard,
  ClinicalProfileModal,
  SessionHistoryList,
  SessionDetailsModal,
  type ClinicalSession,
  type ClinicalProfileFormValues,
} from '@/features/clinical';
import { Button } from '@/shared/components/ui/Button';
import { Alert } from '@/shared/components/ui/Alert';
import { Spinner } from '@/shared/components/ui/Spinner';
import { ArrowRight, User } from 'lucide-react';

export function PatientClinicalPage() {
  const { id: patientId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { patient, isLoading: isPatientLoading, error: patientError } = usePatient(patientId);
  const {
    sessions,
    isLoading: isSessionsLoading,
    refetch: refetchSessions,
  } = usePatientSessions(patientId);
  const {
    profile,
    isLoading: isProfileLoading,
    refetch: refetchProfile,
  } = useClinicalProfile(patientId);

  const { useUpdateClinicalProfile, useDeleteClinicalSession } = useClinicalMutations();
  const updateProfileMutation = useUpdateClinicalProfile();
  const deleteSessionMutation = useDeleteClinicalSession();

  const { hasPermission } = usePermissions();
  const canWriteClinical = hasPermission('clinical:write');
  const canDeleteSession = canWriteClinical;

  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [selectedSession, setSelectedSession] = useState<ClinicalSession | null>(null);

  if (isPatientLoading || isProfileLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3" role="status">
        <Spinner size="lg" className="text-primary-600" />
        <p className="text-sm text-slate-500">جاري تحميل الملف السريري للمريض...</p>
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
        <Alert variant="error" title="تعذر عرض الملف الطبي">
          <p className="text-sm mb-3">
            {patientError?.message || 'ملف المريض المطلوب غير موجود أو تم حذفه.'}
          </p>
        </Alert>
      </div>
    );
  }

  const handleUpdateProfile = async (values: ClinicalProfileFormValues) => {
    if (!patientId) return;
    await updateProfileMutation.mutateAsync({
      patientId,
      profile: values,
    });
    refetchProfile();
  };

  const handleDeleteSession = async (sessionId: string) => {
    await deleteSessionMutation.mutateAsync({ sessionId });
    refetchSessions();
  };

  return (
    <div className="py-4 space-y-6 max-w-5xl mx-auto">
      {/* Top Navigation & Patient Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <Link to={`/patients/${patient.id}`}>
            <Button variant="ghost" size="sm" aria-label="الرجوع لملف المريض">
              <ArrowRight className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">
                {patient.name}
              </h1>
              <span className="text-xs bg-primary-100 text-primary-800 font-bold px-2.5 py-0.5 rounded-full">
                الملف السريري والجلسات
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              الطبيب المعالج: {patient.doctor || 'طبيب المركز'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate(`/patients/${patient.id}`)}
            className="text-xs min-h-[40px]"
          >
            <User className="w-4 h-4 ml-1.5" />
            الملف الأساسي
          </Button>

          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => navigate(`/patients/${patient.id}/clinical/new`)}
            className="text-xs min-h-[40px] font-bold px-3.5"
          >
            + تسجيل جلسة / كشف
          </Button>
        </div>
      </div>

      {/* Clinical Profile Card (Medical Documentation) */}
      <ClinicalProfileCard
        profile={profile}
        canEdit={canWriteClinical}
        onEditClick={() => setIsProfileModalOpen(true)}
      />

      {/* Session History Section */}
      <div className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">سجل الجلسات والكشوفات</h2>
        </div>

        <SessionHistoryList
          sessions={sessions}
          isLoading={isSessionsLoading}
          canCreate={true}
          onNewSessionClick={() => navigate(`/patients/${patient.id}/clinical/new`)}
          onSelectSession={(session) => setSelectedSession(session)}
        />
      </div>

      {/* Modal: Edit Clinical Profile */}
      <ClinicalProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        initialProfile={profile}
        onSubmit={handleUpdateProfile}
        isSubmitting={updateProfileMutation.isPending}
      />

      {/* Modal: Session Details & Actions */}
      <SessionDetailsModal
        session={selectedSession}
        isOpen={Boolean(selectedSession)}
        onClose={() => setSelectedSession(null)}
        canDelete={canDeleteSession}
        onDeleteSession={handleDeleteSession}
        isActionLoading={deleteSessionMutation.isPending}
      />
    </div>
  );
}
