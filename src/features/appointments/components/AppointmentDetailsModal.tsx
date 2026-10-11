import { useState } from 'react';
import type {
  AppointmentMaster,
  AppointmentOccurrence,
} from '../types/appointmentTypes';
import {
  formatAppointmentStatus,
  formatRecurringDays,
} from '../utils/appointmentUtils';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';

interface AppointmentDetailsModalProps {
  appointment: AppointmentOccurrence | AppointmentMaster | null;
  isOpen: boolean;
  onClose: () => void;
  onCheckIn?: (appointment: AppointmentOccurrence | AppointmentMaster) => Promise<void>;
  onCancel?: (appointment: AppointmentOccurrence | AppointmentMaster, reason?: string) => Promise<void>;
  onToggleApology?: (appointment: AppointmentOccurrence | AppointmentMaster) => Promise<void>;
  isActionLoading?: boolean;
}

export function AppointmentDetailsModal({
  appointment,
  isOpen,
  onClose,
  onCheckIn,
  onCancel,
  onToggleApology,
  isActionLoading = false,
}: AppointmentDetailsModalProps) {
  const [cancelReason, setCancelReason] = useState('');
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);

  if (!appointment) return null;

  const isOccurrence = 'occurrenceId' in appointment;
  const isCancelledForDate = isOccurrence ? appointment.isCancelledForDate : appointment.status === 'cancelled';
  const statusInfo = formatAppointmentStatus(appointment.status);
  const canCheckIn = appointment.status === 'scheduled' || appointment.status === 'waiting';
  const isCancellable = appointment.status !== 'cancelled' && appointment.status !== 'completed';

  const sourceMaster = isOccurrence ? appointment.sourceMaster : appointment;

  const handleConfirmCancel = async () => {
    if (onCancel) {
      await onCancel(appointment, cancelReason || undefined);
      setIsCancelConfirmOpen(false);
      setCancelReason('');
      onClose();
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تفاصيل حجز الموعد"
      size="md"
    >
      <div className="space-y-4">
        {/* Status & Timing Header */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500 font-medium">الوقت والتاريخ</div>
            <div className="text-base font-bold text-primary-700">
              {appointment.timeSlotLabel || appointment.timeSlot} — {appointment.date || 'موعد دوري أسبوعي'}
            </div>
            {sourceMaster.daysOfWeek && sourceMaster.daysOfWeek.length > 0 && (
              <div className="text-xs text-slate-600 mt-0.5">
                الجدول الدوري: {formatRecurringDays(sourceMaster.daysOfWeek)}
              </div>
            )}
          </div>
          <Badge variant={statusInfo.variant} size="md">
            {statusInfo.label}
          </Badge>
        </div>

        {/* Core Info Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <span className="text-xs text-slate-400 block mb-1">المريض</span>
            <div className="font-bold text-slate-900">{appointment.patientName}</div>
            <div className="text-xs text-slate-500">كود المريض: {appointment.patientId}</div>
            {appointment.patientPhone && (
              <div className="text-xs text-slate-600 mt-1">هاتف: {appointment.patientPhone}</div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <span className="text-xs text-slate-400 block mb-1">الطبيب المعالج</span>
            <div className="font-bold text-slate-900">{appointment.doctorName}</div>
            <div className="text-xs text-slate-500">كود الطبيب: {appointment.doctorId}</div>
            {appointment.bodyPart && (
              <div className="text-xs text-slate-600 mt-1">العضو: {appointment.bodyPart}</div>
            )}
          </div>
        </div>

        {/* Apology Notice if apologized for today */}
        {isCancelledForDate && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 font-medium">
            ⚠️ تم تسجيل اعتذار المريض عن جلسة هذا اليوم فقط (الجدول الدوري للأسابيع القادمة محفوظ).
          </div>
        )}

        {/* Notes & Extra Info */}
        {appointment.notes && (
          <div className="bg-white border border-slate-200 rounded-lg p-3 text-sm">
            <span className="text-xs text-slate-400 block mb-1">ملاحظات الحجز</span>
            <p className="text-slate-700 leading-relaxed">{appointment.notes}</p>
          </div>
        )}

        {/* Cancellation Reason if present */}
        {appointment.cancellationReason && (
          <div className="bg-danger-50 border border-danger-200 rounded-lg p-3 text-sm">
            <span className="text-xs text-danger-700 block mb-1 font-bold">سبب الإلغاء</span>
            <p className="text-danger-900">{appointment.cancellationReason}</p>
          </div>
        )}

        {/* Audit Meta */}
        <div className="text-[11px] text-slate-400 border-t border-slate-100 pt-3 flex flex-wrap justify-between gap-2">
          <span>تم الحجز: {new Date(sourceMaster.createdAt).toLocaleString('ar-EG')}</span>
          {sourceMaster.createdBy && <span>بواسطة: {sourceMaster.createdBy}</span>}
        </div>

        {/* Cancellation Confirmation Input Box */}
        {isCancelConfirmOpen && (
          <div className="bg-danger-50/60 border border-danger-200 rounded-xl p-3.5 space-y-3">
            <div className="text-xs font-bold text-danger-800">
              تأكيد إلغاء هذا الحجز بالكامل
            </div>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="سبب الإلغاء (اختياري، مثلاً: اعتذار المريض نهائياً)..."
              className="w-full text-xs min-h-[44px] px-3 border border-danger-300 rounded-lg bg-white"
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsCancelConfirmOpen(false)}
                className="text-xs min-h-[44px]"
              >
                تراجع
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={isActionLoading}
                onClick={handleConfirmCancel}
                className="text-xs min-h-[44px]"
              >
                تأكيد الإلغاء النهائي
              </Button>
            </div>
          </div>
        )}

        {/* Modal Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="min-h-[44px]"
          >
            إغلاق
          </Button>

          <div className="flex items-center gap-2">
            {onToggleApology && !isCancelConfirmOpen && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isActionLoading}
                onClick={async () => {
                  await onToggleApology(appointment);
                  onClose();
                }}
                className={`text-xs min-h-[44px] font-medium ${
                  isCancelledForDate
                    ? 'text-sky-700 border-sky-300 hover:bg-sky-50'
                    : 'text-amber-700 border-amber-300 hover:bg-amber-50'
                }`}
              >
                {isCancelledForDate ? 'إلغاء الاعتذار وإعادة الموعد' : 'اعتذار عن جلسة اليوم'}
              </Button>
            )}

            {canCheckIn && onCheckIn && !isCancelConfirmOpen && (
              <Button
                type="button"
                variant="primary"
                disabled={isActionLoading}
                onClick={async () => {
                  await onCheckIn(appointment);
                  onClose();
                }}
                className="min-h-[44px] text-xs font-semibold px-4"
              >
                تسجيل الحضور الآن
              </Button>
            )}

            {isCancellable && onCancel && !isCancelConfirmOpen && (
              <Button
                type="button"
                variant="outline"
                disabled={isActionLoading}
                onClick={() => setIsCancelConfirmOpen(true)}
                className="min-h-[44px] text-xs text-danger-600 border-danger-200 hover:bg-danger-50"
              >
                إلغاء الحجز
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
