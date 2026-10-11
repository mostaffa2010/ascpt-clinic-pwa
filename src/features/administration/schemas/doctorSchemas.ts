import { z } from 'zod';

export const doctorSenioritySchema = z.enum(['junior', 'senior']);

export const doctorScheduleConfigSchema = z.object({
  shiftLegacy: z.enum(['sat_mon_wed', 'sun_tue_thu', 'all']).optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 6]),
  shiftStart: z.string().regex(/^\d{2}:\d{2}$/, 'صيغة الوقت يجب أن تكون HH:mm').default('14:00'),
  shiftEnd: z.string().regex(/^\d{2}:\d{2}$/, 'صيغة الوقت يجب أن تكون HH:mm').default('21:00'),
  maxPatientsPerShift: z.number().int().positive().optional(),
});

export const legacyDoctorRatesSchema = z.object({
  regularSessionRate: z.number().min(0).default(0),
  scoliosisRate: z.number().min(0).default(0),
  hemiplegiaRate: z.number().min(0).default(0),
  quadriplegiaRate: z.number().min(0).default(0),
  pediatricRate: z.number().min(0).default(0),
  specialSessionRate: z.number().min(0).default(0),
});

export const doctorRateConfigSchema = z.object({
  seniorityLevel: doctorSenioritySchema.default('junior'),
  canExamine: z.boolean().default(false),
  examinationRate: z.number().min(0).default(0),
  customProgramRates: z.record(z.string(), z.number().min(0)).default({}),
  legacyRates: legacyDoctorRatesSchema.default({
    regularSessionRate: 0,
    scoliosisRate: 0,
    hemiplegiaRate: 0,
    quadriplegiaRate: 0,
    pediatricRate: 0,
    specialSessionRate: 0,
  }),
});

export const updateDoctorConfigInputSchema = z.object({
  targetUid: z.string().min(1, 'معرف الطبيب مطلوب'),
  name: z.string().min(2, 'اسم الطبيب يجب ألا يقل عن حرفين').optional(),
  schedule: doctorScheduleConfigSchema.partial().optional(),
  rateConfig: z.object({
    seniorityLevel: doctorSenioritySchema.optional(),
    canExamine: z.boolean().optional(),
    examinationRate: z.number().min(0).optional(),
    customProgramRates: z.record(z.string(), z.number().min(0)).optional(),
    legacyRates: legacyDoctorRatesSchema.partial().optional(),
  }).optional(),
});
