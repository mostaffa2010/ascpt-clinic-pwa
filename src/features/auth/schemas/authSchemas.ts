import { z } from 'zod';

export const loginCredentialsSchema = z.object({
  email: z
    .string()
    .min(1, 'البريد الإلكتروني مطلوب')
    .email('صيغة البريد الإلكتروني غير صالحة'),
  password: z
    .string()
    .min(1, 'كلمة المرور مطلوبة')
    .min(6, 'كلمة المرور يجب أن لا تقل عن 6 أحرف'),
});

export type LoginCredentials = z.infer<typeof loginCredentialsSchema>;
