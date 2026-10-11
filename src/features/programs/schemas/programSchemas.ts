import { z } from 'zod';

export const therapeuticProgramSchema = z.object({
  id: z
    .string()
    .min(1, 'معرف البرنامج مطلوب')
    .regex(/^[a-z0-9_-]+$/i, 'المعرف يجب أن يتكون من أحرف إنجليزية وأرقام وشرطات فقط'),
  name: z.string().min(2, 'اسم البرنامج مطلوب'),
  shortName: z.string().optional(),
  defaultPatientPrice: z
    .number({ invalid_type_error: 'سعر المريض يجب أن يكون رقماً صالحاً' })
    .min(0, 'سعر المريض لا يمكن أن يكون سالباً')
    .finite('سعر المريض يجب أن يكون رقماً صالحاً'),
  juniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الممارس يجب أن تكون رقماً صالحاً' })
    .min(0, 'أتعاب الطبيب الممارس لا يمكن أن تكون سالبة')
    .finite('أتعاب الطبيب الممارس يجب أن تكون رقماً صالحاً'),
  seniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الأول يجب أن تكون رقماً صالحاً' })
    .min(0, 'أتعاب الطبيب الأول لا يمكن أن تكون سالبة')
    .finite('أتعاب الطبيب الأول يجب أن تكون رقماً صالحاً'),
  defaultDoctorRate: z
    .number()
    .min(0, 'أتعاب الطبيب الافتراضية لا يمكن أن تكون سالبة')
    .finite()
    .optional(),
  isActive: z.boolean().default(true),
  isBuiltIn: z.boolean().optional(),
  description: z.string().optional(),
  order: z.number().optional(),
});

/**
 * Preprocesses raw legacy Firestore items where fields like `active` or `code` were used.
 */
export const rawProgramItemSchema = z.preprocess((val) => {
  if (val && typeof val === 'object') {
    const obj = { ...(val as Record<string, unknown>) };
    if (obj.isActive === undefined && typeof obj.active === 'boolean') {
      obj.isActive = obj.active;
    }
    if (!obj.id && typeof obj.code === 'string') {
      obj.id = obj.code;
    }
    return obj;
  }
  return val;
}, therapeuticProgramSchema);

export const createProgramInputSchema = z.object({
  id: z
    .string()
    .min(2, 'معرف البرنامج يجب أن يتكون من حرفين على الأقل')
    .regex(/^[a-z0-9_-]+$/i, 'المعرف يجب أن يتكون من أحرف إنجليزية وأرقام وشرطات فقط'),
  name: z.string().min(2, 'اسم البرنامج مطلوب'),
  shortName: z.string().optional(),
  defaultPatientPrice: z
    .number({ invalid_type_error: 'سعر الجلسة للمريض يجب أن يكون رقماً' })
    .min(0, 'سعر الجلسة للمريض يجب أن يكون صفراً أو أكثر')
    .finite('سعر الجلسة للمريض يجب أن يكون رقماً صالحاً'),
  juniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الممارس يجب أن تكون رقماً' })
    .min(0, 'أتعاب الطبيب الممارس يجب أن تكون صفراً أو أكثر')
    .finite('أتعاب الطبيب الممارس يجب أن تكون رقماً صالحاً'),
  seniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الأول يجب أن تكون رقماً' })
    .min(0, 'أتعاب الطبيب الأول يجب أن تكون صفراً أو أكثر')
    .finite('أتعاب الطبيب الأول يجب أن تكون رقماً صالحاً'),
  defaultDoctorRate: z.number().min(0).finite().optional(),
  isActive: z.boolean().default(true),
  description: z.string().optional(),
  order: z.number().optional(),
});

export const updateProgramInputSchema = z.object({
  name: z.string().min(2, 'اسم البرنامج مطلوب').optional(),
  shortName: z.string().optional(),
  defaultPatientPrice: z
    .number({ invalid_type_error: 'سعر الجلسة للمريض يجب أن يكون رقماً' })
    .min(0, 'سعر المريض لا يمكن أن يكون سالباً')
    .finite('سعر المريض يجب أن يكون رقماً صالحاً')
    .optional(),
  juniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الممارس يجب أن تكون رقماً' })
    .min(0, 'أتعاب الطبيب الممارس لا يمكن أن تكون سالبة')
    .finite('أتعاب الطبيب الممارس يجب أن تكون رقماً صالحاً')
    .optional(),
  seniorDoctorRate: z
    .number({ invalid_type_error: 'أتعاب الطبيب الأول يجب أن تكون رقماً' })
    .min(0, 'أتعاب الطبيب الأول لا يمكن أن تكون سالبة')
    .finite('أتعاب الطبيب الأول يجب أن تكون رقماً صالحاً')
    .optional(),
  defaultDoctorRate: z.number().min(0).finite().optional(),
  isActive: z.boolean().optional(),
  description: z.string().optional(),
  order: z.number().optional(),
});

export const programCatalogDocSchema = z.object({
  items: z.array(rawProgramItemSchema).default([]),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});
