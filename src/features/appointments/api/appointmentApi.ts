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
  AppointmentMaster,
  AppointmentOccurrence,
  AppointmentFilterState,
  AppointmentStatus,
  MoveAppointmentInput,
  CopyAppointmentInput,
} from '../types/appointmentTypes';
import {
  evaluateAppointmentConflict,
  formatArabicSlotLabel,
  isFriday,
  normalizeDateStringToIso,
  normalizeTimeSlotKey,
  resolveDailyOccurrences,
  MAX_BEDS_PER_SLOT,
} from '../utils/appointmentUtils';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { AppError, normalizeError } from '@/shared/lib/errors/AppError';

/**
 * Resolves appointment occurrences for a specific target date via targeted, bounded queries.
 *
 * Query Strategy:
 * 1. Exact indexed query for one-off appointments on date: where('date', '==', targetDate)
 * 2. Exact indexed query for recurring masters on day of week: where('daysOfWeek', 'array-contains', dow)
 * 3. Domain resolution: evaluates recurrence range, cancelledDates exceptions (apologies), and daily statuses.
 *
 * Guaranteed: Zero arbitrary collection limiting hacks and NO unbounded collection dumps.
 */
export async function resolveAppointmentsForDate(targetDate: string): Promise<AppointmentOccurrence[]> {
  try {
    const normDate = normalizeDateStringToIso(targetDate);
    if (!normDate || isFriday(normDate)) {
      return []; // Friday closure returns zero occurrences
    }

    const d = new Date(`${normDate}T00:00:00`);
    const dayOfWeek = d.getDay(); // 0..6

    // 1. Exact indexed query for single-date appointments
    const oneOffPromise = queryDocuments<Record<string, unknown>>('appointments', [
      where('date', '==', normDate),
    ]);

    // 2. Exact indexed query for recurring masters active on this weekday
    const recurringPromise = queryDocuments<Record<string, unknown>>('appointments', [
      where('daysOfWeek', 'array-contains', dayOfWeek),
    ]);

    const [oneOffDocs, recurringDocs] = await Promise.all([oneOffPromise, recurringPromise]);

    // Normalize raw documents safely through domain normalization boundary
    const mastersMap = new Map<string, AppointmentMaster>();

    for (const raw of [...oneOffDocs, ...recurringDocs]) {
      try {
        const normalized = normalizeAppointmentDocument(raw);
        mastersMap.set(normalized.id, normalized);
      } catch (err) {
        console.warn('Skipping malformed appointment document during occurrence resolution:', raw?.id, err);
      }
    }

    return resolveDailyOccurrences(Array.from(mastersMap.values()), normDate);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches single appointment master by ID (Direct document lookup)
 */
export async function fetchAppointmentById(id: string): Promise<AppointmentMaster> {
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
 * General appointment query method.
 * When date filter is present, delegates directly to bounded occurrence resolution.
 */
export async function fetchAppointments(options?: {
  filters?: AppointmentFilterState;
  limitCount?: number;
}): Promise<AppointmentMaster[]> {
  try {
    const filters = options?.filters;

    // When filtering by specific date, return the source masters of resolved occurrences
    if (filters?.date) {
      const occurrences = await resolveAppointmentsForDate(filters.date);
      let list = occurrences.map((o) => o.sourceMaster);

      if (filters.doctorId) {
        list = list.filter((a) => a.doctorId === filters.doctorId);
      }

      if (filters.status && filters.status !== 'all') {
        list = list.filter((a) => a.status === filters.status);
      }

      if (filters.search?.trim()) {
        const q = filters.search.trim().toLowerCase();
        list = list.filter(
          (a) =>
            a.patientName.toLowerCase().includes(q) ||
            a.doctorName.toLowerCase().includes(q) ||
            (a.patientPhone && a.patientPhone.includes(q))
        );
      }

      return list;
    }

    // When query is unbounded by date, enforce bounded query by doctor or status
    const constraints: QueryConstraint[] = [];
    if (filters?.doctorId) {
      constraints.push(where('doctorUid', '==', filters.doctorId));
    }
    if (filters?.status && filters.status !== 'all') {
      constraints.push(where('status', '==', filters.status));
    }

    constraints.push(orderBy('createdAt', 'desc'));
    constraints.push(limit(options?.limitCount ?? 50));

    const rawDocs = await queryDocuments<Record<string, unknown>>('appointments', constraints);
    const result: AppointmentMaster[] = [];

    for (const raw of rawDocs) {
      try {
        result.push(normalizeAppointmentDocument(raw));
      } catch (normErr) {
        console.warn('Skipping malformed appointment document:', raw?.id, normErr);
      }
    }

    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      return result.filter(
        (a) =>
          a.patientName.toLowerCase().includes(q) ||
          a.doctorName.toLowerCase().includes(q) ||
          (a.patientPhone && a.patientPhone.includes(q))
      );
    }

    return result;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Creates new appointment with authoritative conflict detection & optimistic verification
 */
export async function createAppointment(
  values: AppointmentFormValues,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    const normDate = normalizeDateStringToIso(values.date);
    const normSlot = normalizeTimeSlotKey(values.timeSlot);

    // 1. Domain Friday check
    if (isFriday(normDate)) {
      throw new AppError({
        category: 'validation',
        message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
      });
    }

    // 2. Authoritative pre-write conflict check
    const existingOccurrences = await resolveAppointmentsForDate(normDate);
    const conflictResult = evaluateAppointmentConflict(existingOccurrences, {
      patientId: values.patientId,
      doctorId: values.doctorId,
      date: normDate,
      timeSlot: normSlot,
    });

    if (!conflictResult.isAllowed) {
      throw new AppError({
        category: 'conflict',
        message: conflictResult.reason || 'تعارض في المواعيد: الموعد غير متاح',
      });
    }

    // 3. Prepare payload conforming to Firestore security rules
    // Firestore security rules require: timeSlot is string && doctorUid is string && patientId is string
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
      timeSlot: normSlot,
      timeSlotLabel: formatArabicSlotLabel(normSlot),
      date: normDate,
      startDate: values.isRecurring ? normDate : undefined,
      daysOfWeek: values.isRecurring ? values.daysOfWeek || [] : undefined,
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

    // 4. Concurrency Verification: Re-check occurrences for race condition
    const postWriteOccurrences = await resolveAppointmentsForDate(normDate);
    const slotMatches = postWriteOccurrences.filter(
      (o) => o.timeSlot === normSlot && o.status !== 'cancelled'
    );

    if (slotMatches.length > MAX_BEDS_PER_SLOT) {
      // Race condition occurred: compensate by cancelling the created document
      await updateDocument('appointments', newId, {
        status: 'cancelled',
        cancellationReason: 'إلغاء تلقائي بسبب تعارض متزامن في سعة الأسرة',
        updatedAt: new Date().toISOString(),
      });

      throw new AppError({
        category: 'conflict',
        message: 'تعارض متزامن: تم حجز السرير الأخير من مستخدم آخر في نفس اللحظة',
      });
    }

    return normalizeAppointmentDocument({ id: newId, ...payload });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates an existing appointment master, re-validating conflicts if schedule fields change
 */
export async function updateAppointment(
  id: string,
  updates: Partial<AppointmentFormValues>,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    if (!id?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الموعد مطلوب' });
    }

    const current = await fetchAppointmentById(id);

    const targetDate = updates.date ? normalizeDateStringToIso(updates.date) : current.date;
    const targetSlot = updates.timeSlot ? normalizeTimeSlotKey(updates.timeSlot) : current.timeSlot;
    const targetDoctorId = updates.doctorId || current.doctorId;

    // If date, slot, or doctor changed, re-validate conflict
    const scheduleChanged =
      (updates.date && updates.date !== current.date) ||
      (updates.timeSlot && normalizeTimeSlotKey(updates.timeSlot) !== current.timeSlot) ||
      (updates.doctorId && updates.doctorId !== current.doctorId);

    if (scheduleChanged && targetDate) {
      if (isFriday(targetDate)) {
        throw new AppError({
          category: 'validation',
          message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
        });
      }

      const existing = await resolveAppointmentsForDate(targetDate);
      const conflict = evaluateAppointmentConflict(existing, {
        patientId: current.patientId,
        doctorId: targetDoctorId,
        date: targetDate,
        timeSlot: targetSlot,
        excludeMasterId: id,
      });

      if (!conflict.isAllowed) {
        throw new AppError({
          category: 'conflict',
          message: conflict.reason || 'تعارض في المواعيد: الموعد الجديد غير متاح',
        });
      }
    }

    const payload: Record<string, unknown> = {
      ...updates,
      updatedAt: new Date().toISOString(),
      updatedBy: authorName || 'الاستقبال',
    };

    if (updates.date) {
      payload.date = targetDate;
    }

    if (updates.timeSlot) {
      payload.timeSlot = targetSlot;
      payload.timeSlotLabel = formatArabicSlotLabel(targetSlot);
    }

    if (updates.doctorName) {
      const formatted = formatDoctorHonorific(updates.doctorName);
      payload.doctorName = formatted;
      payload.doctor = formatted;
    }

    if (updates.doctorId) {
      payload.doctorId = updates.doctorId;
      payload.doctorUid = updates.doctorId;
    }

    await updateDocument('appointments', id, payload);
    return await fetchAppointmentById(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Toggles single-day apology/cancellation for a specific occurrence date without cancelling future weeks
 */
export async function toggleApologyForDate(
  masterId: string,
  targetDate: string,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    const normDate = normalizeDateStringToIso(targetDate);
    const master = await fetchAppointmentById(masterId);

    let cancelledDates = Array.isArray(master.cancelledDates) ? [...master.cancelledDates] : [];
    const isCurrentlyCancelled = cancelledDates.includes(normDate);

    if (isCurrentlyCancelled) {
      cancelledDates = cancelledDates.filter((d) => d !== normDate);
    } else {
      cancelledDates.push(normDate);
    }

    await updateDocument('appointments', masterId, {
      cancelledDates,
      statusUpdatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: authorName || 'الاستقبال',
    });

    return await fetchAppointmentById(masterId);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Cancels an appointment master permanently across all future dates
 */
export async function cancelAppointment(
  id: string,
  reason?: string,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    const now = new Date().toISOString();
    await updateDocument('appointments', id, {
      status: 'cancelled',
      cancellationReason: reason || 'إلغاء الموعد بالكامل',
      statusUpdatedAt: now,
      updatedAt: now,
      updatedBy: authorName || 'الاستقبال',
    });

    return await fetchAppointmentById(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Finishes / Discharges a patient's recurring appointment course
 */
export async function finishAppointmentCourse(
  masterId: string,
  endDateStr: string,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    const normDate = normalizeDateStringToIso(endDateStr);
    const now = new Date().toISOString();

    await updateDocument('appointments', masterId, {
      status: 'completed',
      endDate: normDate,
      statusUpdatedAt: now,
      updatedAt: now,
      updatedBy: authorName || 'الاستقبال',
    });

    return await fetchAppointmentById(masterId);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Reschedules / Moves an appointment master to a new doctor, slot, and/or recurring days
 */
export async function moveAppointment(
  input: MoveAppointmentInput,
  authorName?: string
): Promise<AppointmentMaster> {
  try {
    const master = await fetchAppointmentById(input.masterId);
    const targetSlot = normalizeTimeSlotKey(input.targetTimeSlot);
    const targetDate = input.targetDate ? normalizeDateStringToIso(input.targetDate) : master.date;

    // Conflict validation
    if (targetDate) {
      const existing = await resolveAppointmentsForDate(targetDate);
      const conflict = evaluateAppointmentConflict(existing, {
        patientId: master.patientId,
        doctorId: input.targetDoctorId,
        date: targetDate,
        timeSlot: targetSlot,
        excludeMasterId: master.id,
      });

      if (!conflict.isAllowed) {
        throw new AppError({
          category: 'conflict',
          message: conflict.reason || 'تعارض في المواعيد: الموعد الجديد ممتلئ',
        });
      }
    }

    const payload: Record<string, unknown> = {
      doctorId: input.targetDoctorId,
      doctorUid: input.targetDoctorId,
      timeSlot: targetSlot,
      timeSlotLabel: formatArabicSlotLabel(targetSlot),
      updatedAt: new Date().toISOString(),
      updatedBy: authorName || 'الاستقبال',
    };

    if (input.targetDoctorName) {
      const formatted = formatDoctorHonorific(input.targetDoctorName);
      payload.doctorName = formatted;
      payload.doctor = formatted;
    }

    if (input.targetDaysOfWeek && input.targetDaysOfWeek.length > 0) {
      payload.daysOfWeek = input.targetDaysOfWeek.filter((d) => d !== 5);
    }

    if (input.targetDate) {
      payload.date = targetDate;
    }

    await updateDocument('appointments', input.masterId, payload);
    return await fetchAppointmentById(input.masterId);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Duplicates / Copies an existing appointment to target dates with conflict checks
 */
export async function copyAppointment(
  input: CopyAppointmentInput,
  authorName?: string
): Promise<{ createdCount: number }> {
  try {
    const master = await fetchAppointmentById(input.sourceMasterId);
    const targetSlot = input.targetTimeSlot ? normalizeTimeSlotKey(input.targetTimeSlot) : master.timeSlot;
    const targetDoctorId = input.targetDoctorId || master.doctorId;
    const targetDoctorName = input.targetDoctorName
      ? formatDoctorHonorific(input.targetDoctorName)
      : master.doctorName;

    let createdCount = 0;

    for (const rawDate of input.targetDates) {
      const date = normalizeDateStringToIso(rawDate);
      if (isFriday(date)) continue; // Double check Friday

      const existing = await resolveAppointmentsForDate(date);
      const conflict = evaluateAppointmentConflict(existing, {
        patientId: master.patientId,
        doctorId: targetDoctorId,
        date,
        timeSlot: targetSlot,
      });

      if (!conflict.isAllowed) continue; // Skip conflict dates

      const now = new Date().toISOString();
      await createDocument('appointments', {
        patientId: master.patientId,
        patientName: master.patientName,
        patientPhone: master.patientPhone || '',
        doctorId: targetDoctorId,
        doctorUid: targetDoctorId,
        doctorName: targetDoctorName,
        doctor: targetDoctorName,
        timeSlot: targetSlot,
        timeSlotLabel: formatArabicSlotLabel(targetSlot),
        date,
        bodyPart: master.bodyPart || '',
        status: 'scheduled',
        copiedFromId: master.id,
        createdAt: now,
        createdBy: authorName || 'الاستقبال',
        updatedAt: now,
        updatedBy: authorName || 'الاستقبال',
      });

      createdCount++;
    }

    return { createdCount };
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates appointment status (e.g. attended, waiting, completed)
 */
export async function updateAppointmentStatus(
  id: string,
  status: AppointmentStatus,
  meta?: {
    cancellationReason?: string;
    attendedAt?: string;
  },
  authorName?: string
): Promise<AppointmentMaster> {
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
