import {
  getDocument,
  queryDocuments,
  updateDocument,
  deleteDocument,
  limit,
} from '@/shared/lib/firebase/firestoreAdapter';
import type {
  StaffProfile,
  StaffFilter,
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
import { ALL_ROLES, type UserRole } from '@/features/auth/types/permissions';
import { getCurrentUserToken } from '@/shared/lib/firebase/authAdapter';

export async function fetchStaffList(filter?: StaffFilter): Promise<StaffProfile[]> {
  try {
    // Bounded query on users collection (bounded to 100 max per load)
    const rawUsers = await queryDocuments<Record<string, unknown>>('users', [limit(100)]);

    const staffList: StaffProfile[] = [];

    for (const u of rawUsers) {
      const uid = String(u.uid || u.id || '');
      if (!uid) continue;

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

      staffList.push({
        uid,
        name: String(u.name || 'موظف'),
        email: String(u.email || ''),
        role,
        active,
        clinicId: typeof u.clinicId === 'string' ? u.clinicId : undefined,
        customPermissions: Array.isArray(u.customPermissions) ? (u.customPermissions as any) : [],
        createdAt: u.createdAt,
        createdBy: typeof u.createdBy === 'string' ? u.createdBy : undefined,
        createdByName: typeof u.createdByName === 'string' ? u.createdByName : undefined,
        doctorSchedule,
        doctorRateConfig,
      });
    }

    // In-memory filtering
    return staffList.filter((staff) => {
      if (filter?.role && filter.role !== 'all' && staff.role !== filter.role) {
        return false;
      }
      if (filter?.activeOnly && !staff.active) {
        return false;
      }
      if (filter?.search) {
        const q = filter.search.toLowerCase().trim();
        const matchesName = staff.name.toLowerCase().includes(q);
        const matchesEmail = staff.email.toLowerCase().includes(q);
        if (!matchesName && !matchesEmail) {
          return false;
        }
      }
      return true;
    });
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

    // Record audit log entry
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

export async function updateStaffStatus(
  input: UpdateStaffStatusInput,
  actorUid: string,
  actorName: string,
  explicitToken?: string
): Promise<void> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    // If token is provided, synchronize via serverless endpoint /api/admin/users to update Firebase Auth
    if (token && typeof fetch !== 'undefined') {
      try {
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
          const errData = await resp.json().catch(() => ({}));
          throw new Error(errData.error || 'فشل تحديث حالة المستخدم عبر الخادم');
        }
      } catch (serverErr) {
        // Fallback to direct Firestore update if server endpoint is unreachable
        console.warn('Server endpoint notice, falling back to direct Firestore update:', serverErr);
        await updateDocument('users', input.targetUid, {
          active: input.active,
          updatedAt: new Date().toISOString(),
          updatedBy: actorUid,
        });
      }
    } else {
      await updateDocument('users', input.targetUid, {
        active: input.active,
        updatedAt: new Date().toISOString(),
        updatedBy: actorUid,
      });
    }

    await recordAuditLog({
      actionType: input.active ? 'تفعيل حساب موظف' : 'تعطيل حساب موظف',
      description: `تم ${input.active ? 'تفعيل' : 'تعطيل'} حساب الموظف (UID: ${input.targetUid}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      targetUid: input.targetUid,
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function createStaffUser(
  input: CreateStaffInput,
  explicitToken?: string
): Promise<{ uid: string }> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    if (!token) {
      throw new AppError({
        category: 'permission',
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

    const data = await resp.json().catch(() => ({}));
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

export async function deleteStaffUser(
  targetUid: string,
  actorUid: string,
  actorName: string,
  explicitToken?: string
): Promise<void> {
  try {
    const token = explicitToken ?? (await getCurrentUserToken());
    let serverSuccess = false;
    if (token && typeof fetch !== 'undefined') {
      try {
        const resp = await fetch('/api/admin/users', {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ targetUid }),
        });
        if (resp.ok) {
          serverSuccess = true;
        } else {
          const errData = await resp.json().catch(() => ({}));
          throw new Error(errData.error || 'فشل حذف الحساب عبر الخادم');
        }
      } catch (fetchErr) {
        console.warn('Server delete call notice:', fetchErr);
      }
    }

    if (!serverSuccess) {
      await deleteDocument('users', targetUid);
    }

    await recordAuditLog({
      actionType: 'حذف موظف',
      description: `قام المدير بحذف حساب الموظف نهائياً (UID: ${targetUid}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      targetUid,
    });
  } catch (err) {
    throw normalizeError(err);
  }
}
