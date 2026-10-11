import type {
  TherapeuticProgram,
  ResolvedDoctorRate,
} from '../types/programTypes';
import type { DoctorRateConfig, DoctorSeniorityLevel } from '@/features/administration/types/doctorTypes';
import { BUILT_IN_REGULAR_PROGRAM, LEGACY_FALLBACK_RATES } from './fallbackRates';

export interface ResolveDoctorRateInput {
  programId?: string;
  doctorConfig?: {
    seniorityLevel?: DoctorSeniorityLevel;
    customProgramRates?: Record<string, number>;
    legacyRates?: Partial<DoctorRateConfig['legacyRates']>;
    canExamine?: boolean;
    examinationRate?: number;
  };
  doctorId?: string;
  catalog?: TherapeuticProgram[];
}

/**
 * Pure Rate Resolution Engine.
 * Implements the verified production 4-tier rate precedence hierarchy:
 * 1. Doctor Custom Program Rate (customProgramRates[programId] > 0)
 * 2. Legacy Flat Doctor Rate Fields (regularSessionRate, scoliosisRate, etc. > 0)
 * 3. Program Catalog Seniority Rate (juniorDoctorRate / seniorDoctorRate from catalog)
 * 4. Hardcoded Legacy Fallback Constants (isolated in fallbackRates.ts)
 */
export function resolveDoctorRate(input: ResolveDoctorRateInput): ResolvedDoctorRate {
  const rawId = (input.programId || 'regular').trim();
  const cleanId = rawId.toLowerCase();
  const seniority: DoctorSeniorityLevel = input.doctorConfig?.seniorityLevel === 'senior' ? 'senior' : 'junior';

  // 1. First Priority: Doctor explicit custom program rate
  if (input.doctorConfig?.customProgramRates) {
    const customMap = input.doctorConfig.customProgramRates;
    const exactOverride = customMap[rawId];
    if (typeof exactOverride === 'number' && exactOverride > 0) {
      return {
        rate: exactOverride,
        source: 'custom_program_rate',
        programId: rawId,
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }

    const cleanOverride = customMap[cleanId];
    if (typeof cleanOverride === 'number' && cleanOverride > 0) {
      return {
        rate: cleanOverride,
        source: 'custom_program_rate',
        programId: cleanId,
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }
  }

  // 2. Second Priority: Legacy flat rate fields on doctor profile
  const legacyRates = input.doctorConfig?.legacyRates;
  if (legacyRates) {
    if (cleanId === 'regular' && typeof legacyRates.regularSessionRate === 'number' && legacyRates.regularSessionRate > 0) {
      return {
        rate: legacyRates.regularSessionRate,
        source: 'legacy_flat_rate',
        programId: 'regular',
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }

    if (cleanId === 'scoliosis' && typeof legacyRates.scoliosisRate === 'number' && legacyRates.scoliosisRate > 0) {
      return {
        rate: legacyRates.scoliosisRate,
        source: 'legacy_flat_rate',
        programId: 'scoliosis',
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }

    if (cleanId === 'hemiplegia' && typeof legacyRates.hemiplegiaRate === 'number' && legacyRates.hemiplegiaRate > 0) {
      return {
        rate: legacyRates.hemiplegiaRate,
        source: 'legacy_flat_rate',
        programId: 'hemiplegia',
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }

    if ((cleanId === 'quadriplegia' || cleanId === 'pediatric')) {
      const quadRate = legacyRates.quadriplegiaRate;
      const pedRate = legacyRates.pediatricRate;
      if (typeof quadRate === 'number' && quadRate > 0) {
        return {
          rate: quadRate,
          source: 'legacy_flat_rate',
          programId: cleanId,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
      if (typeof pedRate === 'number' && pedRate > 0) {
        return {
          rate: pedRate,
          source: 'legacy_flat_rate',
          programId: cleanId,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
    }

    if ((cleanId === 'special' || cleanId === 'custom_special') && typeof legacyRates.specialSessionRate === 'number' && legacyRates.specialSessionRate > 0) {
      return {
        rate: legacyRates.specialSessionRate,
        source: 'legacy_flat_rate',
        programId: cleanId,
        doctorId: input.doctorId,
        seniorityLevel: seniority,
      };
    }
  }

  // 3. Third Priority: Program Catalog Seniority Rate
  const catalog = input.catalog ?? [BUILT_IN_REGULAR_PROGRAM];
  const program = catalog.find(
    (p) => p.id.toLowerCase() === cleanId || (p.shortName && p.shortName.toLowerCase() === cleanId)
  );

  if (program) {
    if (seniority === 'senior') {
      if (program.seniorDoctorRate > 0) {
        return {
          rate: program.seniorDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
      if (program.defaultDoctorRate && program.defaultDoctorRate > 0) {
        return {
          rate: program.defaultDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
      if (program.juniorDoctorRate > 0) {
        return {
          rate: program.juniorDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
    } else {
      // Junior Doctor
      if (program.juniorDoctorRate > 0) {
        return {
          rate: program.juniorDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
      if (program.defaultDoctorRate && program.defaultDoctorRate > 0) {
        return {
          rate: program.defaultDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
      if (program.seniorDoctorRate > 0) {
        return {
          rate: program.seniorDoctorRate,
          source: 'catalog_seniority_rate',
          programId: program.id,
          doctorId: input.doctorId,
          seniorityLevel: seniority,
        };
      }
    }
  }

  // 4. Fourth Priority: Hardcoded Legacy Fallback Constants
  let fallbackRate: number = LEGACY_FALLBACK_RATES.defaultFallback;
  if (cleanId === 'regular') {
    fallbackRate = seniority === 'senior' ? LEGACY_FALLBACK_RATES.regular.senior : LEGACY_FALLBACK_RATES.regular.junior;
  } else if (cleanId === 'scoliosis') {
    fallbackRate = LEGACY_FALLBACK_RATES.scoliosis;
  } else if (cleanId === 'hemiplegia') {
    fallbackRate = LEGACY_FALLBACK_RATES.hemiplegia;
  } else if (cleanId === 'quadriplegia' || cleanId === 'pediatric') {
    fallbackRate = LEGACY_FALLBACK_RATES.quadriplegia;
  } else if (cleanId === 'special' || cleanId === 'custom_special') {
    fallbackRate = legacyRates?.specialSessionRate || LEGACY_FALLBACK_RATES.special;
  }

  return {
    rate: fallbackRate,
    source: 'legacy_fallback',
    programId: cleanId,
    doctorId: input.doctorId,
    seniorityLevel: seniority,
  };
}

/**
 * Resolves the default patient price for a therapeutic program.
 * In production business semantics:
 * - Cash sessions auto-fill program.defaultPatientPrice when > 0.
 * - If defaultPatientPrice is 0 (or program is regular with manual entry), preserves existing manual amount.
 * - Insurance sessions preserve copay amount rather than overwriting with full catalog price.
 */
export function resolvePatientProgramPrice(
  program?: TherapeuticProgram | null,
  payType = 'cash',
  existingAmount = 0
): number {
  if (!program) return existingAmount;

  if (payType === 'cash' && typeof program.defaultPatientPrice === 'number' && program.defaultPatientPrice > 0) {
    return program.defaultPatientPrice;
  }

  return existingAmount;
}
