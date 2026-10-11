import type { TherapeuticProgram } from '../types/programTypes';

/**
 * Baseline built-in "regular" program.
 * Protected by architectural invariant: cannot be deleted or deactivated.
 * Serves as the ultimate fallback baseline for all sessions without specific program classification.
 */
export const BUILT_IN_REGULAR_PROGRAM: TherapeuticProgram = {
  id: 'regular',
  name: 'تأهيل عام / عظام',
  shortName: 'عظام',
  defaultPatientPrice: 0,
  juniorDoctorRate: 40,
  seniorDoctorRate: 50,
  defaultDoctorRate: 40,
  isActive: true,
  isBuiltIn: true,
  order: 1,
  description: 'البرنامج العلاجي العام الأساسي للمركز (علاج طبيعي وتأهيل حركي وعظام).',
};

/**
 * Hardcoded legacy fallback rates from CLINIC_CONFIG / production legacy codebase.
 * Isolated here as technical debt compatibility boundary.
 * These constants are applied ONLY as the 4th-tier ultimate fallback if doctor profile
 * and catalog rates are missing or zero.
 */
export const LEGACY_FALLBACK_RATES = {
  regular: {
    junior: 40,
    senior: 50,
  },
  scoliosis: 80,
  hemiplegia: 60,
  quadriplegia: 60,
  pediatric: 60,
  special: 0,
  defaultFallback: 40,
} as const;
