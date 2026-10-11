import { describe, it, expect } from 'vitest';
import {
  therapeuticProgramSchema,
  createProgramInputSchema,
  updateProgramInputSchema,
  rawProgramItemSchema,
} from '@/features/programs/schemas/programSchemas';
import {
  resolveDoctorRate,
  resolvePatientProgramPrice,
} from '@/features/programs/services/rateEngine';
import { resolveSessionProgram } from '@/features/programs/services/programResolver';
import {
  BUILT_IN_REGULAR_PROGRAM,
  LEGACY_FALLBACK_RATES,
} from '@/features/programs/services/fallbackRates';
import type { TherapeuticProgram } from '@/features/programs/types/programTypes';

describe('Therapeutic Programs & Pricing Engine', () => {
  const sampleCatalog: TherapeuticProgram[] = [
    BUILT_IN_REGULAR_PROGRAM,
    {
      id: 'scoliosis',
      name: 'برنامج الجنف والاعوجاج',
      shortName: 'scoliosis',
      defaultPatientPrice: 200,
      juniorDoctorRate: 60,
      seniorDoctorRate: 80,
      isActive: true,
      isBuiltIn: false,
    },
    {
      id: 'hemiplegia',
      name: 'برنامج الشلل النصفي والتأهيل العصبي',
      shortName: 'hemiplegia',
      defaultPatientPrice: 250,
      juniorDoctorRate: 50,
      seniorDoctorRate: 70,
      isActive: true,
      isBuiltIn: false,
    },
    {
      id: 'quadriplegia',
      name: 'برنامج الشلل الرباعي والأطفال',
      shortName: 'pediatric',
      defaultPatientPrice: 300,
      juniorDoctorRate: 70,
      seniorDoctorRate: 90,
      isActive: true,
      isBuiltIn: false,
    },
    {
      id: 'sports',
      name: 'برنامج التأهيل الرياضي',
      defaultPatientPrice: 180,
      juniorDoctorRate: 55,
      seniorDoctorRate: 75,
      isActive: true,
      isBuiltIn: false,
    },
  ];

  describe('1. Program Schema Validation', () => {
    it('accepts valid program definition', () => {
      const valid = {
        id: 'sports',
        name: 'إصابات ملاعب',
        defaultPatientPrice: 150,
        juniorDoctorRate: 40,
        seniorDoctorRate: 60,
        isActive: true,
      };
      const res = therapeuticProgramSchema.safeParse(valid);
      expect(res.success).toBe(true);
    });

    it('rejects program with empty id or invalid characters', () => {
      const invalid = {
        id: 'invalid slug with spaces!',
        name: 'برنامج',
        defaultPatientPrice: 100,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
      };
      const res = therapeuticProgramSchema.safeParse(invalid);
      expect(res.success).toBe(false);
    });

    it('rejects negative prices and rates', () => {
      const negativePrice = {
        id: 'test',
        name: 'برنامج تجريبي',
        defaultPatientPrice: -50,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
      };
      const res = therapeuticProgramSchema.safeParse(negativePrice);
      expect(res.success).toBe(false);

      const negativeRate = {
        id: 'test',
        name: 'برنامج تجريبي',
        defaultPatientPrice: 100,
        juniorDoctorRate: -10,
        seniorDoctorRate: 50,
      };
      const resRate = therapeuticProgramSchema.safeParse(negativeRate);
      expect(resRate.success).toBe(false);
    });

    it('rejects non-finite or NaN numbers in schemas', () => {
      const invalid = {
        id: 'test',
        name: 'برنامج تجريبي',
        defaultPatientPrice: Number.NaN,
        juniorDoctorRate: Number.POSITIVE_INFINITY,
        seniorDoctorRate: 50,
      };
      const res = createProgramInputSchema.safeParse(invalid);
      expect(res.success).toBe(false);
    });

    it('preprocesses legacy Firestore fields like active and code', () => {
      const legacyRaw = {
        code: 'legacy-prog',
        name: 'برنامج قديم',
        active: true,
        defaultPatientPrice: 120,
        juniorDoctorRate: 35,
        seniorDoctorRate: 45,
      };
      const res = rawProgramItemSchema.safeParse(legacyRaw);
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.id).toBe('legacy-prog');
        expect(res.data.isActive).toBe(true);
      }
    });

    it('validates partial updates in updateProgramInputSchema', () => {
      const partial = {
        defaultPatientPrice: 220,
        seniorDoctorRate: 85,
      };
      const res = updateProgramInputSchema.safeParse(partial);
      expect(res.success).toBe(true);
    });
  });

  describe('2. Built-in Regular Program Protection Properties', () => {
    it('recognizes regular program as builtIn and active by default', () => {
      expect(BUILT_IN_REGULAR_PROGRAM.id).toBe('regular');
      expect(BUILT_IN_REGULAR_PROGRAM.isBuiltIn).toBe(true);
      expect(BUILT_IN_REGULAR_PROGRAM.isActive).toBe(true);
      expect(BUILT_IN_REGULAR_PROGRAM.defaultPatientPrice).toBe(0);
      expect(BUILT_IN_REGULAR_PROGRAM.juniorDoctorRate).toBe(40);
      expect(BUILT_IN_REGULAR_PROGRAM.seniorDoctorRate).toBe(50);
    });
  });

  describe('3. Rate Resolution Engine — 4-Tier Precedence Hierarchy', () => {
    it('Tier 1: uses doctor customProgramRates when specified and > 0', () => {
      const resolved = resolveDoctorRate({
        programId: 'scoliosis',
        doctorId: 'doc-1',
        doctorConfig: {
          seniorityLevel: 'senior',
          customProgramRates: {
            scoliosis: 110,
          },
          legacyRates: {
            scoliosisRate: 80,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolved.rate).toBe(110);
      expect(resolved.source).toBe('custom_program_rate');
      expect(resolved.programId).toBe('scoliosis');
      expect(resolved.seniorityLevel).toBe('senior');
    });

    it('Tier 1: ignores doctor customProgramRates when value is 0 or negative and falls back to lower tier', () => {
      const resolved = resolveDoctorRate({
        programId: 'scoliosis',
        doctorId: 'doc-1',
        doctorConfig: {
          seniorityLevel: 'senior',
          customProgramRates: {
            scoliosis: 0,
          },
          legacyRates: {
            scoliosisRate: 85,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolved.rate).toBe(85);
      expect(resolved.source).toBe('legacy_flat_rate');
    });

    it('Tier 2: uses doctor legacyRates when no customProgramRate is defined', () => {
      const resolvedRegular = resolveDoctorRate({
        programId: 'regular',
        doctorConfig: {
          seniorityLevel: 'junior',
          legacyRates: {
            regularSessionRate: 45,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolvedRegular.rate).toBe(45);
      expect(resolvedRegular.source).toBe('legacy_flat_rate');

      const resolvedHemiplegia = resolveDoctorRate({
        programId: 'hemiplegia',
        doctorConfig: {
          seniorityLevel: 'senior',
          legacyRates: {
            hemiplegiaRate: 65,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolvedHemiplegia.rate).toBe(65);
      expect(resolvedHemiplegia.source).toBe('legacy_flat_rate');

      const resolvedQuad = resolveDoctorRate({
        programId: 'quadriplegia',
        doctorConfig: {
          seniorityLevel: 'junior',
          legacyRates: {
            quadriplegiaRate: 75,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolvedQuad.rate).toBe(75);
      expect(resolvedQuad.source).toBe('legacy_flat_rate');

      const resolvedSpecial = resolveDoctorRate({
        programId: 'special',
        doctorConfig: {
          seniorityLevel: 'senior',
          legacyRates: {
            specialSessionRate: 90,
          },
        },
        catalog: sampleCatalog,
      });

      expect(resolvedSpecial.rate).toBe(90);
      expect(resolvedSpecial.source).toBe('legacy_flat_rate');
    });

    it('Tier 3: uses program catalog seniority rate when no doctor override exists', () => {
      // Junior doctor with new custom program
      const resolvedJunior = resolveDoctorRate({
        programId: 'sports',
        doctorConfig: {
          seniorityLevel: 'junior',
        },
        catalog: sampleCatalog,
      });

      expect(resolvedJunior.rate).toBe(55);
      expect(resolvedJunior.source).toBe('catalog_seniority_rate');
      expect(resolvedJunior.seniorityLevel).toBe('junior');

      // Senior doctor with new custom program
      const resolvedSenior = resolveDoctorRate({
        programId: 'sports',
        doctorConfig: {
          seniorityLevel: 'senior',
        },
        catalog: sampleCatalog,
      });

      expect(resolvedSenior.rate).toBe(75);
      expect(resolvedSenior.source).toBe('catalog_seniority_rate');
      expect(resolvedSenior.seniorityLevel).toBe('senior');
    });

    it('Tier 4: uses hardcoded legacy fallback constants when catalog and doctor rates are empty', () => {
      // Regular program without catalog and without doctor config
      const resRegularSenior = resolveDoctorRate({
        programId: 'regular',
        doctorConfig: { seniorityLevel: 'senior' },
        catalog: [],
      });
      expect(resRegularSenior.rate).toBe(LEGACY_FALLBACK_RATES.regular.senior); // 50
      expect(resRegularSenior.source).toBe('legacy_fallback');

      const resRegularJunior = resolveDoctorRate({
        programId: 'regular',
        doctorConfig: { seniorityLevel: 'junior' },
        catalog: [],
      });
      expect(resRegularJunior.rate).toBe(LEGACY_FALLBACK_RATES.regular.junior); // 40
      expect(resRegularJunior.source).toBe('legacy_fallback');

      // Scoliosis fallback
      const resScoliosis = resolveDoctorRate({
        programId: 'scoliosis',
        catalog: [],
      });
      expect(resScoliosis.rate).toBe(LEGACY_FALLBACK_RATES.scoliosis); // 80
      expect(resScoliosis.source).toBe('legacy_fallback');

      // Hemiplegia fallback
      const resHemi = resolveDoctorRate({
        programId: 'hemiplegia',
        catalog: [],
      });
      expect(resHemi.rate).toBe(LEGACY_FALLBACK_RATES.hemiplegia); // 60
      expect(resHemi.source).toBe('legacy_fallback');

      // Quadriplegia fallback
      const resQuad = resolveDoctorRate({
        programId: 'quadriplegia',
        catalog: [],
      });
      expect(resQuad.rate).toBe(LEGACY_FALLBACK_RATES.quadriplegia); // 60
      expect(resQuad.source).toBe('legacy_fallback');

      // Unknown program fallback
      const resUnknown = resolveDoctorRate({
        programId: 'unknown_neurology_custom',
        catalog: [],
      });
      expect(resUnknown.rate).toBe(LEGACY_FALLBACK_RATES.defaultFallback); // 40
      expect(resUnknown.source).toBe('legacy_fallback');
    });
  });

  describe('4. Patient Program Price Resolution', () => {
    const scoliosisProgram: TherapeuticProgram = {
      id: 'scoliosis',
      name: 'الجنف',
      defaultPatientPrice: 200,
      juniorDoctorRate: 60,
      seniorDoctorRate: 80,
      isActive: true,
    };

    it('cash sessions auto-fill program.defaultPatientPrice when price > 0', () => {
      const price = resolvePatientProgramPrice(scoliosisProgram, 'cash', 0);
      expect(price).toBe(200);
    });

    it('preserves existing manual amount if defaultPatientPrice is 0 (regular sessions)', () => {
      const regularProg: TherapeuticProgram = {
        id: 'regular',
        name: 'جلسة عادية',
        defaultPatientPrice: 0,
        juniorDoctorRate: 40,
        seniorDoctorRate: 50,
        isActive: true,
      };
      const price = resolvePatientProgramPrice(regularProg, 'cash', 120);
      expect(price).toBe(120);
    });

    it('insurance sessions preserve existing copay amount without overwriting with full catalog price', () => {
      const price = resolvePatientProgramPrice(scoliosisProgram, 'insurance', 30);
      expect(price).toBe(30);
    });

    it('returns existingAmount when program is null or undefined', () => {
      expect(resolvePatientProgramPrice(null, 'cash', 100)).toBe(100);
      expect(resolvePatientProgramPrice(undefined, 'cash', 150)).toBe(150);
    });
  });

  describe('5. Program Resolver Cascade for Clinical Sessions', () => {
    it('1. Session pricing type takes highest priority', () => {
      const res = resolveSessionProgram({
        session: {
          sessionPricingType: 'scoliosis',
          programType: 'hemiplegia',
        },
        patient: {
          clinicalProgram: 'quadriplegia',
          affectedArea: 'hemiplegia stroke',
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('scoliosis');
      expect(res.source).toBe('session_pricing_type');
    });

    it('2. Session programType takes second priority', () => {
      const res = resolveSessionProgram({
        session: {
          programType: 'sports',
        },
        patient: {
          clinicalProgram: 'quadriplegia',
          clinicalSheet: { diagnosis: 'scoliosis spine' },
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('sports');
      expect(res.source).toBe('session_program_type');
    });

    it('3. Patient assigned clinical program takes third priority', () => {
      const res = resolveSessionProgram({
        session: {},
        patient: {
          clinicalProgram: 'sports',
          clinicalSheet: { diagnosis: 'scoliosis spine' },
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('sports');
      expect(res.source).toBe('patient_program_type');
    });

    it('4. Diagnostic keyword scan detects scoliosis', () => {
      const res = resolveSessionProgram({
        patient: {
          clinicalSheet: { diagnosis: 'حالة اعوجاج بالعمود الفقري' },
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('scoliosis');
      expect(res.source).toBe('diagnosis_keyword');
    });

    it('4. Diagnostic keyword scan detects hemiplegia', () => {
      const res = resolveSessionProgram({
        patient: {
          affectedArea: 'تأهيل عصبي جلطة شلل نصفي',
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('hemiplegia');
      expect(res.source).toBe('diagnosis_keyword');
    });

    it('4. Diagnostic keyword scan detects quadriplegia / pediatric', () => {
      const res = resolveSessionProgram({
        patient: {
          clinicalSheet: { diagnosis: 'شلل رباعي أطفال ضمور' },
        },
        catalog: sampleCatalog,
      });

      expect(res.programId).toBe('quadriplegia');
      expect(res.source).toBe('diagnosis_keyword');
    });

    it('5. Special session flag classifies session as special when no other program applies', () => {
      const res = resolveSessionProgram({
        session: {
          isSpecial: true,
        },
      });

      expect(res.programId).toBe('special');
      expect(res.source).toBe('special_session');
    });

    it('6. Ultimate fallback to protected built-in regular', () => {
      const res = resolveSessionProgram({
        session: {},
        patient: {
          clinicalSheet: { diagnosis: 'ألم أسفل الظهر عادي' },
        },
      });

      expect(res.programId).toBe('regular');
      expect(res.source).toBe('regular_fallback');
    });

    it('normalizes legacy Arabic aliases (e.g. اعوجاج -> scoliosis, أطفال -> quadriplegia)', () => {
      const res1 = resolveSessionProgram({
        session: { programType: 'اعوجاج' },
        catalog: sampleCatalog,
      });
      expect(res1.programId).toBe('scoliosis');

      const res2 = resolveSessionProgram({
        session: { programType: 'أطفال' },
        catalog: sampleCatalog,
      });
      expect(res2.programId).toBe('quadriplegia');
    });
  });

  describe('6. Separation of Concerns & Clean Decoupling', () => {
    it('programResolver does not compute rates, monetary values, or financial transactions', () => {
      const res = resolveSessionProgram({
        session: { programType: 'sports' },
        catalog: sampleCatalog,
      });
      expect(res).not.toHaveProperty('rate');
      expect(res).not.toHaveProperty('price');
      expect(res).not.toHaveProperty('amount');
    });

    it('rateEngine does not parse diagnosis text or classify sessions', () => {
      const res = resolveDoctorRate({
        programId: 'sports',
        doctorConfig: { seniorityLevel: 'junior' },
        catalog: sampleCatalog,
      });
      expect(res).toHaveProperty('rate');
      expect(res).toHaveProperty('source');
      expect(res).toHaveProperty('programId');
      expect(res).toHaveProperty('seniorityLevel');
    });
  });
});
