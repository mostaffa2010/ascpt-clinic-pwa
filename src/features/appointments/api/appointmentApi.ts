import {
  getDocument,
  queryDocuments,
  createDocument,
  updateDocument,
  where,
  orderBy,
  limit,
  type QueryConstraint,
} from '@/shared/lib/firebase/firestoreAdapter';
import {
  normalizeAppointmentDocument,
  type AppointmentFormValues,
} from '../schemas/appointmentSchemas';
import type {
  Appointment,
  AppointmentFilterState,
  AppointmentStatus,
} from '../types/appointmentTypes';
import {
  checkAppointmentConflict,
  formatArabicSlotLabel,
  isFriday,
} from '../utils/appointmentUtils';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { AppError, normalizeError } from '@/shared/lib/errors/AppError';

const DEFAULT_APPOINTMENTS_LIMIT = 100;

/**
 * Fetches bounded list of appointments from the clinic's isolated Firestore project.
 *
 * Query execution is strictly bounded. Tenant isolation is guaranteed at the cloud
 * project level; queries do NOT append `clinicId` equality filters.
 */
export async function fetchAppointments(
  options?: {
    filters?: AppointmentFilterState;
    limitCount?: number;
  }
): Promise<Appointment[]> {
  try {
    const constraints: QueryConstraint[] = [];
    const filters = options?.filters;

    if (filters?.date) {
      constraints.push(where('date', '==', filters.date));
    }

    if (filters?.doctorId) {
      constraints.push(where('doctorUid', '==', filters.doctorId));
    }

    if (filters?.status && filters.status !== 'all') {
      constraints.push(where('status', '==', filters.status));
    }

    // Default ordering by timeSlot if date is specified, otherwise by createdAt
    if (filters?.date) {
      constraints.push(orderBy('timeSlot', 'asc'));
    } else {
      constraints.push(orderBy('createdAt', 'desc'));
    }

    constraints.push(limit(options?.limitCount ?? DEFAULT_APPOINTMENTS_LIMIT));

    const rawDocs = await queryDocuments<Record<string, unknown>>('appointments', constraints);

    const appointments: Appointment[] = [];
    for (const raw of rawDocs) {
      try {
        const appt = normalizeAppointmentDocument(raw);
        appointments.push(appt);
      } catch (normErr) {
        console.warn('Failed to normalize appointment document:', raw?.id, normErr);
      }
    }

    // Client-side text filter if search string is provided
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      return appointments.filter(
        (a) =>
          a.patientName.toLowerCase().includes(q) ||
          a.doctorName.toLowerCase().includes(q) ||
          (a.patientPhone && a.patientPhone.includes(q))
      );
    }

    return appointments;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches single appointment by ID
 */
export async function fetchAppointmentById(id: string): Promise<Appointment> {
  try {
    if (!id?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الموعد مطلوب' });
    }

    const raw = await getDocument<Record<string, unknown>>('appointments', id);
    if (!raw) {
      throw new AppError({ category: 'not-found', message: `الموعد برقم ${id} غير موجود` });
    }

    return normalizeAppointmentDocument(raw);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Creates new appointment with strict validation and conflict checking
 */
export async function createAppointment(
  values: AppointmentFormValues,
  authorName?: string
): Promise<Appointment> {
  try {
    // 1. Business Rule: Reject Friday bookings
    if (isFriday(values.date)) {
      throw new AppError({
        category: 'validation',
        message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
      });
    }

    // 2. Business Rule: Check for conflicts on the candidate date and slot
    const existing = await fetchAppointments({
      filters: { date: values.date },
    });

    const conflict = checkAppointmentConflict(existing, {
      patientId: values.patientId,
      date: values.date,
      timeSlot: values.timeSlot,
    });

    if (conflict.hasConflict) {
      throw new AppError({
        category: 'validation',
        message: conflict.reason || 'تعارض في المواعيد: المريض لديه حجز في نفس الموعد',
      });
    }

    // 3. Prepare payload conforming to Firestore security rules
    // Rules require: timeSlot is string && doctorUid is string && patientId is string
    const formattedDoctor = formatDoctorHonorific(values.doctorName);
    const now = new Date().toISOString();

    const payload: Record<string, unknown> = {
      patientId: values.patientId,
      patientName: values.patientName,
      patientPhone: values.patientPhone || '',
      doctorId: values.doctorId,
      doctorUid: values.doctorId, // Firestore rules contract
      doctorName: formattedDoctor,
      doctor: formattedDoctor,
      timeSlot: values.timeSlot,
      timeSlotLabel: formatArabicSlotLabel(values.timeSlot),
      date: values.date,
      startDate: values.isRecurring ? values.date : undefined,
      daysOfWeek: values.isRecurring ? (values.daysOfWeek || []) : undefined,
      daysPattern: values.daysPattern,
      bodyPart: values.bodyPart || '',
      notes: values.notes || '',
      isWalkIn: Boolean(values.isWalkIn),
      status: values.isWalkIn ? 'waiting' : 'scheduled',
      cancelledDates: [],
      createdAt: now,
      createdBy: authorName || 'الاستقبال',
      updatedAt: now,
      updatedBy: authorName || 'الاستقبال',
    };

    const newId = await createDocument('appointments', payload);
    return normalizeAppointmentDocument({ id: newId, ...payload });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates an existing appointment
 */
export async function updateAppointment(
  id: string,
  updates: Partial<AppointmentFormValues>,
  authorName?: string
): Promise<Appointment> {
  try {
    if (!id?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الموعد مطلوب' });
    }

    if (updates.date && isFriday(updates.date)) {
      throw new AppError({
        category: 'validation',
        message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
      });
    }

    const payload: Record<string, unknown> = {
      ...updates,
      updatedAt: new Date().toISOString(),
      updatedBy: authorName || 'الاستقبال',
    };

    if (updates.doctorName) {
      const formatted = formatDoctorHonorific(updates.doctorName);
      payload.doctorName = formatted;
      payload.doctor = formatted;
    }

    if (updates.doctorId) {
      payload.doctorUid = updates.doctorId;
    }

    if (updates.timeSlot) {
      payload.timeSlotLabel = formatArabicSlotLabel(updates.timeSlot);
    }

    await updateDocument('appointments', id, payload);
    return await fetchAppointmentById(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates appointment status (e.g., attended, cancelled, waiting, completed)
 */
export async function updateAppointmentStatus(
  id: string,
  status: AppointmentStatus,
  meta?: {
    cancellationReason?: string;
    attendedAt?: string;
  },
  authorName?: string
): Promise<Appointment> {
  try {
    if (!id?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الموعد مطلوب' });
    }

    const now = new Date().toISOString();
    const payload: Record<string, unknown> = {
      status,
      statusUpdatedAt: now,
      updatedAt: now,
      updatedBy: authorName || 'الاستقبال',
    };

    if (status === 'attended') {
      payload.attendedAt = meta?.attendedAt || now;
    }

    if (status === 'cancelled' && meta?.cancellationReason) {
      payload.cancellationReason = meta.cancellationReason;
    }

    await updateDocument('appointments', id, payload);
    return await fetchAppointmentById(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Cancels an appointment with optional reason
 */
export async function cancelAppointment(
  id: string,
  reason?: string,
  authorName?: string
): Promise<Appointment> {
  return updateAppointmentStatus(
    id,
    'cancelled',
    { cancellationReason: reason || 'إلغاء الموعد' },
    authorName
  );
}
