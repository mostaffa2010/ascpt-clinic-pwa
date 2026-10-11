import type { Appointment } from '../types/appointmentTypes';
import { formatAppointmentStatus } from '../utils/appointmentUtils';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';

interface AppointmentCardProps {
  appointment: Appointment;
  onCheckIn?: (appointment: Appointment) => void;
  onCancel?: (appointment: Appointment) => void;
  onSelect?: (appointment: Appointment) => void;
  isActionLoading?: boolean;
}

export function AppointmentCard({
  appointment,
  onCheckIn,
  onCancel,
  onSelect,
  isActionLoading = false,
}: AppointmentCardProps) {
  const statusInfo = formatAppointmentStatus(appointment.status);
  const isCancellable = appointment.status !== 'cancelled' && appointment.status !== 'completed';
  const canCheckIn = appointment.status === 'scheduled' || appointment.status === 'waiting';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs hover:shadow-xs transition-shadow flex flex-col justify-between gap-3">
      {/* Top Header: Time Slot & Status Badge */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-primary-700 bg-primary-50 px-2.5 py-1 rounded-lg border border-primary-100">
            {appointment.timeSlotLabel || appointment.timeSlot}
          </span>
          {appointment.isWalkIn && (
            <span className="text-xs bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-medium">
              حضور مباشر
            </span>
          )}
        </div>
        <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
      </div>

      {/* Middle Body: Patient & Doctor Info */}
      <div
        className="cursor-pointer space-y-1.5 focus:outline-hidden"
        onClick={() => onSelect?.(appointment)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect?.(appointment);
          }
        }}
      >
        <div className="font-bold text-slate-900 text-base hover:text-primary-600 transition-colors">
          {appointment.patientName}
        </div>
        <div className="text-xs text-slate-500 flex items-center gap-1.5">
          <span>🩺</span>
          <span className="font-medium text-slate-700">{appointment.doctorName}</span>
          {appointment.bodyPart && (
            <>
              <span className="text-slate-300">•</span>
              <span className="text-slate-600">{appointment.bodyPart}</span>
            </>
          )}
        </div>
        {appointment.notes && (
          <p className="text-xs text-slate-500 line-clamp-1 italic">
            {appointment.notes}
          </p>
        )}
      </div>

      {/* Bottom Actions - Touch Targets >= 44px */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={() => onSelect?.(appointment)}
          className="text-xs text-slate-600 hover:text-primary-600 font-medium min-h-[44px] px-2 flex items-center"
        >
          تفاصيل الموعد ◀
        </button>

        <div className="flex items-center gap-2">
          {canCheckIn && onCheckIn && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isActionLoading}
              onClick={() => onCheckIn(appointment)}
              className="text-xs text-success-700 border-success-300 hover:bg-success-50 min-h-[44px] px-3 font-semibold"
            >
              تسجيل الحضور
            </Button>
          )}

          {isCancellable && onCancel && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isActionLoading}
              onClick={() => onCancel(appointment)}
              className="text-xs text-danger-600 hover:bg-danger-50 min-h-[44px] px-2.5"
            >
              إلغاء
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
