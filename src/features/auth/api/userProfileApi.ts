import { getDocument, queryDocuments, where } from '@/shared/lib/firebase/firestoreAdapter';
import { userProfileSchema } from '../schemas/userProfileSchemas';
import type { UserProfile } from '../types/userProfileTypes';
import { ROLE_PERMISSIONS, type Permission } from '../types/permissions';
import { formatDoctorHonorific } from '@/features/patients/utils/patientUtils';
import { AppError, normalizeError } from '@/shared/lib/errors';

/**
 * Resolves application user profile from Firestore /users/{uid}
 *
 * All raw Firestore data is validated through Zod.
 * Never uses unchecked type assertions.
 */
export async function fetchUserProfile(uid: string): Promise<UserProfile> {
  try {
    const rawData = await getDocument<Record<string, unknown>>('users', uid);

    if (!rawData) {
      throw new AppError({
        category: 'not-found',
        code: 'user-profile-not-found',
        message: 'الملف التعريفي للمستخدم غير موجود بالنظام.',
      });
    }

    const parseResult = userProfileSchema.safeParse(rawData);

    if (!parseResult.success) {
      const issueDetails = parseResult.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join(', ');

      throw new AppError({
        category: 'validation',
        code: 'invalid-user-profile-schema',
        message: `بيانات الملف التعريفي غير مطابقة للمواصفات (${issueDetails})`,
      });
    }

    const dto = parseResult.data;
    const basePermissions = ROLE_PERMISSIONS[dto.role] ?? [];

    // Merge validated custom permissions with role defaults (Zod has already validated Permission[])
    const customPerms = dto.customPermissions;
    const mergedPermissions: Permission[] = Array.from(new Set([...basePermissions, ...customPerms]));

    return {
      ...dto,
      permissions: mergedPermissions,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

export interface DoctorSummary {
  id: string; // Doctor UID
  name: string; // Canonical display name with "د." prefix
  role: string;
  shift?: string; // 'sat_mon_wed' | 'sun_tue_thu' | 'daily'
}

/**
 * Fetches real active doctors and clinical staff from Firestore /users
 * Eliminates hardcoded doctor catalogs.
 */
export async function fetchDoctors(): Promise<DoctorSummary[]> {
  try {
    const rawUsers = await queryDocuments<Record<string, unknown>>('users', [
      where('role', 'in', ['doctor', 'admin']),
      where('active', '==', true),
    ]);

    return rawUsers.map((u) => {
      const uid = String(u.uid || u.id || '');
      const rawName = String(u.name || 'طبيب المركز');
      const formattedName = formatDoctorHonorific(rawName);

      return {
        id: uid,
        name: formattedName,
        role: String(u.role || 'doctor'),
        shift: u.shift ? String(u.shift) : undefined,
      };
    });
  } catch (error) {
    throw normalizeError(error);
  }
}
