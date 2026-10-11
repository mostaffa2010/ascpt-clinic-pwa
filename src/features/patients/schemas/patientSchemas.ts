import { z } from 'zod';
import { normalizeFirestoreDate } from '@/shared/lib/firebase/firestoreNormalizer';
import {
  formatDisplayPhone,
  formatDoctorHonorific,
  normalizePhone,
} from '../utils/patientUtils';
import type { Patient } from '../types/patientTypes';

export const patientBillingSchema = z.enum(['cash', 'insurance']);
export type PatientBilling = z.infer<typeof patientBillingSchema>;

export const patientGenderSchema = z.enum(['male', 'female']);
export type PatientGender = z.infer<typeof patientGenderSchema>;

export const contractTypeSchema = z.enum(['direct', 'indirect']);
export type ContractType = z.infer<typeof contractTypeSchema>;

export const EGYPTIAN_MOBILE_REGEX = /^01[0125][0-9]{8}$/;

/**
 * Strict Domain Schema for Canonical Patient entities
 */
export const patientDomainSchema = z.object({
  id: z.string().min(1, 'معرف المريض مطلوب'),
  clinicId: z.string().min(1, 'معرف العيادة مطلوب لعزل المستأجر'),
  name: z.string().min(2, 'اسم المريض يجب أن يتكون من حرفين على الأقل'),
  phone: z.string().min(1, 'رقم الهاتف مطلوب'),
  displayPhone: z.string().default(''),
  age: z.number().int().min(1).max(120).nullable().optional(),
  gender: patientGenderSchema,
  address: z.string().optional().default(''),
  billing: patientBillingSchema.default('cash'),
  insuranceCompany: z.string().optional().default(''),
  contractType: contractTypeSchema.nullable().optional(),
  approvedSessions: z.number().int().positive().nullable().optional(),
  approvedBodyParts: z.number().int().positive().nullable().optional(),
  currentApprovalStartDate: z.string().optional(),
  approvalCycles: z.array(z.record(z.unknown())).optional(),
  lastRenewalDate: z.string().optional(),
  lastRenewedBy: z.string().optional(),
  insuranceApprovalNo: z.string().optional(),
  diagnosis: z.string().optional().default(''),
  affectedArea: z.string().optional().default(''),
  bodyParts: z.array(z.string()).optional().default([]),
  doctor: z.string().optional().default(''),
  doctorUid: z.string().optional(),
  examiningDoctor: z.string().optional(),
  examiningDoctorUid: z.string().optional(),
  lastTreatingDoctor: z.string().optional(),
  lastTreatingDoctorUid: z.string().optional(),
  programType: z.string().optional().default('regular'),
  notes: z.string().optional().default(''),
  clinicalSheet: z.record(z.unknown()).optional(),
  createdAt: z.string(),
  createdBy: z.string().optional(),
  updatedAt: z.string(),
  updatedBy: z.string().optional(),
  lastUpdatedAt: z.string().optional(),
  lastUpdatedBy: z.string().optional(),
});

/**
 * Normalizes raw/historical Firestore patient documents into canonical Patient domain models.
 *
 * Handles:
 * - Missing or legacy clinicId (injected from authenticated context)
 * - Firestore Timestamps, JavaScript Dates, epoch numbers, or ISO strings
 * - Legacy field aliases: lastUpdatedAt -> updatedAt, insuranceName -> insuranceCompany, payType -> billing
 * - Arabic gender representations: "ذكر" -> "male", "أنثى" -> "female"
 * - Egyptian phone normalization across Arabic-Indic and Persian digits
 * - Preservation of clinical sheets, approval cycles, and doctor UIDs
 */
export function normalizePatientDocument(
  raw: Record<string, unknown>,
  fallbackClinicId: string
): Patient {
  const id = String(raw.id || '').trim();
  if (!id) {
    throw new Error('وثيقة المريض لا تحتوي على معرف صالح (id).');
  }

  const rawClinicId = typeof raw.clinicId === 'string' && raw.clinicId.trim() !== ''
    ? raw.clinicId.trim()
    : fallbackClinicId;

  const rawName = String(raw.name || '').trim();
  const name = rawName.length >= 2 ? rawName : rawName || 'مريض';

  // Phone normalization
  const rawPhone = String(raw.phone || '');
  const cleanPhone = normalizePhone(rawPhone);
  const phone = cleanPhone.length > 0 ? cleanPhone : rawPhone.replace(/\s+/g, '');
  const displayPhone = formatDisplayPhone(phone);

  // Gender normalization
  const rawGender = String(raw.gender || '').trim().toLowerCase();
  let gender: PatientGender = 'male';
  if (rawGender === 'female' || rawGender === 'أنثى') {
    gender = 'female';
  } else if (rawGender === 'male' || rawGender === 'ذكر') {
    gender = 'male';
  }

  // Billing and Insurance normalization
  const rawBilling = String(raw.billing || raw.payType || '').trim().toLowerCase();
  const rawInsuranceComp = String(raw.insuranceCompany || raw.insuranceName || '').trim();
  let billing: PatientBilling = 'cash';
  if (rawBilling === 'insurance' || rawBilling === 'تأمين' || (!rawBilling && rawInsuranceComp.length > 0)) {
    billing = 'insurance';
  }

  // Contract type
  let contractType: ContractType | null = null;
  if (billing === 'insurance') {
    contractType = raw.contractType === 'indirect' ? 'indirect' : 'direct';
  }

  // Age normalization
  let age: number | null = null;
  if (raw.age !== null && raw.age !== undefined && raw.age !== '') {
    const parsedAge = Number(raw.age);
    if (!isNaN(parsedAge) && parsedAge >= 1 && parsedAge <= 120) {
      age = Math.floor(parsedAge);
    }
  }

  // Approved sessions and body parts
  let approvedSessions: number | null = null;
  if (raw.approvedSessions !== null && raw.approvedSessions !== undefined && raw.approvedSessions !== '') {
    const parsedSessions = Number(raw.approvedSessions);
    if (!isNaN(parsedSessions) && parsedSessions > 0) {
      approvedSessions = Math.floor(parsedSessions);
    }
  } else if (billing === 'insurance') {
    approvedSessions = 12;
  }

  let approvedBodyParts: number | null = null;
  if (raw.approvedBodyParts !== null && raw.approvedBodyParts !== undefined && raw.approvedBodyParts !== '') {
    const parsedParts = Number(raw.approvedBodyParts);
    if (!isNaN(parsedParts) && parsedParts > 0) {
      approvedBodyParts = Math.floor(parsedParts);
    }
  } else if (billing === 'insurance') {
    approvedBodyParts = 1;
  }

  // Doctor normalization
  const rawDoctor = typeof raw.doctor === 'string' ? raw.doctor.trim() : '';
  const doctor = formatDoctorHonorific(rawDoctor);

  // Dates and timestamps normalization
  const now = new Date().toISOString();
  const createdAt = normalizeFirestoreDate(raw.createdAt) ||
    normalizeFirestoreDate(raw.lastUpdatedAt) ||
    now;
  const updatedAt = normalizeFirestoreDate(raw.updatedAt) ||
    normalizeFirestoreDate(raw.lastUpdatedAt) ||
    createdAt;

  // Body parts normalization
  let bodyParts: string[] = [];
  if (Array.isArray(raw.bodyParts)) {
    bodyParts = raw.bodyParts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
  } else if (typeof raw.affectedArea === 'string' && raw.affectedArea.trim()) {
    bodyParts = raw.affectedArea.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
  }

  const candidate = {
    id,
    clinicId: rawClinicId,
    name,
    phone,
    displayPhone,
    age,
    gender,
    address: String(raw.address || '').trim(),
    billing,
    insuranceCompany: rawInsuranceComp,
    contractType,
    approvedSessions,
    approvedBodyParts,
    currentApprovalStartDate: typeof raw.currentApprovalStartDate === 'string' ? raw.currentApprovalStartDate : undefined,
    approvalCycles: Array.isArray(raw.approvalCycles) ? raw.approvalCycles as Array<Record<string, unknown>> : undefined,
    lastRenewalDate: typeof raw.lastRenewalDate === 'string' ? raw.lastRenewalDate : undefined,
    lastRenewedBy: typeof raw.lastRenewedBy === 'string' ? raw.lastRenewedBy : undefined,
    insuranceApprovalNo: typeof raw.insuranceApprovalNo === 'string' ? raw.insuranceApprovalNo : undefined,
    diagnosis: String(raw.diagnosis || '').trim(),
    affectedArea: String(raw.affectedArea || '').trim(),
    bodyParts,
    doctor,
    doctorUid: typeof raw.doctorUid === 'string' ? raw.doctorUid : undefined,
    examiningDoctor: typeof raw.examiningDoctor === 'string' ? formatDoctorHonorific(raw.examiningDoctor) : undefined,
    examiningDoctorUid: typeof raw.examiningDoctorUid === 'string' ? raw.examiningDoctorUid : undefined,
    lastTreatingDoctor: typeof raw.lastTreatingDoctor === 'string' ? formatDoctorHonorific(raw.lastTreatingDoctor) : undefined,
    lastTreatingDoctorUid: typeof raw.lastTreatingDoctorUid === 'string' ? raw.lastTreatingDoctorUid : undefined,
    programType: String(raw.programType || 'regular').trim(),
    notes: String(raw.notes || '').trim(),
    clinicalSheet: typeof raw.clinicalSheet === 'object' && raw.clinicalSheet !== null ? raw.clinicalSheet as Record<string, unknown> : undefined,
    createdAt,
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : undefined,
    updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : (typeof raw.lastUpdatedBy === 'string' ? raw.lastUpdatedBy : undefined),
    lastUpdatedAt: updatedAt,
    lastUpdatedBy: typeof raw.lastUpdatedBy === 'string' ? raw.lastUpdatedBy : (typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined),
  };

  return patientDomainSchema.parse(candidate);
}

/**
 * Boundary DTO Schema:
 * Uses normalizePatientDocument to validate any Firestore or memory representation.
 */
export const patientDtoSchema = z.custom<Patient>((data) => {
  if (!data || typeof data !== 'object') return false;
  try {
    const raw = data as unknown as Record<string, unknown>;
    const clinicId = typeof raw.clinicId === 'string' && raw.clinicId ? raw.clinicId : 'default-clinic';
    normalizePatientDocument(raw, clinicId);
    return true;
  } catch {
    return false;
  }
}).transform((data) => {
  const raw = data as unknown as Record<string, unknown>;
  const clinicId = typeof raw.clinicId === 'string' && raw.clinicId ? raw.clinicId : 'default-clinic';
  return normalizePatientDocument(raw, clinicId);
});

export type PatientDto = Patient;

/**
 * Form Schema for Patient Registration & Profile Editing
 */
export const patientFormSchema = z
  .object({
    name: z.string().min(2, 'يرجى إدخال اسم المريض ثلاثياً على الأقل'),
    phone: z
      .string()
      .min(1, 'رقم الموبايل مطلوب')
      .transform((val) => normalizePhone(val))
      .pipe(
        z
          .string()
          .regex(
            EGYPTIAN_MOBILE_REGEX,
            'رقم الموبايل غير صحيح. يجب أن يتكون من 11 رقماً ويبدأ بأحد شبكات مصر (010, 011, 012, 015)'
          )
      ),
    age: z.number().int().min(1, 'العمر يجب أن يكون سنة واحدة على الأقل').max(120, 'العمر غير صالح').optional(),
    gender: patientGenderSchema,
    address: z.string().optional(),
    billing: patientBillingSchema,
    insuranceCompany: z.string().optional(),
    contractType: contractTypeSchema.optional(),
    approvedSessions: z.number().int().positive().optional(),
    approvedBodyParts: z.number().int().positive().optional(),
    diagnosis: z.string().optional(),
    affectedArea: z.string().optional(),
    doctor: z.string().optional(),
    programType: z.string().optional(),
    notes: z.string().optional(),
  })
  .refine(
    (data) => {
      if (data.billing === 'insurance') {
        return Boolean(data.insuranceCompany && data.insuranceCompany.trim().length >= 2);
      }
      return true;
    },
    {
      message: 'يرجى كتابة اسم شركة التأمين أو جهة التعاقد',
      path: ['insuranceCompany'],
    }
  );

export type PatientFormValues = z.infer<typeof patientFormSchema>;
