import { describe, it, expect } from 'vitest';
import {
  patientDtoSchema,
  patientFormSchema,
} from '@/features/patients/schemas/patientSchemas';
import {
  normalizePhone,
  formatDoctorHonorific,
  formatDisplayPhone,
} from '@/features/patients/utils/patientUtils';

describe('Patient Schemas & Utilities', () => {
  describe('Utilities: normalizePhone & formatDoctorHonorific', () => {
    it('converts Arabic-Indic numerals to standard English digits and strips non-digits', () => {
      expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
      expect(normalizePhone(' 011-9876-5432 ')).toBe('01198765432');
    });

    it('formats display phone in Egyptian standard spacing', () => {
      expect(formatDisplayPhone('01012345678')).toBe('010 1234 5678');
    });

    it('normalizes doctor honorific prefix to standard "د. "', () => {
      expect(formatDoctorHonorific('دكتور حسني الجويلي')).toBe('د. حسني الجويلي');
      expect(formatDoctorHonorific('د. محمد علي')).toBe('د. محمد علي');
      expect(formatDoctorHonorific('دكتورة سارة فوزي')).toBe('د. سارة فوزي');
      expect(formatDoctorHonorific('خالد سليم')).toBe('د. خالد سليم');
      expect(formatDoctorHonorific('')).toBe('');
      expect(formatDoctorHonorific(null)).toBe('');
    });
  });

  describe('Persistence Schema: patientDtoSchema', () => {
    it('successfully validates a well-formed Firestore patient document', () => {
      const rawData = {
        id: 'pat-101',
        clinicId: 'ascpt-main',
        name: 'أحمد محمود إسماعيل',
        phone: '01012345678',
        age: 42,
        gender: 'male',
        address: 'سموحة، الإسكندرية',
        billing: 'cash',
        diagnosis: 'انزلاق غضروفي قطني',
        affectedArea: 'الفقرات القطنية',
        doctor: 'د. حسني الجويلي',
        programType: 'regular',
        createdAt: '2026-10-11T09:00:00Z',
      };

      const result = patientDtoSchema.safeParse(rawData);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe('أحمد محمود إسماعيل');
        expect(result.data.clinicId).toBe('ascpt-main');
        expect(result.data.billing).toBe('cash');
      }
    });

    it('rejects patient document missing clinicId (tenant requirement)', () => {
      const rawData = {
        id: 'pat-102',
        name: 'سارة أحمد',
        phone: '01123456789',
        billing: 'cash',
        // clinicId is missing!
      };

      const result = patientDtoSchema.safeParse(rawData);
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path[0]);
        expect(paths).toContain('clinicId');
      }
    });

    it('rejects patient document with an invalid Egyptian mobile number', () => {
      const rawData = {
        id: 'pat-103',
        clinicId: 'ascpt-main',
        name: 'علي حسن',
        phone: '01912345678', // 019 is not a valid Egyptian operator!
        billing: 'cash',
      };

      const result = patientDtoSchema.safeParse(rawData);
      expect(result.success).toBe(false);
    });
  });

  describe('Form Schema: patientFormSchema', () => {
    it('validates valid cash patient form values', () => {
      const formInput = {
        name: 'محمد إبراهيم حسن',
        phone: '01099887766',
        age: 30,
        gender: 'male',
        address: 'لوران',
        billing: 'cash',
        diagnosis: 'خشونة ركبة',
        affectedArea: 'الركبة اليمنى',
        doctor: 'د. خالد سليم',
      };

      const result = patientFormSchema.safeParse(formInput);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.age).toBe(30);
        expect(result.data.billing).toBe('cash');
      }
    });

    it('requires insuranceCompany when billing is insurance', () => {
      const formInput = {
        name: 'فاطمة محمود',
        phone: '01234567890',
        gender: 'female',
        billing: 'insurance',
        insuranceCompany: '', // Empty insurance company!
      };

      const result = patientFormSchema.safeParse(formInput);
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.includes('insuranceCompany'));
        expect(issue).toBeDefined();
      }
    });

    it('accepts valid insurance patient with contract type and company', () => {
      const formInput = {
        name: 'فاطمة محمود',
        phone: '01234567890',
        gender: 'female',
        billing: 'insurance',
        insuranceCompany: 'نقابة المهندسين',
        contractType: 'direct',
        approvedSessions: 12,
        approvedBodyParts: 1,
      };

      const result = patientFormSchema.safeParse(formInput);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.insuranceCompany).toBe('نقابة المهندسين');
        expect(result.data.approvedSessions).toBe(12);
      }
    });
  });
});
