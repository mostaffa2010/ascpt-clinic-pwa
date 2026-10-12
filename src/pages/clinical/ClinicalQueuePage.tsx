/**
 * ASCPT 2.0 Clinical Queue Page (/sessions)
 *
 * Daily clinic sessions queue with date stepper (skipping Friday) and doctor filtering.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useDailySessions,
  useClinicalMutations,
  SessionCard,
  SessionDetailsModal,
  type ClinicalSession,
} from '@/features/clinical';
import { useDoctors } from '@/features/auth';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { DatePicker } from '@/features/appointments/components/DatePicker';
import { RecordPaymentModal } from '@/features/finance/components/RecordPaymentModal';
import {
  getLocalDateStr,
  isFriday,
  getArabicDayName,
} from '@/features/appointments/utils/appointmentUtils';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Input } from '@/shared/components/ui/Input';
import { Calendar } from 'lucide-react';

export function ClinicalQueuePage() {
  const navigate = useNavigate();
  const { doctors } = useDoctors();
  const { hasPermission } = usePermissions();
  const canDeleteSession = hasPermission('clinical:write');
  const canPostPayment = hasPermission('finance:write');

  // Compute safe initial date (skipping Friday)
  const today = new Date();
  const initialDate = isFriday(getLocalDateStr(today))
    ? getLocalDateStr(new Date(today.getTime() + 24 * 60 * 60 * 1000))
    : getLocalDateStr(today);

  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSession, setSelectedSession] = useState<ClinicalSession | null>(null);
  const [payingSession, setPayingSession] = useState<ClinicalSession | null>(null);

  const { sessions, isLoading, refetch } = useDailySessions(selectedDate);
  const { useDeleteClinicalSession } = useClinicalMutations();
  const deleteMutation = useDeleteClinicalSession();

  // Date step helper (skips Friday automatically)
  const handleStepDay = (step: number) => {
    if (!selectedDate) return;
    const current = new Date(`${selectedDate}T00:00:00`);
    let next = new Date(current.getTime() + step * 24 * 60 * 60 * 1000);
    if (isFriday(getLocalDateStr(next))) {
      next = new Date(next.getTime() + step * 24 * 60 * 60 * 1000);
    }
    setSelectedDate(getLocalDateStr(next));
  };

  const filteredSessions = sessions.filter((s) => {
    if (selectedDoctorId && s.doctorId !== selectedDoctorId) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        s.patientName.toLowerCase().includes(q) ||
        s.doctorName.toLowerCase().includes(q) ||
        (s.notes && s.notes.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const selectedDateArabicDay = selectedDate ? getArabicDayName(selectedDate) : '';

  const handleDeleteSession = async (sessionId: string) => {
    await deleteMutation.mutateAsync({ sessionId });
    refetch();
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            سجل الجلسات والحركات اليومية
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            متابعة الجلسات والكشوفات المسجلة بالمركز والزيارات المنزلية
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            className="min-h-[40px] text-xs"
          >
            تحديث
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => navigate('/patients')}
            className="min-h-[40px] text-xs font-bold px-3.5"
          >
            + تسجيل من ملف مريض
          </Button>
        </div>
      </div>

      {/* Date & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleStepDay(-1)}
              className="min-h-[40px] px-3 text-xs"
              title="اليوم السابق"
            >
              ◀ اليوم السابق
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleStepDay(1)}
              className="min-h-[40px] px-3 text-xs"
              title="اليوم القادم"
            >
              اليوم القادم ▶
            </Button>
          </div>

          <div className="w-full sm:w-72">
            <DatePicker
              value={selectedDate}
              onChange={(val) => setSelectedDate(val)}
              label=""
            />
          </div>

          <div className="text-xs font-bold text-slate-700">
            {selectedDateArabicDay ? `يوم ${selectedDateArabicDay}` : ''}
          </div>
        </div>

        {/* Doctor and Search Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="filter-doc" className="block text-xs font-semibold text-slate-600 mb-1">
              تصفية بالطبيب
            </label>
            <select
              id="filter-doc"
              value={selectedDoctorId}
              onChange={(e) => setSelectedDoctorId(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-primary-200"
            >
              <option value="">جميع الأطباء</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <Input
              id="filter-search"
              label="بحث باسم المريض أو الطبيب"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="اكتب للبحث..."
              className="text-xs"
            />
          </div>
        </div>
      </div>

      {/* Main Sessions List */}
      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center space-y-2" role="status">
          <Spinner size="md" className="text-primary-600" />
          <p className="text-xs text-slate-500">جاري تحميل جلسات اليوم...</p>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-slate-200 p-6 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
            <Calendar className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-slate-700">لا توجد حركات مسجلة لهذا اليوم</p>
          <p className="text-xs text-slate-500">
            لم يتم تسجيل أي جلسات علاج طبيعي أو كشوفات في تاريخ {selectedDate}.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredSessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              onSelect={(s) => setSelectedSession(s)}
            />
          ))}
        </div>
      )}

      {/* Session Details Modal */}
      <SessionDetailsModal
        session={selectedSession}
        isOpen={Boolean(selectedSession)}
        onClose={() => setSelectedSession(null)}
        canDelete={canDeleteSession}
        onDeleteSession={handleDeleteSession}
        isActionLoading={deleteMutation.isPending}
        canPostPayment={canPostPayment}
        onOpenPaymentModal={() => {
          setPayingSession(selectedSession);
          setSelectedSession(null);
        }}
      />

      {/* Record Payment Modal */}
      {payingSession && (
        <RecordPaymentModal
          isOpen={Boolean(payingSession)}
          onClose={() => setPayingSession(null)}
          session={{
            id: payingSession.id,
            patientId: payingSession.patientId,
            patientName: payingSession.patientName,
            doctorId: payingSession.doctorUid || payingSession.doctorId || '',
            doctorName: payingSession.doctorName,
            date: payingSession.date,
            programId: payingSession.programType,
            bodyPartsCount: payingSession.bodyParts?.length || 1,
            entryType: payingSession.entryType,
            isSpecial: payingSession.programType !== 'regular',
          }}
        />
      )}
    </div>
  );
}
