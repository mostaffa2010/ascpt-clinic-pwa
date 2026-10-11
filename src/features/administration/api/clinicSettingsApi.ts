import {
  getDocument,
  createDocument,
  updateDocument,
} from '@/shared/lib/firebase/firestoreAdapter';
import { clinicSettingsSchema } from '../schemas/clinicSettingsSchemas';
import type { ClinicSettings, UpdateClinicSettingsInput } from '../types/clinicSettingsTypes';
import { recordAuditLog } from './auditLogApi';
import { normalizeError } from '@/shared/lib/errors';

export const DEFAULT_CLINIC_SETTINGS: ClinicSettings = {
  brandName: 'مركز الإسكندرية التخصصي للعلاج الطبيعي',
  shortName: 'مركز الإسكندرية التخصصي',
  englishName: 'Alexandria Specialized Center for Physical Therapy',
  abbreviation: 'ASCPT',
  tagline: 'نظام إدارة مراكز وعيادات العلاج الطبيعي',
  director: {
    name: 'د. حسني أحمد الجويلي',
    title: 'إستشاري العلاج الطبيعي والتقويم الحركي للعمود الفقري',
  },
  contact: {
    address: '١٧ شارع حسين شيرين - لوران - الإسكندرية',
    city: 'الإسكندرية',
    phone: '03-5702356',
    email: 'algewelyspinecare@yahoo.com',
  },
  settings: {
    defaultCurrency: 'ج.م',
    allowDoctorDeletePatient: false,
    enableInsuranceClaims: true,
    enableAttendanceCards: true,
  },
};

export async function fetchClinicSettings(): Promise<ClinicSettings> {
  try {
    const rawData = await getDocument<Record<string, unknown>>('clinic_settings', 'general');

    if (!rawData) {
      return DEFAULT_CLINIC_SETTINGS;
    }

    const parseResult = clinicSettingsSchema.safeParse(rawData);
    if (!parseResult.success) {
      console.warn('Clinic settings schema warning, merging with defaults:', parseResult.error);
      return {
        ...DEFAULT_CLINIC_SETTINGS,
        ...(rawData as Partial<ClinicSettings>),
      };
    }

    return parseResult.data;
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function updateClinicSettings(
  input: UpdateClinicSettingsInput,
  actorUid: string,
  actorName: string
): Promise<ClinicSettings> {
  try {
    const existing = await fetchClinicSettings();
    const merged: ClinicSettings = {
      ...existing,
      ...input,
      updatedAt: new Date().toISOString(),
      updatedBy: actorName || 'مدير النظام',
    };

    const validated = clinicSettingsSchema.parse(merged);

    // Save to Firestore
    try {
      await updateDocument('clinic_settings', 'general', validated);
    } catch {
      // If doc doesn't exist yet, create with explicit ID
      await createDocument('clinic_settings', validated, 'general');
    }

    // Record audit log
    await recordAuditLog({
      actionType: 'تعديل إعدادات وهوية المركز',
      description: `تم تحديث بيانات وهوية المركز (${validated.brandName}) بواسطة ${actorName || actorUid}`,
      userId: actorUid,
      userName: actorName,
      userRole: 'admin',
      details: { brandName: validated.brandName, phone: validated.contact.phone },
    });

    return validated;
  } catch (err) {
    throw normalizeError(err);
  }
}
