import { ClaimPatientItem } from '../types/insuranceClaimTypes';

/**
 * Generates canonical ASCPT insurance claim code: CLM-YYMM-XX
 *
 * @param dateStr ISO date or YYYY-MM-DD
 * @param sequence 1-based sequence number for the month/cohort
 */
export function generateClaimCode(dateStr: string, sequence: number): string {
  const date = new Date(dateStr);
  const validDate = isNaN(date.getTime()) ? new Date() : date;
  const yy = String(validDate.getFullYear()).slice(-2);
  const mm = String(validDate.getMonth() + 1).padStart(2, '0');
  const seq = Math.max(1, Math.floor(sequence)).toString().padStart(2, '0');
  return `CLM-${yy}${mm}-${seq}`;
}

/**
 * Calculates item totals for a single patient in a claim batch.
 */
export function calculatePatientItemTotals(
  sessionCount: number,
  sessionRate: number,
  evalFee: number = 0
): { sessionsCost: number; total: number } {
  const safeSessionCount = Math.max(0, Math.floor(sessionCount || 0));
  const safeSessionRate = Math.max(0, Number(sessionRate) || 0);
  const safeEvalFee = Math.max(0, Number(evalFee) || 0);

  const sessionsCost = Math.round(safeSessionCount * safeSessionRate * 100) / 100;
  const total = Math.round((sessionsCost + safeEvalFee) * 100) / 100;

  return { sessionsCost, total };
}

/**
 * Calculates aggregate totals for an entire claim from its patient items.
 */
export function calculateClaimTotals(patients: ClaimPatientItem[]): {
  totalPatients: number;
  totalSessions: number;
  totalAmount: number;
} {
  const totalPatients = patients.length;
  let totalSessions = 0;
  let totalAmount = 0;

  for (const patient of patients) {
    totalSessions += patient.sessionCount || 0;
    totalAmount += patient.total || 0;
  }

  return {
    totalPatients,
    totalSessions,
    totalAmount: Math.round(totalAmount * 100) / 100,
  };
}
