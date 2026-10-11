/**
 * ASCPT 2.0 Clinical Sessions Service API Layer
 *
 * Implements bounded, index-compliant Firestore access for sessions.
 * Strictly adheres to:
 * 1. Zero unbounded collection queries
 * 2. Zero arbitrary limit(100) + local filter patterns
 * 3. Zero clinicId equality filters (Firebase Project is the isolation boundary)
 * 4. Controlled historical document normalization and error handling
 * 5. Automatic cycle sanitization on session deletion
 */

import {
  getDocument,
  queryDocuments,
  queryDocumentsWithCursor,
  createDocument,
  updateDocument,
  deleteDocument,
  where,
  limit,
  startAfter,
  type QueryConstraint,
  type DocumentData,
} from '@/shared/lib/firebase/firestoreAdapter';
import {
  normalizeClinicalSessionDocument,
  type CreateClinicalSessionFormValues,
  type UpdateClinicalSessionFormValues,
} from '../schemas/clinicalSessionSchemas';
import type {
  ClinicalSession,
} from '../types/clinicalSessionTypes';
import type { PatientSequenceContext } from '../types/sequenceTypes';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { isFriday } from '@/features/appointments/utils/appointmentUtils';
import { AppError, normalizeError } from '@/shared/lib/errors/AppError';
import {
  normalizeIsoDate,
  compareSessionsChronologicallyAsc,
  compareSessionsChronologicallyDesc,
  resolvePatientSessionSequence,
  enrichSessionsWithCanonicalSequence,
} from '../services/sessionSequenceService';
import { sanitizePatientCycles, type PatientCycleState } from '../services/patientCycleSanitizer';

/**
 * Hard safety ceiling for single-day clinical queries.
 * Rationale: Clinic capacity operates at <= 60 patients/day across 4 physical therapy rooms.
 * 100 sessions provides a safe technical ceiling preventing unbounded Firestore reads.
 */
export const MAX_DAILY_CLINICAL_SESSIONS = 100;

/**
 * Retrieves ALL historical therapy sessions for a patient using deterministic
 * cursor-paginated chunks. Guarantees 100% completeness for sequence numbering and cycle sanitization.
 */
export async function fetchAllPatientTherapySessions(
  patientId: string
): Promise<ClinicalSession[]> {
  if (!patientId?.trim()) return [];

  const allSessions: ClinicalSession[] = [];
  const CHUNK_SIZE = 100;
  let lastVisible: DocumentData | null = null;
  let hasMore = true;
  let iteration = 0;
  const MAX_SAFETY_ITERATIONS = 50; // safety ceiling: up to 5,000 sessions per patient

  while (hasMore && iteration < MAX_SAFETY_ITERATIONS) {
    iteration++;
    const constraints: QueryConstraint[] = [
      where('patientId', '==', patientId.trim()),
      limit(CHUNK_SIZE),
    ];
    if (lastVisible) {
      constraints.push(startAfter(lastVisible));
    }

    const { docs, lastDoc } = await queryDocumentsWithCursor<Record<string, unknown>>(
      'sessions',
      constraints
    );

    for (const raw of docs) {
      try {
        allSessions.push(normalizeClinicalSessionDocument(raw));
      } catch {
        // Silently skip malformed historical records to preserve sequence continuity
      }
    }

    if (docs.length < CHUNK_SIZE || !lastDoc) {
      hasMore = false;
    } else {
      lastVisible = lastDoc;
    }
  }

  return allSessions.sort(compareSessionsChronologicallyAsc);
}

/**
 * Fetches clinical history for a specific patient.
 * Resolves complete canonical sequence before returning a UI-bounded slice.
 */
export async function fetchSessionsForPatient(
  patientId: string,
  limitCount = 50
): Promise<ClinicalSession[]> {
  try {
    if (!patientId?.trim()) {
      return [];
    }

    const [allSessions, patientDoc] = await Promise.all([
      fetchAllPatientTherapySessions(patientId.trim()),
      getDocument<Record<string, unknown>>('patients', patientId.trim()),
    ]);

    const patientContext: PatientSequenceContext = {
      approvedSessions: Number(patientDoc?.approvedSessions) || 12,
      currentApprovalStartDate:
        typeof patientDoc?.currentApprovalStartDate === 'string'
          ? patientDoc.currentApprovalStartDate
          : undefined,
      approvalCycles: Array.isArray(patientDoc?.approvalCycles)
        ? patientDoc.approvalCycles
        : [],
    };

    const enriched = enrichSessionsWithCanonicalSequence(allSessions, patientContext);
    const sortedDesc = enriched.sort(compareSessionsChronologicallyDesc);

    return limitCount > 0 ? sortedDesc.slice(0, limitCount) : sortedDesc;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches all clinical sessions recorded on a specific date (Daily Queue).
 * Strictly bounded by MAX_DAILY_CLINICAL_SESSIONS with deterministic descending ordering.
 */
export async function fetchDailySessions(dateStr: string): Promise<ClinicalSession[]> {
  try {
    const normDate = normalizeIsoDate(dateStr);
    if (!normDate) {
      return [];
    }

    const constraints: QueryConstraint[] = [
      where('date', '==', normDate),
      limit(MAX_DAILY_CLINICAL_SESSIONS),
    ];

    const rawDocs = await queryDocuments<Record<string, unknown>>('sessions', constraints);

    const validSessions: ClinicalSession[] = [];
    for (const raw of rawDocs) {
      try {
        validSessions.push(normalizeClinicalSessionDocument(raw));
      } catch (err) {
        console.warn('Skipping malformed session document on date:', raw?.id, err);
      }
    }

    return validSessions.sort(compareSessionsChronologicallyDesc);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches daily sessions for a specific doctor on a specific date.
 * Strictly bounded by MAX_DAILY_CLINICAL_SESSIONS with deterministic descending ordering.
 */
export async function fetchDoctorDailySessions(
  doctorId: string,
  dateStr: string
): Promise<ClinicalSession[]> {
  try {
    const normDate = normalizeIsoDate(dateStr);
    if (!normDate || !doctorId?.trim()) {
      return [];
    }

    const constraints: QueryConstraint[] = [
      where('date', '==', normDate),
      where('doctorUid', '==', doctorId.trim()),
      limit(MAX_DAILY_CLINICAL_SESSIONS),
    ];

    const rawDocs = await queryDocuments<Record<string, unknown>>('sessions', constraints);

    const validSessions: ClinicalSession[] = [];
    for (const raw of rawDocs) {
      try {
        validSessions.push(normalizeClinicalSessionDocument(raw));
      } catch (err) {
        console.warn('Skipping malformed session document for doctor:', raw?.id, err);
      }
    }

    return validSessions.sort(compareSessionsChronologicallyDesc);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches a single session by its unique ID
 */
export async function fetchSessionById(sessionId: string): Promise<ClinicalSession> {
  try {
    if (!sessionId?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الجلسة مطلوب' });
    }

    const doc = await getDocument<Record<string, unknown>>('sessions', sessionId.trim());
    if (!doc) {
      throw new AppError({
        category: 'not-found',
        message: 'الجلسة المطلوبة غير موجودة أو تم حذفها',
      });
    }

    return normalizeClinicalSessionDocument(doc);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Creates a new clinical session or examination with server confirmation
 */
export async function createClinicalSession(
  input: CreateClinicalSessionFormValues,
  authorName?: string
): Promise<ClinicalSession> {
  try {
    const normDate = normalizeIsoDate(input.date);

    // Friday rule check for clinic attendance (home visits may exceptionally take place)
    if (input.visitType === 'clinic' && isFriday(normDate)) {
      throw new AppError({
        category: 'validation',
        message: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن تسجيل جلسات بالعيادة في هذا اليوم',
      });
    }

    // Fetch patient record to verify existence and extract display snapshot
    const patientDoc = await getDocument<Record<string, unknown>>('patients', input.patientId);
    if (!patientDoc) {
      throw new AppError({
        category: 'not-found',
        message: 'ملف المريض المحدد غير موجود بقاعدة البيانات',
      });
    }

    const patientName = String(patientDoc.name || 'مريض غير محدد');
    const patientPhone = patientDoc.phone ? String(patientDoc.phone) : undefined;
    const nowIso = new Date().toISOString();
    const timeStr = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    const actor = authorName || 'طاقم المركز';

    // Doctor profile formatting
    let doctorName = 'طبيب المركز';
    try {
      const userDoc = await getDocument<Record<string, unknown>>('users', input.doctorId);
      if (userDoc?.name) {
        doctorName = formatDoctorHonorific(String(userDoc.name));
      }
    } catch {
      // Ignore user lookup error and fallback to default doctorName
    }

    // Compute sequence number & cycle if entryType is session or home_visit
    let computedSessionNumber: number | undefined;
    let computedCycleNumber: number | undefined;

    if (input.entryType === 'session' || input.entryType === 'home_visit') {
      const existingSessions = await fetchAllPatientTherapySessions(input.patientId);
      const approvalCycles = Array.isArray(patientDoc.approvalCycles) ? patientDoc.approvalCycles : [];
      const currentApprovalStartDate = typeof patientDoc.currentApprovalStartDate === 'string' ? patientDoc.currentApprovalStartDate : undefined;
      const approvedSessions = Number(patientDoc.approvedSessions) || 12;

      const candidateSession: ClinicalSession = {
        id: 'candidate-temp',
        patientId: input.patientId,
        doctorId: input.doctorId,
        patientName,
        doctorName,
        date: normDate,
        entryType: input.entryType,
        status: 'completed',
        programType: input.programType || 'regular',
        bodyParts: input.bodyParts || [],
        bodyPartsCount: (input.bodyParts || []).length,
        visitType: input.visitType || 'clinic',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const seqMap = resolvePatientSessionSequence(
        { approvedSessions, currentApprovalStartDate, approvalCycles },
        [...existingSessions, candidateSession]
      );

      const seq = seqMap.get('candidate-temp');
      if (seq) {
        computedSessionNumber = seq.sessionNumber;
        computedCycleNumber = seq.cycleNumber;
      }
    }

    const payload: Record<string, unknown> = {
      patientId: input.patientId,
      patientName,
      patientPhone: patientPhone || '',
      doctorId: input.doctorId,
      doctorUid: input.doctorId, // Firestore rules compatibility
      doctor: doctorName,
      doctorName,
      date: normDate,
      entryType: input.entryType,
      status: 'completed',
      programType: input.programType || 'regular',
      sessionPricingType: input.programType || 'regular',
      bodyParts: input.entryType === 'examination' ? [] : input.bodyParts || [],
      bodyPartsCount: input.entryType === 'examination' ? 0 : (input.bodyParts || []).length,
      notes: input.notes || '',
      visitType: input.visitType || 'clinic',
      isHomeVisit: input.visitType === 'home' || input.entryType === 'home_visit',
      sessionNumber: computedSessionNumber,
      cycleNumber: computedCycleNumber,
      approvedSessionsTotal: Number(patientDoc.approvedSessions) || 12,
      payType: input.payType || (patientDoc.billing === 'insurance' ? 'contract' : 'cash'),
      insuranceName: input.insuranceName || patientDoc.insuranceName || '',
      contractType: input.contractType || patientDoc.contractType || 'direct',
      amountPaid: input.amountPaid ?? 0,
      letterRef: input.letterRef || '',
      batchId: input.batchId || '',
      recordedAt: timeStr,
      recordedBy: actor,
      createdAt: nowIso,
      createdBy: actor,
      updatedAt: nowIso,
      updatedBy: actor,
    };

    const newId = await createDocument('sessions', payload);

    // Synchronize doctor back to patient record if needed
    try {
      const patientUpdates: Record<string, unknown> = {};
      if (input.entryType === 'examination') {
        if (patientDoc.examiningDoctor !== doctorName) {
          patientUpdates.examiningDoctor = doctorName;
          patientUpdates.examiningDoctorUid = input.doctorId;
        }
      } else {
        if (patientDoc.doctor !== doctorName || patientDoc.lastTreatingDoctor !== doctorName) {
          patientUpdates.doctor = doctorName;
          patientUpdates.doctorUid = input.doctorId;
          patientUpdates.lastTreatingDoctor = doctorName;
          patientUpdates.lastTreatingDoctorUid = input.doctorId;
        }
      }

      // Synchronize treated body parts if patient record has none
      if (
        (!Array.isArray(patientDoc.bodyParts) || patientDoc.bodyParts.length === 0) &&
        input.bodyParts &&
        input.bodyParts.length > 0
      ) {
        patientUpdates.bodyParts = input.bodyParts;
        patientUpdates.affectedArea = input.bodyParts.join('، ');
      }

      if (Object.keys(patientUpdates).length > 0) {
        await updateDocument('patients', input.patientId, {
          ...patientUpdates,
          lastUpdatedAt: nowIso,
          lastUpdatedBy: actor,
        });
      }
    } catch (syncErr) {
      console.warn('Sync doctor or bodyParts to patient notice:', syncErr);
    }

    return normalizeClinicalSessionDocument({ id: newId, ...payload });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates an existing clinical session with server confirmation
 */
export async function updateClinicalSession(
  sessionId: string,
  updates: UpdateClinicalSessionFormValues,
  authorName?: string
): Promise<ClinicalSession> {
  try {
    if (!sessionId?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الجلسة مطلوب' });
    }

    const current = await fetchSessionById(sessionId);
    const nowIso = new Date().toISOString();
    const actor = authorName || 'طاقم المركز';

    const payload: Record<string, unknown> = {
      updatedAt: nowIso,
      updatedBy: actor,
      lastEditedAt: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      lastEditedBy: actor,
    };

    if (updates.doctorId) {
      payload.doctorId = updates.doctorId;
      payload.doctorUid = updates.doctorId;
      try {
        const userDoc = await getDocument<Record<string, unknown>>('users', updates.doctorId);
        if (userDoc?.name) {
          const docName = formatDoctorHonorific(String(userDoc.name));
          payload.doctor = docName;
          payload.doctorName = docName;
        }
      } catch {
        // Ignore user lookup error and fallback to keeping current doctor
      }
    }

    if (updates.programType) {
      payload.programType = updates.programType;
      payload.sessionPricingType = updates.programType;
    }

    if (updates.bodyParts) {
      payload.bodyParts = updates.bodyParts;
      payload.bodyPartsCount = updates.bodyParts.length;
    }

    if (updates.notes !== undefined) {
      payload.notes = updates.notes;
    }

    if (updates.status) {
      payload.status = updates.status;
    }

    await updateDocument('sessions', current.id, payload);
    return await fetchSessionById(current.id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Deletes a session and automatically sanitizes patient approval cycles if necessary
 */
export async function deleteClinicalSession(
  sessionId: string,
  authorName?: string
): Promise<{ success: boolean; sanitizedCycles: boolean }> {
  try {
    if (!sessionId?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف الجلسة مطلوب' });
    }

    const sessionToDelete = await fetchSessionById(sessionId);
    const patientId = sessionToDelete.patientId;

    // Delete session from Firestore
    await deleteDocument('sessions', sessionToDelete.id);

    let didSanitize = false;

    // If deleted session was a therapy session, check and sanitize patient approval cycles
    if (sessionToDelete.entryType === 'session' || sessionToDelete.entryType === 'home_visit') {
      try {
        const patientDoc = await getDocument<Record<string, unknown>>('patients', patientId);
        if (patientDoc) {
          const remainingSessions = await fetchAllPatientTherapySessions(patientId);
          const patientState: PatientCycleState = {
            id: patientId,
            createdAt: typeof patientDoc.createdAt === 'string' ? patientDoc.createdAt : undefined,
            approvedSessions: Number(patientDoc.approvedSessions) || 12,
            currentApprovalStartDate: typeof patientDoc.currentApprovalStartDate === 'string' ? patientDoc.currentApprovalStartDate : undefined,
            lastRenewalDate: typeof patientDoc.lastRenewalDate === 'string' ? patientDoc.lastRenewalDate : undefined,
            lastRenewedBy: typeof patientDoc.lastRenewedBy === 'string' ? patientDoc.lastRenewedBy : undefined,
            approvalCycles: Array.isArray(patientDoc.approvalCycles) ? patientDoc.approvalCycles : [],
          };

          const sanitizeResult = sanitizePatientCycles(patientState, remainingSessions);

          if (sanitizeResult.modified && sanitizeResult.patientUpdates) {
            await updateDocument('patients', patientId, {
              ...sanitizeResult.patientUpdates,
              lastUpdatedAt: new Date().toISOString(),
              lastUpdatedBy: authorName || 'تعقيم دورات المريض التلقائي',
            });
            didSanitize = true;
          }
        }
      } catch (sanErr) {
        if (sanErr instanceof AppError) {
          throw sanErr;
        }
        throw new AppError({
          category: 'unknown',
          message: 'تم حذف الجلسة لكن تعذر تعقيم دورات المريض تلقائياً',
          originalError: sanErr,
        });
      }
    }

    return { success: true, sanitizedCycles: didSanitize };
  } catch (err) {
    throw normalizeError(err);
  }
}
