import { z } from 'zod';

export const settlementPaymentMethodSchema = z.enum(['cash', 'bank', 'other']);

export const insuranceSettlementSchema = z.object({
  id: z.string().min(1, 'معرف التحصيل مطلوب'),
  claimId: z.string().optional(),
  claimCode: z.string().optional(),
  companyName: z.string().min(1, 'اسم شركة التأمين مطلوب'),
  claimPeriod: z.string().min(1, 'فترة أو شهر المطالبة مطلوب'),
  settlementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ التحصيل يجب أن تكون YYYY-MM-DD'),
  paymentMethod: settlementPaymentMethodSchema,

  grossAmount: z.number().gt(0, 'مبلغ المطالبة الأصلي يجب أن يكون أكبر من صفر').finite(),
  deductions: z.number().min(0, 'الخصومات لا يمكن أن تكون سالبة').finite(),
  deductionReason: z.string().optional(),
  netAmount: z.number().min(0, 'صافي التحصيل لا يمكن أن يكون سالباً').finite(),

  referenceNumber: z.string().optional(),
  notes: z.string().optional(),

  status: z.enum(['posted', 'voided']),
  financialTransactionId: z.string().optional(),

  createdAt: z.string().min(1),
  createdBy: z.string().min(1, 'معرف المستخدم المسجل مطلوب'),
  createdByName: z.string().optional(),
  voidedAt: z.string().optional(),
  voidedBy: z.string().optional(),
  voidReason: z.string().optional(),
});

export const recordInsuranceSettlementInputSchema = z
  .object({
    claimId: z.string().optional(),
    companyName: z.string().min(1, 'اسم شركة التأمين مطلوب'),
    claimPeriod: z.string().min(1, 'فترة أو شهر المطالبة مطلوب'),
    settlementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة تاريخ التحصيل يجب أن تكون YYYY-MM-DD'),
    paymentMethod: settlementPaymentMethodSchema.default('bank'),
    grossAmount: z.number({ invalid_type_error: 'مبلغ المطالبة مطلوب' }).gt(0, 'مبلغ المطالبة الأصلي يجب أن يكون أكبر من صفر').finite(),
    deductions: z.number().min(0, 'الخصومات لا يمكن أن تكون سالبة').finite().default(0),
    deductionReason: z.string().optional(),
    referenceNumber: z.string().optional(),
    notes: z.string().optional(),
    idempotencyKey: z.string().optional(),
  })
  .refine((data) => data.deductions <= data.grossAmount, {
    message: 'قيمة الخصومات لا يمكن أن تتجاوز إجمالي مبلغ المطالبة',
    path: ['deductions'],
  })
  .refine(
    (data) => {
      if (data.deductions > 0) {
        return Boolean(data.deductionReason && data.deductionReason.trim().length >= 3);
      }
      return true;
    },
    {
      message: 'يرجى كتابة سبب الخصم (3 أحرف على الأقل)',
      path: ['deductionReason'],
    }
  );

export const voidInsuranceSettlementInputSchema = z.object({
  settlementId: z.string().min(1, 'معرف التحصيل مطلوب'),
  reason: z.string().min(3, 'سبب الإلغاء مطلوب (3 أحرف على الأقل)'),
});
