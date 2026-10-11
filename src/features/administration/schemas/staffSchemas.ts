import { z } from 'zod';
import { userRoleSchema, permissionSchema } from '@/features/auth/types/permissions';
import { doctorScheduleConfigSchema, doctorRateConfigSchema, doctorSenioritySchema } from './doctorSchemas';

export const staffProfileSchema = z.object({
  uid: z.string().min(1),
  name: z.string().min(1, 'اسم الموظف مطلوب'),
  email: z.string().email('صيغة البريد الإلكتروني غير صحيحة'),
  role: userRoleSchema,
  active: z.boolean().default(true),
  clinicId: z.string().optional(),
  customPermissions: z.array(permissionSchema).default([]),
  createdAt: z.unknown().optional(),
  createdBy: z.string().optional(),
  createdByName: z.string().optional(),
  doctorSchedule: doctorScheduleConfigSchema.optional(),
  doctorRateConfig: doctorRateConfigSchema.optional(),
});

export const createStaffInputSchema = z.object({
  name: z.string().min(2, 'الاسم يجب ألا يقل عن حرفين').max(100, 'الاسم طويل جداً'),
  email: z.string().email('صيغة البريد الإلكتروني غير صحيحة'),
  password: z.string().min(6, 'كلمة المرور يجب ألا تقل عن 6 أحرف').max(128),
  role: z.enum(['doctor', 'receptionist']),
  shift: z.enum(['sat_mon_wed', 'sun_tue_thu', 'all']).optional(),
  seniorityLevel: doctorSenioritySchema.optional(),
  canExamine: z.boolean().optional(),
  examinationRate: z.number().min(0).optional(),
  regularSessionRate: z.number().min(0).optional(),
  scoliosisRate: z.number().min(0).optional(),
  hemiplegiaRate: z.number().min(0).optional(),
  quadriplegiaRate: z.number().min(0).optional(),
});

export const updateStaffStatusInputSchema = z.object({
  targetUid: z.string().min(1, 'معرف الموظف مطلوب'),
  active: z.boolean(),
});
