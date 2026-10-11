import { z } from 'zod';
import { userRoleSchema, permissionSchema } from '../types/permissions';

export { userRoleSchema, permissionSchema };

/**
 * Strict Zod Schema for external Firestore /users/{uid} document data.
 * All external data MUST be validated against this schema before entering application state.
 */
export const userProfileSchema = z.object({
  uid: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  role: userRoleSchema,
  active: z.boolean().default(true),
  clinicId: z.string().min(1, 'clinicId is required for tenant isolation'),
  customPermissions: z.array(permissionSchema).default([]),
  shift: z.string().optional(),
  seniorityLevel: z.string().optional(),
  canExamine: z.boolean().optional(),
  createdAt: z.unknown().optional(),
  createdBy: z.string().optional(),
});

export type UserProfileDto = z.infer<typeof userProfileSchema>;
