/**
 * ASCPT 2.0 Patient Clinical Profile (Medical Documentation) API Layer
 *
 * Interacts with patient's clinicalSheet field in /patients/{id}.
 * Separates persistent medical documentation from individual session logs.
 */

import { getDocument, updateDocument } from '@/shared/lib/firebase/firestoreAdapter';
import {
  normalizeClinicalProfile,
  type ClinicalProfileFormValues,
} from '../schemas/clinicalProfileSchemas';
import type { ClinicalProfile } from '../types/clinicalProfileTypes';
import { AppError, normalizeError } from '@/shared/lib/errors/AppError';

/**
 * Fetches the medical documentation (clinicalSheet) for a specific patient
 */
export async function fetchClinicalProfile(patientId: string): Promise<ClinicalProfile | null> {
  try {
    if (!patientId?.trim()) {
      return null;
    }

    const patientDoc = await getDocument<Record<string, unknown>>('patients', patientId.trim());
    if (!patientDoc) {
      throw new AppError({
        category: 'not-found',
        message: 'ملف المريض المطلوب غير موجود بقاعدة البيانات',
      });
    }

    return normalizeClinicalProfile(patientDoc.clinicalSheet);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Updates patient medical documentation (clinicalSheet) with server confirmation
 */
export async function updateClinicalProfile(
  patientId: string,
  input: ClinicalProfileFormValues,
  authorName?: string
): Promise<ClinicalProfile> {
  try {
    if (!patientId?.trim()) {
      throw new AppError({ category: 'validation', message: 'معرف المريض مطلوب' });
    }

    const patientDoc = await getDocument<Record<string, unknown>>('patients', patientId.trim());
    if (!patientDoc) {
      throw new AppError({
        category: 'not-found',
        message: 'ملف المريض المطلوب غير موجود بقاعدة البيانات',
      });
    }

    const nowIso = new Date().toISOString();
    const actor = authorName || 'الطبيب المعالج';

    const sheetPayload: Record<string, unknown> = {
      diagnosis: input.diagnosis.trim(),
      affectedArea: input.affectedArea?.trim() || '',
      programType: input.programType,
      modalities: input.modalities || [],
      procedures: input.procedures || [],
      exercises: input.exercises || [],
      exerciseDetails: input.exerciseDetails?.trim() || '',
      plannedSessions: input.plannedSessions || 12,
      doctorNotes: input.doctorNotes?.trim() || '',
      lastUpdated: nowIso,
      updatedBy: actor,
    };

    const patientUpdates: Record<string, unknown> = {
      clinicalSheet: sheetPayload,
      programType: input.programType,
      affectedArea: input.affectedArea?.trim() || patientDoc.affectedArea,
      lastUpdatedAt: nowIso,
      lastUpdatedBy: actor,
    };

    await updateDocument('patients', patientId.trim(), patientUpdates);

    const updatedProfile = normalizeClinicalProfile(sheetPayload);
    if (!updatedProfile) {
      throw new AppError({
        category: 'validation',
        message: 'فشل تهيئة الشيت الطبي بعد التحديث',
      });
    }

    return updatedProfile;
  } catch (err) {
    throw normalizeError(err);
  }
}
