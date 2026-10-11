import {
  getDocument,
  queryDocuments,
  createDocument,
  updateDocument,
  where,
  orderBy,
  limit,
  startAfter,
  type QueryConstraint,
} from '@/shared/lib/firebase/firestoreAdapter';
import {
  normalizePatientDocument,
  type PatientFormValues,
} from '../schemas/patientSchemas';
import type { Patient, PatientFilterState } from '../types/patientTypes';
import {
  formatDoctorHonorific,
  isPhoneSearchQuery,
  normalizePhone,
} from '../utils/patientUtils';
import { AppError, normalizeError } from '@/shared/lib/errors';

const DEFAULT_PAGE_LIMIT = 25;

/**
 * Fetches bounded list of patients from the clinic's isolated Firestore project.
 *
 * Implements bounded first-page loading with deterministic ordering (`createdAt desc`).
 * Tenant isolation is enforced at the cloud infrastructure level (isolated Firebase project per clinic).
 * Queries do NOT depend on `clinicId` equality filters.
 */
export async function fetchPatients(
  options?: {
    limitCount?: number;
    cursor?: string;
    filters?: PatientFilterState;
  }
): Promise<Patient[]> {
  try {
    const constraints: QueryConstraint[] = [];

    if (options?.filters?.billing && options.filters.billing !== 'all') {
      constraints.push(where('billing', '==', options.filters.billing));
    }

    constraints.push(orderBy('createdAt', 'desc'));

    if (options?.cursor) {
      constraints.push(startAfter(options.cursor));
    }

    constraints.push(limit(options?.limitCount ?? DEFAULT_PAGE_LIMIT));

    const rawDocs = await queryDocuments<Record<string, unknown>>('patients', constraints);

    const validatedPatients: Patient[] = [];
    for (const raw of rawDocs) {
      try {
        const patient = normalizePatientDocument(raw);
        validatedPatients.push(patient);
      } catch (err) {
        console.warn(`[patientApi] Skipping malformed patient doc id=${String(raw.id)}:`, err);
      }
    }

    return validatedPatients;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Fetches a single patient by ID from the clinic's isolated Firestore project.
 */
export async function fetchPatientById(patientId: string): Promise<Patient> {
  if (!patientId || typeof patientId !== 'string' || patientId.trim() === '') {
    throw new AppError({
      category: 'validation',
      code: 'invalid-patient-id',
      message: 'معرف المريض غير صالح.',
    });
  }

  try {
    const rawDoc = await getDocument<Record<string, unknown>>('patients', patientId);

    if (!rawDoc) {
      throw new AppError({
        category: 'not-found',
        code: 'patient-not-found',
        message: 'ملف المريض غير موجود أو تم نقله.',
      });
    }

    return normalizePatientDocument(rawDoc);
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Executes a targeted, bounded search across phone numbers or name prefixes.
 *
 * Bounded by limit(10) or limit(15) to preserve the Firestore Spark budget.
 *
 * Distinguishes:
 * - Phone queries: only when input contains NO letters and has at least 6 digits.
 * - Name queries: when input contains Arabic or Latin letters.
 */
export async function searchPatients(searchInput: string): Promise<Patient[]> {
  const queryText = searchInput.trim();
  if (!queryText) return [];

  try {
    let rawDocs: Record<string, unknown>[] = [];

    if (isPhoneSearchQuery(queryText)) {
      const cleanDigits = normalizePhone(queryText);
      // 1. Search by exact phone match (strictly bounded)
      rawDocs = await queryDocuments<Record<string, unknown>>('patients', [
        where('phone', '==', cleanDigits),
        limit(10),
      ]);
    } else {
      // 2. Search by name prefix (lexicographically bounded)
      rawDocs = await queryDocuments<Record<string, unknown>>('patients', [
        where('name', '>=', queryText),
        where('name', '<=', queryText + '\uf8ff'),
        limit(15),
      ]);
    }

    const validated: Patient[] = [];
    for (const raw of rawDocs) {
      try {
        const patient = normalizePatientDocument(raw);
        validated.push(patient);
      } catch (err) {
        console.warn(`[patientApi] Skipping search match id=${String(raw.id)}:`, err);
      }
    }

    return validated;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Registers a new patient record in Firestore.
 * `clinicId` is optional deployment/business metadata, NOT a security boundary.
 */
export async function createPatient(
  values: PatientFormValues,
  authorName?: string,
  clinicId?: string
): Promise<string> {
  try {
    const now = new Date().toISOString();
    const payload: Record<string, unknown> = {
      name: values.name.trim(),
      phone: normalizePhone(values.phone),
      age: values.age ?? null,
      gender: values.gender ?? 'male',
      address: values.address?.trim() ?? '',
      billing: values.billing,
      insuranceCompany: values.billing === 'insurance' ? values.insuranceCompany?.trim() ?? '' : '',
      contractType: values.billing === 'insurance' ? values.contractType ?? 'direct' : null,
      approvedSessions: values.billing === 'insurance' ? values.approvedSessions ?? 12 : null,
      approvedBodyParts: values.billing === 'insurance' ? values.approvedBodyParts ?? 1 : null,
      diagnosis: values.diagnosis?.trim() ?? '',
      affectedArea: values.affectedArea?.trim() ?? '',
      doctor: formatDoctorHonorific(values.doctor),
      programType: values.programType ?? 'regular',
      notes: values.notes?.trim() ?? '',
      createdAt: now,
      createdBy: authorName || 'استقبال المركز',
      updatedAt: now,
      lastUpdatedAt: now,
      lastUpdatedBy: authorName || 'استقبال المركز',
    };

    if (clinicId && clinicId.trim() !== '') {
      payload.clinicId = clinicId.trim();
    }

    const newId = await createDocument('patients', payload);
    return newId;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Updates an existing patient's profile using explicit patch semantics.
 * Preserves all unowned operational data (clinical evaluation sheets, cycles, etc.).
 */
export async function updatePatient(
  patientId: string,
  values: Partial<PatientFormValues>,
  authorName?: string
): Promise<void> {
  if (!patientId) {
    throw new AppError({
      category: 'validation',
      code: 'missing-patient-id',
      message: 'معرف المريض مطلوب لإجراء التعديل.',
    });
  }

  try {
    // Verify document existence before applying update
    await fetchPatientById(patientId);

    const now = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      updatedAt: now,
      lastUpdatedAt: now,
      updatedBy: authorName || 'طاقم المركز',
      lastUpdatedBy: authorName || 'طاقم المركز',
    };

    if (values.name !== undefined) updatePayload.name = values.name.trim();
    if (values.phone !== undefined) updatePayload.phone = normalizePhone(values.phone);
    if (values.age !== undefined) updatePayload.age = values.age ?? null;
    if (values.gender !== undefined) updatePayload.gender = values.gender;
    if (values.address !== undefined) updatePayload.address = values.address.trim();
    if (values.billing !== undefined) updatePayload.billing = values.billing;
    if (values.insuranceCompany !== undefined) updatePayload.insuranceCompany = values.insuranceCompany.trim();
    if (values.contractType !== undefined) updatePayload.contractType = values.contractType;
    if (values.approvedSessions !== undefined) updatePayload.approvedSessions = values.approvedSessions;
    if (values.approvedBodyParts !== undefined) updatePayload.approvedBodyParts = values.approvedBodyParts;
    if (values.diagnosis !== undefined) updatePayload.diagnosis = values.diagnosis.trim();
    if (values.affectedArea !== undefined) updatePayload.affectedArea = values.affectedArea.trim();
    if (values.doctor !== undefined) updatePayload.doctor = formatDoctorHonorific(values.doctor);
    if (values.programType !== undefined) updatePayload.programType = values.programType;
    if (values.notes !== undefined) updatePayload.notes = values.notes.trim();

    await updateDocument('patients', patientId, updatePayload);
  } catch (error) {
    throw normalizeError(error);
  }
}
