import { z } from 'zod';
import type {
  AppointmentMaster,
  AppointmentStatus,
  AppointmentDaysPattern,
} from '../types/appointmentTypes';
import {
  isFriday,
  formatArabicSlotLabel,
  normalizeDateStringToIso,
  normalizeTimeSlotKey,
} from '../utils/appointmentUtils';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { AppError } from '@/shared/lib/errors';

export const APPOINTMENT_STATUSES = [
  'scheduled',
  'attended',
  'waiting',
  'completed',
  'discharged',
  'cancelled',
  'no-show',
] as const;

export const appointmentStatusSchema = z.enum(APPOINTMENT_STATUSES);

/**
 * Appointment Creation & Editing Form Schema
 *
 * Strictly enforces business rules:
 * - Patient and Doctor are required.
 * - TimeSlot is required.
 * - Single-date appointments reject Friday (clinic closure).
 * - Recurring appointments reject Day 5 (Friday) in daysOfWeek.
 */
export const appointmentFormSchema = z.object({
  patientId: z.string().trim().min(1, 'من فضلك اختر المريض من السجل'),
  patientName: z.string().trim().min(2, 'اسم المريض مطلوب'),
  patientPhone: z.string().trim().optional(),

  doctorId: z.string().trim().min(1, 'من فضلك اختر الطبيب المعالج'),
  doctorName: z.string().trim().min(2, 'اسم الطبيب مطلوب'),

  timeSlot: z.string().trim().min(1, 'من فضلك اختر وقت الموعد'),

  // Date must be ISO string (YYYY-MM-DD) and NOT fall on Friday
  date: z
    .string()
    .trim()
    .min(1, 'تاريخ الموعد مطلوب')
    .refine((val) => !isFriday(val), {
      message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
    }),

  isRecurring: z.boolean(),
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .refine((days) => !days || !days.includes(5), {
      message: 'يوم الجمعة عطلة رسمية بالمركز ولا يمكن إدراجه ضمن أيام الحضور',
    })
    .optional(),
  daysPattern: z.enum(['sat_mon_wed', 'sun_tue_thu', 'daily', 'custom']).optional(),

  bodyPart: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  isWalkIn: z.boolean().optional(),
});

export type AppointmentFormValues = z.infer<typeof appointmentFormSchema>;

export const appointmentCancelSchema = z.object({
  reason: z.string().trim().optional(),
});

export type AppointmentCancelValues = z.infer<typeof appointmentCancelSchema>;

/**
 * Normalizes any timestamp or date value to an ISO-8601 string safely
 */
function toIsoSafe(val: unknown, fallback: string): string {
  if (!val) return fallback;
  if (typeof val === 'string') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? fallback : val.toISOString();
  }
  return fallback;
}

/**
 * Normalizes raw Firestore appointment document into canonical domain AppointmentMaster model.
 * Malformed historical records missing mandatory relationships throw a controlled AppError.
 */
export function normalizeAppointmentDocument(raw: Record<string, unknown>): AppointmentMaster {
  const now = new Date().toISOString();
  const id = String(raw.id || raw._id || '').trim();

  if (!id) {
    throw new AppError({
      category: 'validation',
      message: 'المستند غير صالح: معرف الموعد مفقود',
    });
  }

  // Canonical Relational Identifiers (Source of Truth)
  const patientId = String(raw.patientId || '').trim();
  if (!patientId) {
    throw new AppError({
      category: 'validation',
      message: `المستند برقم ${id} غير صالح: معرف المريض (patientId) مفقود`,
    });
  }

  const rawDoctorId = raw.doctorId || raw.doctorUid || '';
  const doctorId = String(rawDoctorId).trim();
  if (!doctorId) {
    throw new AppError({
      category: 'validation',
      message: `المستند برقم ${id} غير صالح: معرف الطبيب (doctorId / doctorUid) مفقود`,
    });
  }

  // Display Snapshots
  const patientName = String(raw.patientName || raw.patient || 'مريض غير محدد');
  const patientPhone = raw.patientPhone || raw.phone ? String(raw.patientPhone || raw.phone) : undefined;
  const rawDoctorName = String(raw.doctorName || raw.doctor || 'طبيب عام');
  const doctorName = formatDoctorHonorific(rawDoctorName);

  // Time & Slot
  const rawTimeSlot = String(raw.timeSlot || raw.slot || '').trim();
  if (!rawTimeSlot) {
    throw new AppError({
      category: 'validation',
      message: `المستند برقم ${id} غير صالح: توقيت الموعد (timeSlot) مفقود`,
    });
  }
  const timeSlot = normalizeTimeSlotKey(rawTimeSlot);
  const timeSlotLabel = raw.timeSlotLabel ? String(raw.timeSlotLabel) : formatArabicSlotLabel(timeSlot);

  // Date & Recurrence
  const date = raw.date ? normalizeDateStringToIso(String(raw.date)) : undefined;
  const startDate = raw.startDate ? normalizeDateStringToIso(String(raw.startDate)) : undefined;
  const endDate = raw.endDate ? normalizeDateStringToIso(String(raw.endDate)) : undefined;

  let daysOfWeek: number[] | undefined;
  if (Array.isArray(raw.daysOfWeek)) {
    daysOfWeek = raw.daysOfWeek
      .map((n) => Number(n))
      .filter((n) => !isNaN(n) && n !== 5); // Exclude Friday
  }

  const daysPattern = raw.daysPattern as AppointmentDaysPattern | undefined;

  // Status mapping
  let status: AppointmentStatus = 'scheduled';
  const rawStatus = String(raw.status || '').toLowerCase();
  if (APPOINTMENT_STATUSES.includes(rawStatus as AppointmentStatus)) {
    status = rawStatus as AppointmentStatus;
  } else if (rawStatus === 'completed' || rawStatus === 'finished') {
    status = 'completed';
  } else if (rawStatus === 'discharged') {
    status = 'discharged';
  } else if (rawStatus === 'waiting' || raw.isWalkIn) {
    status = 'waiting';
  }

  // Cancelled dates list (single-day cancellation exceptions / apologies)
  let cancelledDates: string[] | undefined;
  if (Array.isArray(raw.cancelledDates)) {
    cancelledDates = raw.cancelledDates
      .map((d) => normalizeDateStringToIso(String(d)))
      .filter(Boolean);
  }

  // Daily status overrides map
  let dailyStatuses: Record<string, AppointmentStatus> | undefined;
  if (typeof raw.dailyStatuses === 'object' && raw.dailyStatuses !== null) {
    dailyStatuses = raw.dailyStatuses as Record<string, AppointmentStatus>;
  }

  return {
    id,
    clinicId: raw.clinicId ? String(raw.clinicId) : undefined,
    patientId,
    patientName,
    patientPhone,
    doctorId,
    doctorName,
    timeSlot,
    timeSlotLabel,
    date,
    startDate,
    endDate,
    daysOfWeek,
    daysPattern,
    bodyPart: raw.bodyPart ? String(raw.bodyPart) : undefined,
    status,
    cancelledDates,
    dailyStatuses,
    copiedFromId: raw.copiedFromId ? String(raw.copiedFromId) : undefined,
    cancellationReason: raw.cancellationReason ? String(raw.cancellationReason) : undefined,
    isWalkIn: Boolean(raw.isWalkIn),
    notes: raw.notes ? String(raw.notes) : undefined,
    attendedAt: raw.attendedAt ? String(raw.attendedAt) : undefined,
    statusUpdatedAt: raw.statusUpdatedAt ? String(raw.statusUpdatedAt) : undefined,
    createdAt: toIsoSafe(raw.createdAt, now),
    createdBy: raw.createdBy ? String(raw.createdBy) : undefined,
    updatedAt: toIsoSafe(raw.updatedAt || raw.lastUpdatedAt, now),
    updatedBy: raw.updatedBy || raw.lastUpdatedBy ? String(raw.updatedBy || raw.lastUpdatedBy) : undefined,
  };
}
