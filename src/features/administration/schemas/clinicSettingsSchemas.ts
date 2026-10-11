import { z } from 'zod';

export const clinicDirectorSchema = z.object({
  name: z.string().default(''),
  title: z.string().default(''),
});

export const clinicContactSchema = z.object({
  address: z.string().default(''),
  city: z.string().default(''),
  phone: z.string().default(''),
  email: z.string().default(''),
});

export const clinicOperationalSettingsSchema = z.object({
  defaultCurrency: z.string().default('ج.م'),
  allowDoctorDeletePatient: z.boolean().default(false),
  enableInsuranceClaims: z.boolean().default(true),
  enableAttendanceCards: z.boolean().default(true),
});

export const clinicSettingsSchema = z.object({
  brandName: z.string().min(2, 'اسم المركز مطلوب'),
  shortName: z.string().min(2, 'الاسم المختصر مطلوب'),
  englishName: z.string().optional(),
  abbreviation: z.string().optional(),
  tagline: z.string().optional(),
  director: clinicDirectorSchema.default({ name: '', title: '' }),
  contact: clinicContactSchema.default({ address: '', city: '', phone: '', email: '' }),
  settings: clinicOperationalSettingsSchema.default({
    defaultCurrency: 'ج.م',
    allowDoctorDeletePatient: false,
    enableInsuranceClaims: true,
    enableAttendanceCards: true,
  }),
  taxNumber: z.string().optional(),
  commercialReg: z.string().optional(),
  receiptHeader: z.string().optional(),
  receiptFooter: z.string().optional(),
  logoUrl: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});
