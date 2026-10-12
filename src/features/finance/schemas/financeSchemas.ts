import { z } from 'zod';

export const pricingSnapshotSchema = z.object({
  programId: z.string().min(1, 'معرف البرنامج مطلوب'),
  programName: z.string().min(1, 'اسم البرنامج مطلوب'),
  patientPrice: z.number().min(0, 'سعر المريض لا يمكن أن يكون سالباً').finite(),
  pricingSource: z.enum(['program_catalog', 'legacy_compatibility', 'manual_override']),
  capturedAt: z.string().min(1, 'تاريخ التسجيل مطلوب'),
});

export const doctorDueSnapshotSchema = z.object({
  doctorId: z.string().min(1, 'معرف الطبيب مطلوب'),
  doctorName: z.string().min(1, 'اسم الطبيب مطلوب'),
  seniorityLevel: z.enum(['junior', 'senior']),
  rateSource: z.enum([
    'custom_program_rate',
    'legacy_flat_rate',
    'catalog_seniority_rate',
    'legacy_fallback',
  ]),
  programId: z.string().min(1, 'معرف البرنامج مطلوب'),
  programName: z.string().min(1, 'اسم البرنامج مطلوب'),
  baseRate: z.number().min(0, 'سعر الأتعاب الأساسي لا يمكن أن يكون سالباً').finite(),
  bodyPartsCount: z.number().int().min(1, 'عدد أجزاء الجسم يجب أن يكون 1 على الأقل'),
  calculatedDue: z.number().min(0, 'الأتعاب المحسوبة لا يمكن أن تكون سالبة').finite(),
  entryType: z.enum(['session', 'examination', 'home_visit']),
  examinationRate: z.number().min(0).finite().optional(),
  capturedAt: z.string().min(1, 'تاريخ التسجيل مطلوب'),
});

export const financialTransactionSchema = z.object({
  id: z.string().min(1, 'معرف الحركة المالية مطلوب'),
  type: z.enum(['patient_payment', 'expense', 'doctor_due', 'insurance_settlement']),
  patientId: z.string().optional(),
  patientName: z.string().optional(),
  sessionId: z.string().optional(),
  doctorId: z.string().optional(),
  doctorName: z.string().optional(),
  claimId: z.string().optional(),
  companyName: z.string().optional(),
  settlementId: z.string().optional(),
  referenceNumber: z.string().optional(),
  amount: z.number().min(0, 'المبلغ لا يمكن أن يكون سالباً').finite('المبلغ يجب أن يكون رقماً صالحاً'),
  paymentMethod: z.enum(['cash', 'contract', 'insurance', 'bank', 'other']),
  pricingSnapshot: pricingSnapshotSchema.optional(),
  doctorDueSnapshot: doctorDueSnapshotSchema.optional(),
  status: z.enum(['posted', 'voided']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  occurredAt: z.string().min(1),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1, 'معرف المستخدم المسجل مطلوب'),
  createdByName: z.string().optional(),
  voidedAt: z.string().optional(),
  voidedBy: z.string().optional(),
  voidReason: z.string().optional(),
  notes: z.string().optional(),
});

export const postPatientPaymentInputSchema = z.object({
  patientId: z.string().min(1, 'معرف المريض مطلوب'),
  patientName: z.string().min(1, 'اسم المريض مطلوب'),
  sessionId: z.string().min(1, 'معرف الجلسة مطلوب'),
  doctorId: z.string().min(1, 'معرف الطبيب مطلوب'),
  doctorName: z.string().min(1, 'اسم الطبيب مطلوب'),
  amount: z.number().min(0, 'المبلغ لا يمكن أن يكون سالباً').finite('المبلغ يجب أن يكون رقماً صالحاً'),
  paymentMethod: z.enum(['cash', 'contract', 'insurance']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  programId: z.string().optional(),
  bodyPartsCount: z.number().int().min(1).default(1),
  isSpecial: z.boolean().optional(),
  entryType: z.enum(['session', 'examination', 'home_visit']).default('session'),
  notes: z.string().optional(),
});

export const voidTransactionInputSchema = z.object({
  transactionId: z.string().min(1, 'معرف الحركة مطلوب'),
  reason: z.string().min(3, 'سبب الإلغاء مطلوب (3 أحرف على الأقل)'),
});

export const recoverOrphanedPaymentInputSchema = z.object({
  transactionId: z.string().min(1, 'معرف الحركة المالية مطلوب'),
});

export const clinicExpenseSchema = z.object({
  id: z.string().min(1, 'معرف المصروف مطلوب'),
  amount: z.number().gt(0, 'قيمة المصروف يجب أن تكون أكبر من صفر').finite('المبلغ يجب أن يكون رقماً صالحاً'),
  category: z.string().min(1, 'بند المصروف مطلوب'),
  description: z.string().min(2, 'بيان وتفاصيل المصروف مطلوبة'),
  paymentMethod: z.enum(['cash', 'bank', 'other']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  status: z.enum(['posted', 'voided']).default('posted'),
  occurredAt: z.string().min(1),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1, 'معرف المسجل مطلوب'),
  createdByName: z.string().optional(),
  voidedAt: z.string().optional(),
  voidedBy: z.string().optional(),
  voidReason: z.string().optional(),
  notes: z.string().optional(),
});

export const createExpenseInputSchema = z.object({
  amount: z.number({ invalid_type_error: 'قيمة المصروف مطلوبة' }).gt(0, 'قيمة المصروف يجب أن تكون أكبر من صفر').finite(),
  category: z.string().min(1, 'بند المصروف مطلوب'),
  description: z.string().min(2, 'بيان المصروف مطلوب'),
  paymentMethod: z.enum(['cash', 'bank', 'other']).default('cash'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  notes: z.string().optional(),
});

export const voidExpenseInputSchema = z.object({
  expenseId: z.string().min(1, 'معرف المصروف مطلوب'),
  reason: z.string().min(3, 'سبب الإلغاء مطلوب'),
});

export const cashHandoffSchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  expectedCash: z.number().finite(),
  actualCash: z.number().min(0, 'المبلغ الفعلي لا يمكن أن يكون سالباً').finite(),
  difference: z.number().finite(),
  handedBy: z.string().min(1, 'اسم المستلم/المسلم مطلوب'),
  handedByUid: z.string().min(1, 'معرف المستخدم مطلوب'),
  time: z.string().min(1, 'وقت التسليم مطلوب'),
  handedAt: z.string().min(1),
  notes: z.string().optional(),
  status: z.enum(['confirmed', 'pending']).default('confirmed'),
});

export const recordCashHandoffInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  actualCash: z.number({ invalid_type_error: 'المبلغ الفعلي مطلوب' }).min(0, 'المبلغ الفعلي لا يمكن أن يكون سالباً').finite(),
  notes: z.string().optional(),
});
