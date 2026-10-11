import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useAppointments,
  useUpdateAppointmentStatus,
  useCancelAppointment,
  useToggleApology,
  DatePicker,
  AppointmentList,
  getLocalDateStr,
  isFriday,
  getArabicDayName,
  type AppointmentOccurrence,
  type AppointmentMaster,
  type AppointmentFilterState,
  type AppointmentStatus,
} from '@/features/appointments';
import { useDoctors } from '@/features/auth';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';

export function AppointmentDirectoryPage() {
  const navigate = useNavigate();
  const { doctors } = useDoctors();

  // Compute safe today date (skipping Friday)
  const today = new Date();
  const initialDate = isFriday(getLocalDateStr(today))
    ? getLocalDateStr(new Date(today.getTime() + 24 * 60 * 60 * 1000))
    : getLocalDateStr(today);

  const [filters, setFilters] = useState<AppointmentFilterState>({
    date: initialDate,
    doctorId: undefined,
    status: 'all',
    search: '',
  });

  const { occurrences, appointments, isLoading, refetch } = useAppointments(filters);
  const updateStatusMutation = useUpdateAppointmentStatus();
  const cancelMutation = useCancelAppointment();
  const toggleApologyMutation = useToggleApology();

  const displayItems: Array<AppointmentOccurrence | AppointmentMaster> = filters.date
    ? occurrences
    : appointments;

  // Date step helper (skips Friday automatically)
  const handleStepDay = (step: number) => {
    if (!filters.date) return;
    const current = new Date(`${filters.date}T00:00:00`);
    let next = new Date(current.getTime() + step * 24 * 60 * 60 * 1000);
    if (isFriday(getLocalDateStr(next))) {
      // Step once more to skip Friday entirely
      next = new Date(next.getTime() + step * 24 * 60 * 60 * 1000);
    }
    setFilters((prev) => ({ ...prev, date: getLocalDateStr(next) }));
  };

  const handleCheckIn = async (appointment: AppointmentOccurrence | AppointmentMaster) => {
    const id = 'masterId' in appointment ? appointment.masterId : appointment.id;
    await updateStatusMutation.mutateAsync({
      id,
      status: 'attended',
      meta: { attendedAt: new Date().toLocaleTimeString('ar-EG') },
    });
  };

  const handleCancel = async (
    appointment: AppointmentOccurrence | AppointmentMaster,
    reason?: string
  ) => {
    const id = 'masterId' in appointment ? appointment.masterId : appointment.id;
    await cancelMutation.mutateAsync({
      id,
      reason,
    });
  };

  const handleToggleApology = async (
    appointment: AppointmentOccurrence | AppointmentMaster
  ) => {
    const masterId = 'masterId' in appointment ? appointment.masterId : appointment.id;
    const targetDate: string = appointment.date || filters.date || '';
    if (!masterId || !targetDate) return;
    await toggleApologyMutation.mutateAsync({ masterId, date: targetDate });
  };

  const selectedDateArabicDay = filters.date ? getArabicDayName(filters.date) : '';

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            جدول المواعيد والحجوزات
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            إدارة مواعيد العيادة، تسجيل الحضور، ومتابعة إشغال الأسرة اليومية
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => refetch()}
            className="min-h-[44px] text-xs"
          >
            تحديث الجدول
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => navigate('/appointments/new')}
            className="min-h-[44px] text-sm font-semibold px-4"
          >
            + حجز موعد جديد
          </Button>
        </div>
      </div>

      {/* Filter & Date Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
        {/* Date Selector Row with Previous / Next Day Steppers */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleStepDay(-1)}
              className="min-h-[44px] px-3 text-xs"
              title="اليوم السابق (عدا الجمعة)"
            >
              ◀ اليوم السابق
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleStepDay(1)}
              className="min-h-[44px] px-3 text-xs"
              title="اليوم القادم (عدا الجمعة)"
            >
              اليوم القادم ▶
            </Button>
          </div>

          <div className="w-full sm:w-72">
            <DatePicker
              value={filters.date || ''}
              onChange={(val) => setFilters((prev) => ({ ...prev, date: val }))}
              label=""
            />
          </div>

          <div className="text-xs font-bold text-slate-700">
            {selectedDateArabicDay ? `يوم ${selectedDateArabicDay}` : ''}
          </div>
        </div>

        {/* Doctor, Status, and Search Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="filter-doctor" className="block text-xs font-semibold text-slate-600 mb-1">
              تصفية بالطبيب
            </label>
            <select
              id="filter-doctor"
              value={filters.doctorId || ''}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  doctorId: e.target.value || undefined,
                }))
              }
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
            <label htmlFor="filter-status" className="block text-xs font-semibold text-slate-600 mb-1">
              حالة الموعد
            </label>
            <select
              id="filter-status"
              value={filters.status || 'all'}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  status: e.target.value as AppointmentStatus | 'all',
                }))
              }
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-primary-200"
            >
              <option value="all">جميع الحالات</option>
              <option value="scheduled">مجدول</option>
              <option value="attended">حضر</option>
              <option value="waiting">في الانتظار (Walk-in)</option>
              <option value="completed">مكتمل</option>
              <option value="cancelled">ملغي</option>
              <option value="no-show">لم يحضر</option>
            </select>
          </div>

          <div>
            <Input
              id="filter-search"
              label="بحث باسم المريض أو الهاتف"
              value={filters.search || ''}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, search: e.target.value }))
              }
              placeholder="اكتب للبحث..."
              className="text-xs"
            />
          </div>
        </div>
      </div>

      {/* Main Appointment Slot List */}
      <AppointmentList
        appointments={displayItems}
        isLoading={isLoading}
        filters={filters}
        onFilterChange={setFilters}
        onCheckIn={handleCheckIn}
        onCancel={handleCancel}
        onToggleApology={handleToggleApology}
        onBookNew={() => navigate('/appointments/new')}
      />
    </div>
  );
}
