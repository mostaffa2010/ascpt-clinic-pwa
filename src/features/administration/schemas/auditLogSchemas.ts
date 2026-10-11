import { z } from 'zod';

export const auditLogSchema = z.object({
  id: z.string().min(1),
  actionType: z.string().min(1),
  description: z.string(),
  userId: z.string().min(1),
  userName: z.string().default('مستخدم النظام'),
  userRole: z.string().default('admin'),
  targetUid: z.string().optional(),
  targetEmail: z.string().optional(),
  timestamp: z.string(),
  timestampRaw: z.number(),
  details: z.record(z.string(), z.unknown()).optional(),
});
