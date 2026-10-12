import { ClaimPatientItem } from '../types/insuranceClaimTypes';
import {
  runInTransaction,
  queryDocuments,
  where,
  orderBy,
  limit,
} from '@/shared/lib/firebase/firestoreAdapter';

export const META_COLLECTION = 'meta';
const CLAIMS_COLLECTION = 'insurance_claims';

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

/**
 * Atomically allocates the next unique sequential claim code using a scoped
 * Firestore transaction counter under /meta/claims_counter_{YYMM}.
 *
 * Prevents race condition collisions when multiple staff members create claims concurrently.
 */
export async function allocateNextClaimCode(claimDate: string): Promise<{
  claimCode: string;
  sequence: number;
}> {
  const date = new Date(claimDate);
  const validDate = isNaN(date.getTime()) ? new Date() : date;
  const yy = String(validDate.getFullYear()).slice(-2);
  const mm = String(validDate.getMonth() + 1).padStart(2, '0');
  const counterId = `claims_counter_${yy}${mm}`;
  const prefix = `CLM-${yy}${mm}-`;

  // Baseline discovery: check highest existing claim code if counter doesn't exist
  let baselineSeq = 0;
  try {
    const existingMax = await queryDocuments<{ claimCode: string }>(CLAIMS_COLLECTION, [
      where('claimCode', '>=', `${prefix}01`),
      where('claimCode', '<=', `${prefix}99`),
      orderBy('claimCode', 'desc'),
      limit(1),
    ]);

    if (existingMax.length > 0 && existingMax[0]?.claimCode) {
      const seqPart = parseInt(existingMax[0].claimCode.substring(prefix.length), 10);
      if (!isNaN(seqPart) && seqPart > 0) {
        baselineSeq = seqPart;
      }
    }
  } catch {
    // Non-fatal if index not yet provisioned; transaction counter handles progression
  }

  const nextSequence = await runInTransaction(async (trx) => {
    const doc = await trx.get<{ currentSequence?: number }>(META_COLLECTION, counterId);
    let current = 0;
    if (doc && typeof doc.currentSequence === 'number') {
      current = doc.currentSequence;
    } else {
      current = baselineSeq;
    }

    const next = current + 1;
    trx.set(META_COLLECTION, counterId, {
      currentSequence: next,
      monthKey: `${yy}${mm}`,
      updatedAt: new Date().toISOString(),
    });

    return next;
  });

  const claimCode = generateClaimCode(claimDate, nextSequence);
  return { claimCode, sequence: nextSequence };
}
