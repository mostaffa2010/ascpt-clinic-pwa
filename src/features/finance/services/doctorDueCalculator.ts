import type {
  DoctorDueSnapshot,
} from '../types/financeTypes';
import type { DoctorRateConfig } from '@/features/administration/types/doctorTypes';
import type { TherapeuticProgram } from '@/features/programs/types/programTypes';
import type { ClinicalEntryType } from '@/features/clinical/types/clinicalSessionTypes';
import { resolveDoctorRate } from '@/features/programs/services/rateEngine';
import { BUILT_IN_REGULAR_PROGRAM } from '@/features/programs/services/fallbackRates';

export interface CalculateDoctorDueInput {
  session: {
    entryType?: ClinicalEntryType;
    bodyPartsCount?: number;
    programId?: string;
    programType?: string;
    isSpecial?: boolean;
  };
  doctor: {
    id: string;
    name: string;
    rateConfig?: {
      seniorityLevel?: 'junior' | 'senior';
      canExamine?: boolean;
      examinationRate?: number;
      customProgramRates?: Record<string, number>;
      legacyRates?: Partial<DoctorRateConfig['legacyRates']>;
    };
  };
  catalog?: TherapeuticProgram[];
  capturedAt?: string;
}

/**
 * Pure Doctor Due Calculator.
 * Freezes the calculated compensation into an immutable DoctorDueSnapshot.
 *
 * Rules:
 * - Examination: doctor due = examinationRate (flat per entry)
 * - Treatment session: doctor due = resolvedRate * max(bodyPartsCount, 1)
 * - Special session: uses special rate cascade * max(bodyPartsCount, 1)
 *
 * Uses the canonical Phase 8 Rate Engine for rate resolution.
 */
export function calculateDoctorDue(input: CalculateDoctorDueInput): DoctorDueSnapshot {
  const { session, doctor, catalog } = input;
  const entryType: ClinicalEntryType = session.entryType || 'session';
  const seniority = doctor.rateConfig?.seniorityLevel === 'senior' ? 'senior' : 'junior';
  const now = input.capturedAt || new Date().toISOString();

  // 1. Examination entry type
  if (entryType === 'examination') {
    const examRate = Number(doctor.rateConfig?.examinationRate) || 0;
    return {
      doctorId: doctor.id,
      doctorName: doctor.name,
      seniorityLevel: seniority,
      rateSource: doctor.rateConfig?.examinationRate ? 'custom_program_rate' : 'legacy_fallback',
      programId: 'examination',
      programName: 'كشف أولي وفحص طبيعي',
      baseRate: examRate,
      bodyPartsCount: 1,
      calculatedDue: examRate,
      entryType: 'examination',
      examinationRate: examRate,
      capturedAt: now,
    };
  }

  // 2. Treatment Session / Home Visit
  const requestedProgramId = (
    session.programId ||
    session.programType ||
    (session.isSpecial ? 'special' : 'regular')
  ).trim();

  const resolvedRate = resolveDoctorRate({
    programId: requestedProgramId,
    doctorId: doctor.id,
    doctorConfig: doctor.rateConfig,
    catalog: catalog || [BUILT_IN_REGULAR_PROGRAM],
  });

  const bodyParts = Math.max(Number(session.bodyPartsCount) || 1, 1);
  const calculatedDue = resolvedRate.rate * bodyParts;

  // Resolve program display name
  const effectiveCatalog = catalog || [BUILT_IN_REGULAR_PROGRAM];
  const matchedProgram = effectiveCatalog.find(
    (p) => p.id.toLowerCase() === resolvedRate.programId.toLowerCase()
  );
  const programName = matchedProgram
    ? matchedProgram.name
    : resolvedRate.programId === 'regular'
      ? BUILT_IN_REGULAR_PROGRAM.name
      : resolvedRate.programId;

  return {
    doctorId: doctor.id,
    doctorName: doctor.name,
    seniorityLevel: seniority,
    rateSource: resolvedRate.source,
    programId: resolvedRate.programId,
    programName,
    baseRate: resolvedRate.rate,
    bodyPartsCount: bodyParts,
    calculatedDue,
    entryType,
    capturedAt: now,
  };
}
