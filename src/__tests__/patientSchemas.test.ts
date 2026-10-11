import { describe, it, expect } from 'vitest';
import {
  patientDtoSchema,
  patientFormSchema,
  normalizePatientDocument,
} from '@/features/patients/schemas/patientSchemas';
import {
  normalizePhone,
  formatDoctorHonorific,
  formatDisplayPhone,
  isPhoneSearchQuery,
} from '@/features/patients/utils/patientUtils';
import { normalizeFirestoreDate } from '@/shared/lib/firebase/firestoreNormalizer';

describe('Patient Schemas & Utilities (Phase 4.2 Architecture)', () => {
  describe('Utilities: normalizePhone & formatDoctorHonorific', () => {
    it('converts Arabic-Indic numerals to standard English digits and strips non-digits', () => {
      expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
      expect(normalizePhone(' 011-9876-5432 ')).toBe('01198765432');
    });

    it('converts Eastern Arabic / Persian digits to English digits', () => {
      expect(normalizePhone('۰۱۰۱۲۳۴۵۶۷۸')).toBe('01012345678');
    });

    it('standardizes international Egyptian prefixes (+20, 0020, 20) and restores leading zero', () => {
      expect(normalizePhone('+201012345678')).toBe('01012345678');
      expect(normalizePhone('00201012345678')).toBe('01012345678');
      expect(normalizePhone('201012345678')).toBe('01012345678');
      expect(normalizePhone('1012345678')).toBe('01012345678');
    });

    it('formats display phone in Egyptian standard spacing', () => {
      expect(formatDisplayPhone('01012345678')).toBe('010 1234 5678');
    });

    it('discriminates accurately between phone search and name search', () => {
      expect(isPhoneSearchQuery('01012345678')).toBe(true);
      expect(isPhoneSearchQuery('٠١٠١٢٣٤٥٦٧٨')).toBe(true);
      expect(isPhoneSearchQuery('+2010123')).toBe(true);
      // Queries with letters must NOT be treated as phone searches
      expect(isPhoneSearchQuery('محمد 2024')).toBe(false);
      expect(isPhoneSearchQuery('Ahmed 010')).toBe(false);
      expect(isPhoneSearchQuery('Room 102')).toBe(false);
      expect(isPhoneSearchQuery('')).toBe(false);
    });

    it('normalizes doctor honorific prefix to standard "د. "', () => {
      expect(formatDoctorHonorific('دكتور حسني الجويلي')).toBe('د. حسني الجويلي');
      expect(formatDoctorHonorific('د. محمد علي')).toBe('د. محمد علي');
      expect(formatDoctorHonorific('دكتورة سارة فوزي')).toBe('د. سارة فوزي');
      expect(formatDoctorHonorific('Dr. Ahmed')).toBe('د. Ahmed');
      expect(formatDoctorHonorific('خالد سليم')).toBe('د. خالد سليم');
      expect(formatDoctorHonorific('')).toBe('');
      expect(formatDoctorHonorific(null)).toBe('');
    });
  });

  describe('Firestore Date Normalizer: normalizeFirestoreDate', () => {
    it('normalizes Firestore Timestamp instances with toDate()', () => {
      const mockTimestamp = {
        toDate: () => new Date('2026-03-15T12:00:00.000Z'),
      };
      expect(normalizeFirestoreDate(mockTimestamp)).toBe('2026-03-15T12:00:00.000Z');
    });

    it('normalizes plain object timestamps with seconds and nanoseconds', () => {
      const plainObj = { seconds: 1773576000, nanoseconds: 0 };
      const result = normalizeFirestoreDate(plainObj);
      expect(result).toBeDefined();
      expect(typeof result).toBe('string');
    });

    it('normalizes JavaScript Date instances and ISO strings', () => {
      const date = new Date('2026-01-01T08:00:00.000Z');
      expect(normalizeFirestoreDate(date)).toBe('2026-01-01T08:00:00.000Z');
      expect(normalizeFirestoreDate('2026-01-01T08:00:00.000Z')).toBe('2026-01-01T08:00:00.000Z');
    });

    it('handles null, undefined, and empty string safely', () => {
      expect(normalizeFirestoreDate(null)).toBeUndefined();
      expect(normalizeFirestoreDate(undefined)).toBeUndefined();
      expect(normalizeFirestoreDate('')).toBeUndefined();
    });
  });

  describe('Test 1 & Test 6: Legacy & Historical Document Compatibility', () => {
    it('Test 1: successfully parses and represents a legacy patient WITHOUT clinicId', () => {
      const legacyPatientDoc = {
        id: 'legacy-p-001',
        name: 'Legacy Patient',
        phone: '01000000000',
      };

      const normalized = normalizePatientDocument(legacyPatientDoc);
      expect(normalized.id).toBe('legacy-p-001');
      expect(normalized.clinicId).toBeUndefined(); // clinicId is not required for patient records
      expect(normalized.name).toBe('Legacy Patient');
      expect(normalized.phone).toBe('01000000000');
      expect(normalized.displayPhone).toBe('010 0000 0000');
      expect(normalized.billing).toBe('cash');
      expect(normalized.gender).toBe('male');
    });

    it('Test 6: normalizes historical records with missing optional fields and Arabic gender', () => {
      const historicalDoc = {
        id: 'legacy-p-hist',
        name: 'إبراهيم يوسف سالم',
        phone: '٠١٠٥٥٤٤٣٣٢٢',
        gender: 'ذكر',
        lastUpdatedAt: '2025-12-20T10:00:00.000Z',
      };

      const normalized = normalizePatientDocument(historicalDoc);
      expect(normalized.id).toBe('legacy-p-hist');
      expect(normalized.name).toBe('إبراهيم يوسف سالم');
      expect(normalized.phone).toBe('01055443322');
      expect(normalized.gender).toBe('male');
      expect(normalized.billing).toBe('cash');
      expect(normalized.createdAt).toBe('2025-12-20T10:00:00.000Z');
      expect(normalized.updatedAt).toBe('2025-12-20T10:00:00.000Z');
    });

    it('normalizes legacy insurance aliases (payType and insuranceName)', () => {
      const legacyDoc = {
        id: 'legacy-ins-2',
        name: 'مروة عبد الرحمن',
        phone: '01233445566',
        gender: 'أنثى',
        payType: 'insurance',
        insuranceName: 'نقابة التجاريين',
        contractType: 'indirect',
      };

      const normalized = normalizePatientDocument(legacyDoc);
      expect(normalized.billing).toBe('insurance');
      expect(normalized.insuranceCompany).toBe('نقابة التجاريين');
      expect(normalized.contractType).toBe('indirect');
      expect(normalized.gender).toBe('female');
      expect(normalized.approvedSessions).toBe(12);
      expect(normalized.approvedBodyParts).toBe(1);
    });

    it('preserves existing clinicalSheet and approvalCycles without dropping them', () => {
      const docWithClinical = {
        id: 'pat-clinical-3',
        name: 'سامح فوزي',
        phone: '01011112222',
        clinicalSheet: {
          modalities: ['US', 'TENS'],
          exercises: ['Stretching', 'Strengthening'],
        },
        approvalCycles: [
          { cycleNumber: 1, startDate: '2026-01-01', sessionsCount: 12 },
        ],
      };

      const normalized = normalizePatientDocument(docWithClinical);
      expect(normalized.clinicalSheet).toBeDefined();
      expect(normalized.clinicalSheet?.modalities).toEqual(['US', 'TENS']);
      expect(normalized.approvalCycles).toHaveLength(1);
    });

    it('rejects document missing id', () => {
      const badDoc = {
        name: 'مريض بدون معرف',
        phone: '01012345678',
      };

      expect(() => normalizePatientDocument(badDoc)).toThrow();
    });
  });

  describe('Boundary Schema: patientDtoSchema', () => {
    it('parses valid patient data into normalized canonical Patient without clinicId required', () => {
      const raw = {
        id: 'p-dto-1',
        name: 'كريم عبد العزيز',
        phone: '01012345678',
        billing: 'cash',
      };
      const result = patientDtoSchema.safeParse(raw);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe('كريم عبد العزيز');
        expect(result.data.displayPhone).toBe('010 1234 5678');
        expect(result.data.clinicId).toBeUndefined();
      }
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
        insuranceCompany: '',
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
