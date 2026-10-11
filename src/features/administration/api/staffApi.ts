import {
  getDocument,
  queryDocuments,
  updateDocument,
  orderBy,
  startAfter,
  where,
  limit,
  type QueryConstraint,
} from '@/shared/lib/firebase/firestoreAdapter';
import type {
  StaffProfile,
  StaffFilter,
  StaffPage,
  StaffPageOptions,
  CreateStaffInput,
  UpdateStaffStatusInput,
} from '../types/staffTypes';
import type { DoctorProfile, UpdateDoctorConfigInput } from '../types/doctorTypes';
import {
  extractDoctorRateConfig,
  extractDoctorScheduleConfig,
  buildDoctorFirestoreUpdates,
} from '../services/rateCompatibility';
import { recordAuditLog } from './auditLogApi';
import { AppError, normalizeError } from '@/shared/lib/errors';
import { ALL_ROLES, ALL_PERMISSIONS, type UserRole, type Permission } from '@/features/auth/types/permissions';
import { getCurrentUserToken } from '@/shared/lib/firebase/authAdapter';

export const DEFAULT_STAFF_PAGE_SIZE = 15;

/**
 * Normalizes raw Firestore user document into strongly typed StaffProfile.
 * Strictly avoids any 'any' type assertions.
 */
function mapRawUserToStaffProfile(u: Record<string, unknown>): StaffProfile | null {
  const uid = String(u.uid || u.id || '');
  if (!uid) return null;

  const rawRole = String(u.role || 'receptionist');
  const role: UserRole = (ALL_ROLES as readonly string[]).includes(rawRole)
    ? (rawRole as UserRole)
    : 'receptionist';

  const active = u.active !== false;

  let doctorSchedule = undefined;
  let doctorRateConfig = undefined;

  if (role === 'doctor') {
    doctorSchedule = extractDoctorScheduleConfig(u);
    doctorRateConfig = extractDoctorRateConfig(u);
  }

  const customPermissions: Permission[] = Array.isArray(u.customPermissions)
    ? u.customPermissions.filter((p): p is Permission =>
        typeof p === 'string' && (ALL_PERMISSIONS as readonly string[]).includes(p)
      )
    : [];

  return {
    uid,
    name: String(u.name || 'موظف'),
    email: String(u.email || ''),
    role,
    active,
    clinicId: typeof u.clinicId === 'string' ? u.clinicId : undefined,
    customPermissions,
    createdAt: u.createdAt,
    createdBy: typeof u.createdBy === 'string' ? u.createdBy : undefined,
    createdByName: typeof u.createdByName === 'string' ? u.createdByName : undefined,
    doctorSchedule,
    doctorRateConfig,
  };
}

/**
 * Bounded list fetch for bounded directories (e.g. active doctors, select options).
 */
export async function fetchStaffList(filter?: StaffFilter): Promise<StaffProfile[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (filter?.role && filter.role !== 'all') {
      constraints.push(where('role', '==', filter.role));
    }
    if (filter?.activeOnly) {
      constraints.push(where('active', '==', true));
    }
    constraints.push(limit(100));

    const rawUsers = await queryDocuments<Record<string, unknown>>('users', constraints);

    const staffList: StaffProfile[] = [];
    for (const u of rawUsers) {
      const profile = mapRawUserToStaffProfile(u);
      if (profile) {
        staffList.push(profile);
      }
    }

    // In-memory filter for search if specified
    if (filter?.search) {
      const q = filter.search.toLowerCase().trim();
      return staffList.filter((staff) => {
        const matchesName = staff.name.toLowerCase().includes(q);
        const matchesEmail = staff.email.toLowerCase().includes(q);
        return matchesName || matchesEmail;
      });
    }

    return staffList;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Bounded cursor-based pagination for staff administration directory.
 * Prevents hidden records beyond limit(100) and keeps all reads strictly bounded.
 */
export async function fetchStaffPage(options?: StaffPageOptions): Promise<StaffPage> {
  try {
    const pageSize = options?.pageSize ?? DEFAULT_STAFF_PAGE_SIZE;
    const role = options?.role ?? options?.filter?.role;
    const activeOnly = options?.activeOnly ?? options?.filter?.activeOnly;
    const constraints: QueryConstraint[] = [];

    if (role && role !== 'all') {
      constraints.push(where('role', '==', role));
    }
    if (activeOnly) {
      constraints.push(where('active', '==', true));
    }

    constraints.push(orderBy('email'));

    if (options?.cursor) {
      constraints.push(startAfter(options.cursor));
    }

    // Fetch pageSize + 1 to detect hasNextPage without count query
    constraints.push(limit(pageSize + 1));

    const rawDocs = await queryDocuments<Record<string, unknown>>('users', constraints);

    const parsedList: StaffProfile[] = [];
    for (const raw of rawDocs) {
      const profile = mapRawUserToStaffProfile(raw);
      if (profile) {
        parsedList.push(profile);
      }
    }

    const hasNextPage = parsedList.length > pageSize;
    const items = hasNextPage ? parsedList.slice(0, pageSize) : parsedList;
    const lastItem = items[items.length - 1];
    const nextCursor = hasNextPage && lastItem ? lastItem.email : null;

    return {
      items,
      nextCursor,
      hasNextPage,
      totalFetched: items.length,
    };
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function fetchDoctorProfile(doctorId: string): Promise<DoctorProfile> {
  try {
    const rawDoc = await getDocument<Record<string, unknown>>('users', doctorId);
    if (!rawDoc) {
      throw new AppError({
        category: 'not-found',
        code: 'doctor-not-found',
        message: 'الطبيب المطلوب غير موجود في النظام.',
      });
    }

    const schedule = extractDoctorScheduleConfig(rawDoc);
    const rateConfig = extractDoctorRateConfig(rawDoc);

    return {
      uid: String(rawDoc.uid || rawDoc.id || doctorId),
      name: String(rawDoc.name || 'طبيب'),
      email: String(rawDoc.email || ''),
      active: rawDoc.active !== false,
      schedule,
      rateConfig,
    };
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function updateDoctorConfig(
  input: UpdateDoctorConfigInput,
  actorUid: string,
  actorName: string
): Promise<void> {
  try {
    const updates = buildDoctorFirestoreUpdates(input);
    updates.updatedAt = new Date().toISOString();
    updates.updatedBy = actorUid;

    await updateDocument('users', input.targetUid, updates);

    // Record audit log entry (explicit failure propagation)
    await recordAuditLog({
      actionType: 'تعديل إعدادات الطبيب المعالج',
      description: `تم تحديث بيانات وشفت وأسعار الطبيب (${input.name || input.targetUid}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      targetUid: input.targetUid,
      details: { updates },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Privileged operational staff deactivation/activation.
 * Strictly mediated by serverless endpoint /api/admin/users. Zero client-side Firestore fallback.
 */
export async function updateStaffStatus(
  input: UpdateStaffStatusInput,
  actorUid: string,
  actorName: string,
  explicitToken?: string
): Promise<void> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    if (!token) {
      throw new AppError({
        category: 'permission',
        code: 'unauthenticated',
        message: 'جلسة تسجيل الدخول منتهية، يرجى إعادة تسجيل الدخول أولاً.',
      });
    }

    const resp = await fetch('/api/admin/users', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        targetUid: input.targetUid,
        active: input.active,
      }),
    });

    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new AppError({
        category: 'permission',
        code: 'staff-status-update-failed',
        message: errData.error || 'فشل تحديث حالة المستخدم عبر الخادم.',
      });
    }

    // Record audit log
    await recordAuditLog({
      actionType: input.active ? 'تفعيل حساب موظف' : 'تعطيل حساب موظف',
      description: `تم ${input.active ? 'تفعيل' : 'تعطيل'} حساب الموظف (${input.targetUid}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      details: { targetUid: input.targetUid, active: input.active },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Privileged staff account creation.
 * Strictly mediated by serverless endpoint /api/admin/users. Zero client-side Firestore creation.
 */
export async function createStaffUser(
  input: CreateStaffInput,
  explicitToken?: string
): Promise<{ uid: string }> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    if (!token) {
      throw new AppError({
        category: 'permission',
        code: 'unauthenticated',
        message: 'جلسة تسجيل الدخول منتهية، يرجى إعادة تسجيل الدخول أولاً.',
      });
    }

    const resp = await fetch('/api/admin/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    });

    const data = (await resp.json().catch(() => ({}))) as { error?: string; user?: { uid?: string } };
    if (!resp.ok) {
      throw new AppError({
        category: 'validation',
        code: 'staff-creation-failed',
        message: data.error || 'فشل إنشاء حساب الموظف في النظام.',
      });
    }

    return { uid: data.user?.uid || '' };
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Privileged staff account deletion.
 * Strictly mediated by serverless endpoint /api/admin/users. Zero client-side Firestore deletion.
 */
export async function deleteStaffUser(
  targetUid: string,
  actorUid: string,
  actorName: string,
  explicitToken?: string
): Promise<void> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    if (!token) {
      throw new AppError({
        category: 'permission',
        code: 'unauthenticated',
        message: 'جلسة تسجيل الدخول منتهية، يرجى إعادة تسجيل الدخول أولاً.',
      });
    }

    const resp = await fetch('/api/admin/users', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ targetUid }),
    });

    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new AppError({
        category: 'permission',
        code: 'staff-deletion-failed',
        message: errData.error || 'فشل حذف الموظف عبر الخادم.',
      });
    }

    // Record audit log
    await recordAuditLog({
      actionType: 'حذف موظف نهائياً',
      description: `تم حذف حساب الموظف (${targetUid}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      details: { targetUid },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}
