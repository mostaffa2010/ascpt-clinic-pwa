import { z } from 'zod';

export const claimStatusSchema = z.enum([
  'draft',
  'submitted',
  'approved',
  'partially_settled',
  'settled',
  'rejected',
  'voided',
]);

/**
 * Normalizes legacy Firestore claim status strings to canonical ASCPT 2.0 statuses
 */
export function normalizeClaimStatus(rawStatus: unknown): z.infer<typeof claimStatusSchema> {
  if (typeof rawStatus !== 'string') return 'submitted';
  const clean = rawStatus.trim().toLowerCase();
  switch (clean) {
    case 'pending':
    case 'submitted':
      return 'submitted';
    case 'partial':
    case 'partially_settled':
      return 'partially_settled';
    case 'settled':
      return 'settled';
    case 'approved':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'voided':
      return 'voided';
    case 'draft':
      return 'draft';
    default:
      return 'submitted';
  }
}

export const claimSessionItemSchema = z.object({
  id: z.string().min(1, 'معرف الجلسة مطلوب'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ الجلسة يجب أن تكون YYYY-MM-DD'),
  doctorName: z.string().optional(),
  recordedAt: z.string().optional(),
  isHomeVisit: z.boolean().optional(),
  sessionNumber: z.number().nullable().optional(),
  cycleNumber: z.number().nullable().optional(),
});

export const claimPatientItemSchema = z.object({
  claimItemId: z.string().min(1),
  patientId: z.string().min(1, 'معرف المريض مطلوب'),
  patientName: z.string().min(1, 'اسم المريض مطلوب'),
  patientPhone: z.string().optional(),
  insuranceMembershipNo: z.string().optional(),
  insuranceApprovalNo: z.string().optional(),
  attendedSessions: z.array(claimSessionItemSchema).default([]),
  sessionCount: z.number().int().min(0),
  sessionRate: z.number().min(0).finite('سعر الجلسة يجب أن يكون رقماً صالحاً'),
  evalFee: z.number().min(0).finite().optional().default(0),
  sessionsCost: z.number().min(0).finite(),
  total: z.number().min(0).finite('إجمالي المريض يجب أن يكون رقماً صالحاً'),
  notes: z.string().optional(),
});

export const insuranceClaimSchema = z.object({
  id: z.string().min(1, 'معرف المطالبة مطلوب'),
  claimCode: z.string().min(1, 'كود المطالبة مطلوب'),
  companyName: z.string().min(1, 'اسم شركة التأمين مطلوب'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ البداية يجب أن تكون YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ النهاية يجب أن تكون YYYY-MM-DD'),
  claimDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ المطالبة يجب أن تكون YYYY-MM-DD'),
  taxNumber: z.string().optional(),
  defaultSessionRate: z.number().min(0).finite().optional(),
  defaultEvalFee: z.number().min(0).finite().optional(),

  totalPatients: z.number().int().min(0),
  totalSessions: z.number().int().min(0),
  totalAmount: z.number().min(0, 'إجمالي المطالبة لا يمكن أن يكون سالباً').finite(),

  settledAmount: z.number().min(0, 'المبلغ المحصل لا يمكن أن يكون سالباً').finite(),
  deductions: z.number().min(0, 'الخصومات لا يمكن أن تكون سالبة').finite(),
  remainingAmount: z.number().min(0, 'المبلغ المتبقي لا يمكن أن يكون سالباً').finite(),
  deductionReason: z.string().optional(),
  settledDate: z.string().optional(),
  settlementIds: z.array(z.string()).optional().default([]),

  status: claimStatusSchema,
  patientsData: z.array(claimPatientItemSchema).default([]),

  createdAt: z.string().min(1),
  createdBy: z.string().min(1, 'معرف المستخدم المنشئ مطلوب'),
  createdByName: z.string().optional(),
  submittedAt: z.string().optional(),
  submittedBy: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
  voidedAt: z.string().optional(),
  voidedBy: z.string().optional(),
  voidReason: z.string().optional(),
  notes: z.string().optional(),
}).superRefine((data, ctx) => {
  const totalAccounted = Math.round((data.settledAmount + data.deductions) * 100) / 100;
  if (totalAccounted > data.totalAmount + 0.05) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'إجمالي المبالغ المحصلة والخصومات لا يمكن أن يتجاوز إجمالي المطالبة.',
      path: ['settledAmount'],
    });
  }
  const expectedRemaining = Math.max(0, Math.round((data.totalAmount - totalAccounted) * 100) / 100);
  if (Math.abs(data.remainingAmount - expectedRemaining) > 0.05) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'المبلغ المتبقي غير متطابق مع إجمالي المطالبة والمبالغ المحصلة والخصومات.',
      path: ['remainingAmount'],
    });
  }
});

export const createInsuranceClaimInputSchema = z.object({
  idempotencyKey: z.string().optional(),
  companyName: z.string().min(1, 'اسم شركة التأمين مطلوب'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ البداية يجب أن تكون YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ النهاية يجب أن تكون YYYY-MM-DD'),
  claimDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ المطالبة يجب أن تكون YYYY-MM-DD'),
  taxNumber: z.string().optional(),
  defaultSessionRate: z.number().min(0).finite().optional(),
  defaultEvalFee: z.number().min(0).finite().optional(),
  patientsData: z.array(claimPatientItemSchema).min(1, 'يجب تحديد مريض واحد على الأقل للمطالبة'),
  notes: z.string().optional(),
});

export const updateClaimStatusInputSchema = z.object({
  claimId: z.string().min(1, 'معرف المطالبة مطلوب'),
  status: claimStatusSchema,
  reason: z.string().optional(),
});

export const voidInsuranceClaimInputSchema = z.object({
  claimId: z.string().min(1, 'معرف المطالبة مطلوب'),
  reason: z.string().min(3, 'سبب الإلغاء مطلوب (3 أحرف على الأقل)'),
});
