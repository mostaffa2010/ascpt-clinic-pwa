/**
 * ASCPT 2.0 Clinical Session Zod Schemas & Document Normalization
 */

import { z } from 'zod';
import type {
  ClinicalSession,
  ClinicalEntryType,
  ClinicalSessionStatus,
} from '../types/clinicalSessionTypes';
import type { ClinicalProgramType } from '../types/clinicalProfileTypes';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { AppError } from '@/shared/lib/errors/AppError';
import { normalizeIsoDate } from '../services/sessionSequenceService';

export const clinicalEntryTypes = ['session', 'examination', 'home_visit'] as const;
export const clinicalProgramTypes = [
  'regular',
  'scoliosis',
  'hemiplegia',
  'quadriplegia',
] as const;

export const createClinicalSessionSchema = z.object({
  patientId: z.string().min(1, 'معرف المريض مطلوب'),
  doctorId: z.string().min(1, 'من فضلك اختر الطبيب المعالج أو القائم بالكشف'),
  date: z
    .string()
    .min(1, 'تاريخ الجلسة / الكشف مطلوب')
    .refine((val) => /^\d{4}-\d{2}-\d{2}$/.test(val), 'صيغة التاريخ غير صحيحة'),
  entryType: z.enum(clinicalEntryTypes),
  programType: z.enum(clinicalProgramTypes),
  bodyParts: z.array(z.string()),
  notes: z.string().max(2000, 'الملاحظات لا تتعدى 2000 حرف').optional(),
  visitType: z.enum(['clinic', 'home']),
  payType: z.enum(['cash', 'contract']).optional(),
  insuranceName: z.string().optional(),
  contractType: z.string().optional(),
  amountPaid: z.number().min(0).optional(),
  letterRef: z.string().optional(),
  batchId: z.string().optional(),
});

export type CreateClinicalSessionFormValues = z.infer<typeof createClinicalSessionSchema>;

export const updateClinicalSessionSchema = z.object({
  doctorId: z.string().min(1, 'الطبيب مطلوب').optional(),
  programType: z.enum(clinicalProgramTypes).optional(),
  bodyParts: z.array(z.string()).optional(),
  notes: z.string().max(2000, 'الملاحظات لا تتعدى 2000 حرف').optional(),
  status: z.enum(['completed', 'cancelled']).optional(),
});

export type UpdateClinicalSessionFormValues = z.infer<typeof updateClinicalSessionSchema>;

/**
 * Normalizes Firestore timestamps or date objects into an ISO string
 */
function normalizeDateValue(val: unknown, fallback: string): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number') {
    try {
      return new Date(val).toISOString();
    } catch {
      return fallback;
    }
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
 * Normalizes raw Firestore session document into canonical domain ClinicalSession model.
 * Historical records missing mandatory relationships throw controlled validation AppError.
 */
export function normalizeClinicalSessionDocument(
  idOrRaw: string | Record<string, unknown>,
  maybeRaw?: Record<string, unknown>
): ClinicalSession {
  const raw: Record<string, unknown> =
    typeof idOrRaw === 'string'
      ? { ...maybeRaw, id: idOrRaw }
      : (idOrRaw || {});
  const now = new Date().toISOString();
  const id = String(raw.id || raw._id || '').trim();

  if (!id) {
    throw new AppError({
      category: 'validation',
      message: 'مستند الجلسة غير صالح: معرف المستند مفقود',
    });
  }

  // Canonical Relational Identifiers
  const patientId = String(raw.patientId || '').trim();
  if (!patientId) {
    throw new AppError({
      category: 'validation',
      message: `مستند الجلسة برقم ${id} غير صالح: معرف المريض (patientId) مفقود`,
    });
  }

  const rawDoctorId = raw.doctorId || raw.doctorUid || '';
  const doctorId = String(rawDoctorId).trim();
  if (!doctorId) {
    throw new AppError({
      category: 'validation',
      message: `مستند الجلسة برقم ${id} غير صالح: معرف الطبيب (doctorId / doctorUid) مفقود`,
    });
  }

  const rawDateStr = normalizeDateValue(raw.date, '');
  const date = normalizeIsoDate(rawDateStr);
  if (!date) {
    throw new AppError({
      category: 'validation',
      message: `مستند الجلسة برقم ${id} غير صالح: تاريخ الجلسة مفقود أو بتنسيق خاطئ`,
    });
  }

  // Display Snapshots
  const patientName = String(raw.patientName || raw.patient || 'مريض غير محدد');
  const patientPhone = raw.patientPhone || raw.phone ? String(raw.patientPhone || raw.phone) : undefined;
  const rawDoctorName = String(raw.doctorName || raw.doctor || 'طبيب المركز');
  const doctorName = formatDoctorHonorific(rawDoctorName);

  // Entry Type & Status
  let entryType: ClinicalEntryType = 'session';
  const rawType = String(raw.entryType || '').toLowerCase();
  if (rawType === 'examination') {
    entryType = 'examination';
  } else if (rawType === 'home_visit' || raw.isHomeVisit || raw.visitType === 'home') {
    entryType = 'home_visit';
  }

  let status: ClinicalSessionStatus = 'completed';
  const rawStatus = String(raw.status || '').toLowerCase();
  if (rawStatus === 'cancelled') {
    status = 'cancelled';
  }

  // Program Type
  let programType: ClinicalProgramType = 'regular';
  const rawProg = String(raw.programType || raw.clinicalProgram || raw.sessionPricingType || '').toLowerCase();
  if (clinicalProgramTypes.includes(rawProg as ClinicalProgramType)) {
    programType = rawProg as ClinicalProgramType;
  }

  // Body Parts
  let bodyParts: string[] = [];
  if (Array.isArray(raw.bodyParts)) {
    bodyParts = raw.bodyParts.map((p) => String(p).trim()).filter(Boolean);
  } else if (raw.affectedArea && typeof raw.affectedArea === 'string') {
    bodyParts = raw.affectedArea.split('،').map((p) => p.trim()).filter(Boolean);
  }

  // Session & Cycle Numbers (examinations receive undefined)
  const rawSessionNum = raw.sessionNumber !== undefined ? raw.sessionNumber : raw.sessionNum;
  const sessionNumber =
    entryType === 'examination' || rawSessionNum === undefined || rawSessionNum === null
      ? undefined
      : Number(rawSessionNum);

  const rawCycleNum = raw.cycleNumber !== undefined ? raw.cycleNumber : raw.cycleNum;
  const cycleNumber =
    entryType === 'examination' || rawCycleNum === undefined || rawCycleNum === null
      ? undefined
      : Number(rawCycleNum);

  const approvedSessionsTotal =
    raw.approvedSessionsTotal !== undefined && raw.approvedSessionsTotal !== null
      ? Number(raw.approvedSessionsTotal)
      : undefined;

  // Visit Type
  const isHomeVisit = Boolean(raw.isHomeVisit || raw.visitType === 'home' || entryType === 'home_visit');
  const visitType: 'clinic' | 'home' = isHomeVisit ? 'home' : 'clinic';

  // Audit
  const createdAt = normalizeDateValue(raw.createdAt || raw.recordedAt, now);
  const updatedAt = normalizeDateValue(raw.updatedAt || raw.lastEditedAt, createdAt);

  return {
    id,
    patientId,
    doctorId,
    doctorUid: doctorId,
    patientName,
    patientPhone,
    doctorName,
    date,
    entryType,
    status,
    programType,
    bodyParts,
    bodyPartsCount: bodyParts.length,
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
    sessionNumber,
    cycleNumber,
    approvedSessionsTotal,
    visitType,
    isHomeVisit,
    batchId: typeof raw.batchId === 'string' ? raw.batchId : undefined,
    letterRef: typeof raw.letterRef === 'string' ? raw.letterRef : undefined,
    payType: raw.payType === 'cash' || raw.payType === 'contract' ? raw.payType : undefined,
    insuranceName: typeof raw.insuranceName === 'string' ? raw.insuranceName : undefined,
    contractType: typeof raw.contractType === 'string' ? raw.contractType : undefined,
    amountPaid: typeof raw.amountPaid === 'number' ? raw.amountPaid : undefined,
    isPreSettled: Boolean(raw.isPreSettled),
    createdAt,
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : (typeof raw.recordedBy === 'string' ? raw.recordedBy : undefined),
    updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : (typeof raw.lastEditedBy === 'string' ? raw.lastEditedBy : undefined),
    recordedAt: typeof raw.recordedAt === 'string' ? raw.recordedAt : undefined,
    lastEditedAt: typeof raw.lastEditedAt === 'string' ? raw.lastEditedAt : undefined,
  };
}
