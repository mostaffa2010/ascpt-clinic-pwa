import { describe, it, expect } from 'vitest';
import {
  createClinicalSessionSchema,
  updateClinicalSessionSchema,
  normalizeClinicalSessionDocument,
} from '@/features/clinical/schemas/clinicalSessionSchemas';
import {
  clinicalProfileSchema,
  normalizeClinicalProfile,
} from '@/features/clinical/schemas/clinicalProfileSchemas';
import { AppError } from '@/shared/lib/errors/AppError';

describe('Clinical Session Schemas & Normalization', () => {
  it('validates a valid clinical session payload', () => {
    const valid = {
      patientId: 'pat-101',
      doctorId: 'doc-202',
      date: '2026-05-10',
      entryType: 'session',
      programType: 'regular',
      bodyParts: ['الركبة اليمنى'],
      visitType: 'clinic',
      payType: 'cash',
      amountPaid: 150,
      notes: 'تحسن في المدى الحركي',
    };

    const parsed = createClinicalSessionSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
  });

  it('rejects invalid date format or missing required fields', () => {
    const invalidDate = {
      patientId: 'pat-101',
      doctorId: 'doc-202',
      date: '10/05/2026', // non-ISO
      entryType: 'session',
      programType: 'regular',
      bodyParts: [],
      visitType: 'clinic',
    };

    const res = createClinicalSessionSchema.safeParse(invalidDate);
    expect(res.success).toBe(false);
  });

  it('normalizes legacy Firestore session document with legacy field names and timestamp', () => {
    const rawDoc = {
      id: 'sess-abc',
      patientId: 'pat-101',
      patientName: 'أحمد علي',
      doctorUid: 'doc-123',
      doctor: 'د. سمير صبري',
      date: {
        toDate: () => new Date('2026-05-15T00:00:00Z'),
      },
      type: 'session',
      status: 'attended',
      sessionPricingType: 'scoliosis',
      bodyParts: ['الفقرات الصدرية'],
      isHomeVisit: false,
      notes: 'جلسة علاج طبيعي متخصصة',
      sessionNum: 5,
      cycleNum: 1,
    };

    const normalized = normalizeClinicalSessionDocument('sess-abc', rawDoc);
    expect(normalized.id).toBe('sess-abc');
    expect(normalized.patientId).toBe('pat-101');
    expect(normalized.doctorId).toBe('doc-123');
    expect(normalized.doctorName).toBe('د. سمير صبري');
    expect(normalized.date).toBe('2026-05-15');
    expect(normalized.entryType).toBe('session');
    expect(normalized.status).toBe('completed');
    expect(normalized.programType).toBe('scoliosis');
    expect(normalized.bodyParts).toEqual(['الفقرات الصدرية']);
    expect(normalized.sessionNumber).toBe(5);
    expect(normalized.cycleNumber).toBe(1);
  });

  it('throws a controlled AppError when document is malformed or lacks patientId', () => {
    const malformedDoc = {
      id: 'sess-xyz',
      // missing patientId entirely
      doctorUid: 'doc-123',
    };

    expect(() => {
      normalizeClinicalSessionDocument('sess-xyz', malformedDoc);
    }).toThrow(AppError);
  });

  it('validates partial update schema', () => {
    const update = {
      notes: 'ملاحظة سريرية جديدة',
      status: 'completed',
    };
    const parsed = updateClinicalSessionSchema.safeParse(update);
    expect(parsed.success).toBe(true);
  });
});

describe('Clinical Profile Schemas & Normalization', () => {
  it('validates complete clinical profile form values', () => {
    const validProfile = {
      diagnosis: 'انزلاق غضروفي قطني L4-L5',
      affectedArea: 'الفقرات القطنية',
      programType: 'regular',
      modalities: ['TENS', 'IR', 'Laser'],
      procedures: ['Manual Therapy', 'Traction'],
      exercises: ['Core Stability', 'McKenzie Extension'],
      exerciseDetails: '3 مجموعات يومياً',
      plannedSessions: 12,
      doctorNotes: 'متابعة دورية كل 6 جلسات',
    };

    const parsed = clinicalProfileSchema.safeParse(validProfile);
    expect(parsed.success).toBe(true);
  });

  it('rejects empty diagnosis string', () => {
    const invalidProfile = {
      diagnosis: '',
      programType: 'regular',
      modalities: [],
      procedures: [],
      exercises: [],
    };

    const parsed = clinicalProfileSchema.safeParse(invalidProfile);
    expect(parsed.success).toBe(false);
  });

  it('normalizes legacy clinicalSheet object safely', () => {
    const rawSheet = {
      diagnosis: 'خشونة بمفصل الركبة',
      affectedArea: 'الركبة اليمنى',
      programType: 'REGULAR',
      modalities: ['Laser', 'US'],
      procedures: ['Mobilization'],
      exercises: ['Quadriceps Sets'],
      lastUpdated: '2026-05-10T12:00:00Z',
      updatedBy: 'د. سمير',
    };

    const normalized = normalizeClinicalProfile(rawSheet);
    expect(normalized).not.toBeNull();
    expect(normalized?.diagnosis).toBe('خشونة بمفصل الركبة');
    expect(normalized?.programType).toBe('regular');
    expect(normalized?.modalities).toEqual(['Laser', 'US']);
    expect(normalized?.procedures).toEqual(['Mobilization']);
    expect(normalized?.exercises).toEqual(['Quadriceps Sets']);
    expect(normalized?.updatedBy).toBe('د. سمير');
  });

  it('returns null for empty or non-object raw sheet', () => {
    expect(normalizeClinicalProfile(null)).toBeNull();
    expect(normalizeClinicalProfile(undefined)).toBeNull();
    expect(normalizeClinicalProfile('string')).toBeNull();
  });
});
