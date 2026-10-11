/**
 * Seniority levels in ASCPT 2.0.
 * Strictly limited to 'junior' and 'senior' as verified from production codebase.
 */
export type DoctorSeniorityLevel = 'junior' | 'senior';

/**
 * Operational scheduling configuration for a doctor.
 * IMPORTANT: Scheduling does NOT affect salary (doctor remuneration is strictly piece-rate).
 * Friday is globally excluded from booking operations.
 */
export interface DoctorScheduleConfig {
  shiftLegacy?: 'sat_mon_wed' | 'sun_tue_thu' | 'all';
  workingDays: number[]; // 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 5: Fri (excluded), 6: Sat
  shiftStart: string; // HH:mm format, e.g. "14:00"
  shiftEnd: string; // HH:mm format, e.g. "21:00"
  maxPatientsPerShift?: number;
}

/**
 * Doctor Rate Configuration Contract.
 * Phase 7 configuration boundary consumed by future Phase 8 (Pricing) and Phase 9 (Finance).
 *
 * Rate precedence hierarchy:
 * 1. customProgramRates[programId]
 * 2. legacy flat program fields
 * 3. catalog seniority rate
 * 4. hardcoded legacy fallback
 */
export interface DoctorRateConfig {
  seniorityLevel: DoctorSeniorityLevel;
  canExamine: boolean;
  examinationRate: number;
  customProgramRates: Record<string, number>;
  // Isolated legacy flat rate fields for backward compatibility
  legacyRates: {
    regularSessionRate: number;
    scoliosisRate: number;
    hemiplegiaRate: number;
    quadriplegiaRate: number;
    pediatricRate: number;
    specialSessionRate: number;
  };
}

/**
 * Dedicated Doctor Profile aggregating identity, schedule, and rates.
 */
export interface DoctorProfile {
  uid: string;
  name: string;
  email: string;
  active: boolean;
  schedule: DoctorScheduleConfig;
  rateConfig: DoctorRateConfig;
}

export interface UpdateDoctorConfigInput {
  targetUid: string;
  name?: string;
  schedule?: Partial<DoctorScheduleConfig>;
  rateConfig?: {
    seniorityLevel?: DoctorSeniorityLevel;
    canExamine?: boolean;
    examinationRate?: number;
    customProgramRates?: Record<string, number>;
    legacyRates?: Partial<DoctorRateConfig['legacyRates']>;
  };
}
