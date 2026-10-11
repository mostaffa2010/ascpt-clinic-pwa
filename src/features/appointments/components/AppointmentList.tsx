import { useState } from 'react';
import type {
  AppointmentMaster,
  AppointmentOccurrence,
  AppointmentFilterState,
} from '../types/appointmentTypes';
import {
  DEFAULT_APPT_SLOTS,
  calculateSlotOccupancy,
  toArabicDigits,
} from '../utils/appointmentUtils';
import { AppointmentCard } from './AppointmentCard';
import { AppointmentDetailsModal } from './AppointmentDetailsModal';
import { Button } from '@/shared/components/ui/Button';

interface AppointmentListProps {
  appointments: Array<AppointmentOccurrence | AppointmentMaster>;
  isLoading?: boolean;
  filters: AppointmentFilterState;
  onFilterChange: (filters: AppointmentFilterState) => void;
  onCheckIn?: (appointment: AppointmentOccurrence | AppointmentMaster) => Promise<void>;
  onCancel?: (appointment: AppointmentOccurrence | AppointmentMaster, reason?: string) => Promise<void>;
  onToggleApology?: (appointment: AppointmentOccurrence | AppointmentMaster) => Promise<void>;
  onBookNew?: () => void;
}

export function AppointmentList({
  appointments,
  isLoading = false,
  filters,
  onCheckIn,
  onCancel,
  onToggleApology,
  onBookNew,
}: AppointmentListProps) {
  const [selectedAppointment, setSelectedAppointment] = useState<
    AppointmentOccurrence | AppointmentMaster | null
  >(null);
  const [isActionLoading, setIsActionLoading] = useState(false);

  const handleCheckInWrapper = async (appt: AppointmentOccurrence | AppointmentMaster) => {
    if (!onCheckIn) return;
    setIsActionLoading(true);
    try {
      await onCheckIn(appt);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleCancelWrapper = async (
    appt: AppointmentOccurrence | AppointmentMaster,
    reason?: string
  ) => {
    if (!onCancel) return;
    setIsActionLoading(true);
    try {
      await onCancel(appt, reason);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleToggleApologyWrapper = async (
    appt: AppointmentOccurrence | AppointmentMaster
  ) => {
    if (!onToggleApology) return;
    setIsActionLoading(true);
    try {
      await onToggleApology(appt);
    } finally {
      setIsActionLoading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="bg-white border border-slate-200 rounded-xl p-4 animate-pulse space-y-3"
          >
            <div className="flex justify-between items-center">
              <div className="h-5 bg-slate-200 rounded-md w-24" />
              <div className="h-5 bg-slate-200 rounded-md w-16" />
            </div>
            <div className="h-4 bg-slate-200 rounded-md w-48" />
            <div className="h-3 bg-slate-100 rounded-md w-32" />
          </div>
        ))}
      </div>
    );
  }

  if (appointments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-4 shadow-2xs">
        <div className="text-4xl">📅</div>
        <div className="space-y-1">
          <h3 className="font-bold text-slate-800 text-lg">لا توجد مواعيد مسجلة لهذا اليوم</h3>
          <p className="text-slate-500 text-sm max-w-md mx-auto">
            لم يتم العثور على أي حجوزات تطابق التاريخ والفلترة الحالية. يمكنك إضافة موعد جديد الآن.
          </p>
        </div>
        {onBookNew && (
          <Button
            type="button"
            variant="primary"
            onClick={onBookNew}
            className="min-h-[44px] px-5 text-sm"
          >
            + حجز موعد جديد
          </Button>
        )}
      </div>
    );
  }

  // Group appointments by time slot for clinic clarity
  return (
    <div className="space-y-6">
      {DEFAULT_APPT_SLOTS.map((slot) => {
        const slotAppts = appointments.filter((a) => a.timeSlot === slot.key);
        const occupancy = calculateSlotOccupancy(appointments, slot.key, filters.date);

        return (
          <div
            key={slot.key}
            className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3"
          >
            {/* Slot Header with Bed Occupancy Counter */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div className="flex items-center gap-2.5">
                <span className="font-extrabold text-base text-slate-900">
                  {slot.label} ({slot.key})
                </span>
                <span
                  className={`text-xs px-2.5 py-0.5 rounded-full font-bold border ${
                    occupancy.isOverCapacity
                      ? 'bg-danger-100 text-danger-800 border-danger-300'
                      : occupancy.isFull
                        ? 'bg-amber-100 text-amber-800 border-amber-300'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {occupancy.isFull
                    ? `مكتمل (${toArabicDigits(occupancy.totalAppointments)}/${toArabicDigits(occupancy.maxBeds)} أسرة)`
                    : `${toArabicDigits(occupancy.totalAppointments)} من ${toArabicDigits(occupancy.maxBeds)} أسرة`}
                </span>
              </div>
            </div>

            {/* Appointment Cards Grid for this slot */}
            {slotAppts.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {slotAppts.map((appt) => {
                  const key = 'occurrenceId' in appt ? appt.occurrenceId : appt.id;
                  return (
                    <AppointmentCard
                      key={key}
                      appointment={appt}
                      isActionLoading={isActionLoading}
                      onCheckIn={handleCheckInWrapper}
                      onCancel={(a) => setSelectedAppointment(a)}
                      onToggleApology={handleToggleApologyWrapper}
                      onSelect={(a) => setSelectedAppointment(a)}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-slate-400 py-3 text-center italic bg-white/50 rounded-lg border border-dashed border-slate-200">
                شاغر — لا توجد حجوزات مسجلة في هذه الوردية
              </div>
            )}
          </div>
        );
      })}

      {/* Appointment Detail & Actions Modal */}
      <AppointmentDetailsModal
        appointment={selectedAppointment}
        isOpen={Boolean(selectedAppointment)}
        onClose={() => setSelectedAppointment(null)}
        onCheckIn={handleCheckInWrapper}
        onCancel={handleCancelWrapper}
        onToggleApology={handleToggleApologyWrapper}
        isActionLoading={isActionLoading}
      />
    </div>
  );
}
