import { describe, it, expect } from 'vitest';
import {
  staffProfileSchema,
  createStaffInputSchema,
  updateStaffStatusInputSchema,
} from '@/features/administration/schemas/staffSchemas';
import {
  doctorScheduleConfigSchema,
  doctorRateConfigSchema,
  doctorSenioritySchema,
  updateDoctorConfigInputSchema,
} from '@/features/administration/schemas/doctorSchemas';
import { clinicSettingsSchema } from '@/features/administration/schemas/clinicSettingsSchemas';
import { DEFAULT_CLINIC_SETTINGS } from '@/features/administration/api/clinicSettingsApi';
import { auditLogSchema } from '@/features/administration/schemas/auditLogSchemas';
import {
  normalizeSeniorityLevel,
  extractDoctorRateConfig,
  extractDoctorScheduleConfig,
  buildDoctorFirestoreUpdates,
  mapShiftToWorkingDays,
} from '@/features/administration/services/rateCompatibility';

describe('Administration Schemas & Validation', () => {
  describe('Staff Profile Schema', () => {
    it('validates valid staff profile without requiring clinicId', () => {
      const validStaff = {
        uid: 'user-123',
        name: 'أحمد محمود',
        email: 'ahmed@clinic.com',
        role: 'receptionist',
        active: true,
      };

      const result = staffProfileSchema.safeParse(validStaff);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe('أحمد محمود');
        expect(result.data.role).toBe('receptionist');
        expect(result.data.clinicId).toBeUndefined();
      }
    });

    it('rejects invalid email for staff profile', () => {
      const invalid = {
        uid: 'user-123',
        name: 'أحمد محمود',
        email: 'invalid-email',
        role: 'doctor',
      };

      const result = staffProfileSchema.safeParse(invalid);
      expect(result.success).toBe(false);
    });
  });

  describe('Create Staff Input Schema', () => {
    it('validates doctor creation payload', () => {
      const payload = {
        name: 'د. سارة فؤاد',
        email: 'sara@clinic.com',
        password: 'securePassword123',
        role: 'doctor',
        shift: 'sat_mon_wed',
        seniorityLevel: 'junior',
        canExamine: true,
        examinationRate: 50,
        regularSessionRate: 40,
        scoliosisRate: 80,
      };

      const result = createStaffInputSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it('rejects short password less than 6 chars', () => {
      const payload = {
        name: 'د. سارة فؤاد',
        email: 'sara@clinic.com',
        password: '123',
        role: 'doctor',
      };

      const result = createStaffInputSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it('validates update staff status input', () => {
      const valid = updateStaffStatusInputSchema.safeParse({
        targetUid: 'u-1',
        active: false,
      });
      expect(valid.success).toBe(true);
    });
  });

  describe('Doctor Schemas & Rate Configuration', () => {
    it('enforces strictly junior or senior seniority levels', () => {
      expect(doctorSenioritySchema.safeParse('junior').success).toBe(true);
      expect(doctorSenioritySchema.safeParse('senior').success).toBe(true);
      expect(doctorSenioritySchema.safeParse('master').success).toBe(false);
      expect(doctorSenioritySchema.safeParse('fellow').success).toBe(false);
    });

    it('validates doctor rate config defaults and structure', () => {
      const result = doctorRateConfigSchema.safeParse({
        seniorityLevel: 'senior',
        canExamine: true,
        examinationRate: 100,
        customProgramRates: { scoliosis: 120 },
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.seniorityLevel).toBe('senior');
        expect(result.data.examinationRate).toBe(100);
        expect(result.data.customProgramRates['scoliosis']).toBe(120);
        expect(result.data.legacyRates.regularSessionRate).toBe(0);
      }
    });

    it('validates doctor schedule config and time regex', () => {
      const valid = doctorScheduleConfigSchema.safeParse({
        shiftLegacy: 'sat_mon_wed',
        shiftStart: '14:00',
        shiftEnd: '21:00',
      });
      expect(valid.success).toBe(true);

      const invalidTime = doctorScheduleConfigSchema.safeParse({
        shiftStart: '2 PM', // Not HH:mm
      });
      expect(invalidTime.success).toBe(false);
    });

    it('validates update doctor config input schema', () => {
      const valid = updateDoctorConfigInputSchema.safeParse({
        targetUid: 'doc-123',
        name: 'د. حسني أحمد',
        rateConfig: {
          seniorityLevel: 'senior',
          examinationRate: 150,
        },
      });
      expect(valid.success).toBe(true);
    });
  });

  describe('Clinic Settings Schema', () => {
    it('validates complete clinic settings payload', () => {
      const payload = {
        brandName: 'مركز الإسكندرية التخصصي',
        shortName: 'مركز الإسكندرية',
        tagline: 'علاج طبيعي وتأهيل حركي',
        director: {
          name: 'د. حسني الجويلي',
          title: 'استشاري العلاج الطبيعي',
        },
        contact: {
          phone: '03-5702356',
          address: 'لوران',
          city: 'الإسكندرية',
          email: 'info@clinic.com',
        },
        settings: {
          defaultCurrency: 'ج.م',
          allowDoctorDeletePatient: false,
          enableInsuranceClaims: true,
          enableAttendanceCards: true,
        },
      };

      const result = clinicSettingsSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it('validates tenant-neutral default settings with empty branding', () => {
      const result = clinicSettingsSchema.safeParse(DEFAULT_CLINIC_SETTINGS);
      expect(result.success).toBe(true);
    });
  });

  describe('Audit Log Schema', () => {
    it('validates well-formed audit log document', () => {
      const log = {
        id: 'log-123',
        actionType: 'تعديل أسعار الطبيب',
        description: 'تم تحديث نسبة الجلسة العادية',
        userId: 'admin-1',
        userName: 'المدير العام',
        userRole: 'admin',
        timestamp: '2026-10-11',
        timestampRaw: 1791730000000,
      };

      const result = auditLogSchema.safeParse(log);
      expect(result.success).toBe(true);
    });
  });

  describe('Rate Compatibility Service', () => {
    it('normalizes seniority correctly', () => {
      expect(normalizeSeniorityLevel('senior')).toBe('senior');
      expect(normalizeSeniorityLevel('consultant')).toBe('senior');
      expect(normalizeSeniorityLevel('junior')).toBe('junior');
      expect(normalizeSeniorityLevel(undefined)).toBe('junior');
    });

    it('extracts legacy rates and custom programs accurately from raw firestore doc', () => {
      const rawDoc = {
        seniorityLevel: 'consultant',
        canExamine: true,
        examinationRate: 75,
        regularSessionRate: 50,
        scoliosisRate: 85,
        hemiplegiaRate: 65,
        quadriplegiaRate: 70,
        specialSessionRate: 120,
        customProgramRates: {
          scoliosis: 90,
          cp: 80,
        },
      };

      const rateConfig = extractDoctorRateConfig(rawDoc);
      expect(rateConfig.seniorityLevel).toBe('senior');
      expect(rateConfig.canExamine).toBe(true);
      expect(rateConfig.examinationRate).toBe(75);
      expect(rateConfig.customProgramRates['scoliosis']).toBe(90);
      expect(rateConfig.legacyRates.regularSessionRate).toBe(50);
      expect(rateConfig.legacyRates.scoliosisRate).toBe(85);
      expect(rateConfig.legacyRates.specialSessionRate).toBe(120);
    });

    it('strictly excludes Friday (day 5) from doctor working days schedule', () => {
      const satMonWedDays = mapShiftToWorkingDays('sat_mon_wed');
      expect(satMonWedDays).toContain(6); // Sat
      expect(satMonWedDays).toContain(1); // Mon
      expect(satMonWedDays).toContain(3); // Wed
      expect(satMonWedDays).not.toContain(5); // Friday excluded

      const allDays = mapShiftToWorkingDays('all');
      expect(allDays).not.toContain(5); // Friday excluded globally

      const schedule = extractDoctorScheduleConfig({ shift: 'sat_mon_wed', shiftStart: '15:00' });
      expect(schedule.shiftLegacy).toBe('sat_mon_wed');
      expect(schedule.shiftStart).toBe('15:00');
      expect(schedule.workingDays).not.toContain(5);
    });

    it('builds Firestore updates preserving both canonical and legacy flat fields', () => {
      const updates = buildDoctorFirestoreUpdates({
        targetUid: 'doc-1',
        name: 'د. حسني الجويلي',
        schedule: {
          shiftLegacy: 'sat_mon_wed',
          shiftStart: '15:00',
        },
        rateConfig: {
          seniorityLevel: 'senior',
          examinationRate: 100,
          legacyRates: {
            regularSessionRate: 60,
            scoliosisRate: 90,
          },
        },
      });

      expect(updates.name).toBe('د. حسني الجويلي');
      expect(updates.shift).toBe('sat_mon_wed');
      expect(updates.shiftStart).toBe('15:00');
      expect(updates.seniorityLevel).toBe('senior');
      expect(updates.examinationRate).toBe(100);
      expect(updates.regularSessionRate).toBe(60);
      expect(updates.scoliosisRate).toBe(90);
    });
  });
});
