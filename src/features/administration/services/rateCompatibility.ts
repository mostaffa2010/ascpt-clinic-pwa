import type {
  DoctorRateConfig,
  DoctorScheduleConfig,
  DoctorSeniorityLevel,
  UpdateDoctorConfigInput,
} from '../types/doctorTypes';

/**
 * Isolates legacy rate and shift conversions from the canonical domain model.
 * Preserves historical business compatibility while isolating technical debt.
 */

export function normalizeSeniorityLevel(val: unknown): DoctorSeniorityLevel {
  if (val === 'senior' || val === 'consultant') {
    return 'senior';
  }
  return 'junior';
}

export function extractDoctorRateConfig(data: Record<string, unknown>): DoctorRateConfig {
  const seniority = normalizeSeniorityLevel(data.seniorityLevel);
  const canExamine = Boolean(data.canExamine);
  const examinationRate = Math.max(0, Number(data.examinationRate) || 0);

  const customProgramRates: Record<string, number> = {};
  if (data.customProgramRates && typeof data.customProgramRates === 'object') {
    for (const [key, val] of Object.entries(data.customProgramRates as Record<string, unknown>)) {
      if (typeof val === 'number' && val >= 0) {
        customProgramRates[key] = val;
      }
    }
  }

  // Extract legacy flat fields
  const regRate = Math.max(0, Number(data.regularSessionRate) || 0);
  const scolRate = Math.max(0, Number(data.scoliosisRate) || 0);
  const hemiRate = Math.max(0, Number(data.hemiplegiaRate) || 0);
  const quadRate = Math.max(0, Number(data.quadriplegiaRate ?? data.pediatricRate) || 0);
  const pedRate = Math.max(0, Number(data.pediatricRate ?? data.quadriplegiaRate) || 0);
  const specRate = Math.max(0, Number(data.specialSessionRate) || 0);

  return {
    seniorityLevel: seniority,
    canExamine,
    examinationRate,
    customProgramRates,
    legacyRates: {
      regularSessionRate: regRate,
      scoliosisRate: scolRate,
      hemiplegiaRate: hemiRate,
      quadriplegiaRate: quadRate,
      pediatricRate: pedRate,
      specialSessionRate: specRate,
    },
  };
}

export function mapShiftToWorkingDays(shift: string | undefined): number[] {
  // 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 5: Fri (excluded), 6: Sat
  switch (shift) {
    case 'sat_mon_wed':
      return [6, 1, 3];
    case 'sun_tue_thu':
      return [0, 2, 4];
    case 'all':
    default:
      return [0, 1, 2, 3, 4, 6]; // Friday 5 is strictly excluded
  }
}

export function extractDoctorScheduleConfig(data: Record<string, unknown>): DoctorScheduleConfig {
  const rawShift = typeof data.shift === 'string' ? data.shift : undefined;
  const legacyShift = (rawShift === 'sat_mon_wed' || rawShift === 'sun_tue_thu' || rawShift === 'all')
    ? rawShift
    : 'all';

  const workingDays = Array.isArray(data.workingDays)
    ? (data.workingDays as number[]).filter((d) => d >= 0 && d <= 6 && d !== 5) // ensure Friday excluded
    : mapShiftToWorkingDays(legacyShift);

  return {
    shiftLegacy: legacyShift,
    workingDays,
    shiftStart: typeof data.shiftStart === 'string' ? data.shiftStart : '14:00',
    shiftEnd: typeof data.shiftEnd === 'string' ? data.shiftEnd : '21:00',
    maxPatientsPerShift: typeof data.maxPatientsPerShift === 'number' ? data.maxPatientsPerShift : undefined,
  };
}

/**
 * Builds the Firestore update payload ensuring BOTH canonical structures
 * and legacy flat fields are maintained for backward compatibility.
 */
export function buildDoctorFirestoreUpdates(input: UpdateDoctorConfigInput): Record<string, unknown> {
  const updates: Record<string, unknown> = {};

  if (input.name) {
    updates.name = input.name.trim();
  }

  if (input.schedule) {
    if (input.schedule.shiftLegacy) {
      updates.shift = input.schedule.shiftLegacy;
      updates.workingDays = mapShiftToWorkingDays(input.schedule.shiftLegacy);
    } else if (input.schedule.workingDays) {
      updates.workingDays = input.schedule.workingDays.filter((d) => d !== 5);
    }
    if (input.schedule.shiftStart) updates.shiftStart = input.schedule.shiftStart;
    if (input.schedule.shiftEnd) updates.shiftEnd = input.schedule.shiftEnd;
    if (input.schedule.maxPatientsPerShift !== undefined) {
      updates.maxPatientsPerShift = input.schedule.maxPatientsPerShift;
    }
  }

  if (input.rateConfig) {
    if (input.rateConfig.seniorityLevel) {
      updates.seniorityLevel = input.rateConfig.seniorityLevel;
    }
    if (input.rateConfig.canExamine !== undefined) {
      updates.canExamine = input.rateConfig.canExamine;
    }
    if (input.rateConfig.examinationRate !== undefined) {
      updates.examinationRate = input.rateConfig.examinationRate;
    }
    if (input.rateConfig.customProgramRates !== undefined) {
      updates.customProgramRates = input.rateConfig.customProgramRates;
    }
    if (input.rateConfig.legacyRates) {
      const lr = input.rateConfig.legacyRates;
      if (lr.regularSessionRate !== undefined) updates.regularSessionRate = lr.regularSessionRate;
      if (lr.scoliosisRate !== undefined) updates.scoliosisRate = lr.scoliosisRate;
      if (lr.hemiplegiaRate !== undefined) updates.hemiplegiaRate = lr.hemiplegiaRate;
      if (lr.quadriplegiaRate !== undefined) {
        updates.quadriplegiaRate = lr.quadriplegiaRate;
        updates.pediatricRate = lr.quadriplegiaRate;
      }
      if (lr.specialSessionRate !== undefined) updates.specialSessionRate = lr.specialSessionRate;
    }
  }

  return updates;
}
