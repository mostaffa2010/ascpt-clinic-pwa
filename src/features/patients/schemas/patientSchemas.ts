import { z } from 'zod';

export const patientBillingSchema = z.enum(['cash', 'insurance']);
export type PatientBilling = z.infer<typeof patientBillingSchema>;

export const patientGenderSchema = z.enum(['male', 'female']);
export type PatientGender = z.infer<typeof patientGenderSchema>;

export const contractTypeSchema = z.enum(['direct', 'indirect']);
export type ContractType = z.infer<typeof contractTypeSchema>;

export const EGYPTIAN_MOBILE_REGEX = /^01[0125][0-9]{8}$/;

/**
 * Strict Persistence Schema for Firestore `/patients/{id}` documents.
 * All external data entering the application boundary is parsed and validated here.
 */
export const patientDtoSchema = z.object({
  id: z.string().min(1, 'معرف المريض مطلوب'),
  clinicId: z.string().min(1, 'معرف العيادة مطلوب لعزل المستأجر'),
  name: z.string().min(2, 'اسم المريض يجب أن يتكون من حرفين على الأقل'),
  phone: z.string().regex(EGYPTIAN_MOBILE_REGEX, 'رقم الموبايل يجب أن يتكون من 11 رقماً ويبدأ بـ 01'),
  age: z.number().int().min(1).max(120).nullable().optional(),
  gender: patientGenderSchema.nullable().optional(),
  address: z.string().optional().default(''),
  billing: patientBillingSchema.default('cash'),
  insuranceCompany: z.string().optional().default(''),
  contractType: contractTypeSchema.nullable().optional(),
  approvedSessions: z.number().int().positive().nullable().optional(),
  approvedBodyParts: z.number().int().positive().nullable().optional(),
  diagnosis: z.string().optional().default(''),
  affectedArea: z.string().optional().default(''),
  doctor: z.string().optional().default(''),
  programType: z.string().optional().default('regular'),
  notes: z.string().optional().default(''),
  createdAt: z.string().optional(),
  createdBy: z.string().optional(),
  lastUpdatedAt: z.string().optional(),
  lastUpdatedBy: z.string().optional(),
});

export type PatientDto = z.infer<typeof patientDtoSchema>;

/**
 * Form Schema for Patient Registration & Profile Editing
 */
export const patientFormSchema = z
  .object({
    name: z.string().min(2, 'يرجى إدخال اسم المريض ثلاثياً على الأقل'),
    phone: z
      .string()
      .min(1, 'رقم الموبايل مطلوب')
      .regex(
        EGYPTIAN_MOBILE_REGEX,
        'رقم الموبايل غير صحيح. يجب أن يتكون من 11 رقماً ويبدأ بأحد شبكات مصر (010, 011, 012, 015)'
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
