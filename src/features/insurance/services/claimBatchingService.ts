import { ClaimPatientItem } from '../types/insuranceClaimTypes';
import {
  runInTransaction,
  queryDocuments,
  where,
  orderBy,
  limit,
} from '@/shared/lib/firebase/firestoreAdapter';
import { AppError } from '@/shared/lib/errors';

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
  if (isNaN(date.getTime())) {
    throw new AppError({
      category: 'validation',
      code: 'invalid-claim-date',
      message: 'تاريخ المطالبة غير صالح لتوليد كود المطالبة.',
    });
  }

  if (
    typeof sequence !== 'number' ||
    !Number.isFinite(sequence) ||
    sequence < 1 ||
    Math.floor(sequence) !== sequence
  ) {
    throw new AppError({
      category: 'validation',
      code: 'invalid-claim-sequence',
      message: 'رقم تسلسل المطالبة يجب أن يكون عدداً صحيحاً موجباً.',
    });
  }

  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  // Deterministic capacity formatting: 2 digits for 1-99, extended digits for >= 100
  const seq = sequence < 100 ? String(sequence).padStart(2, '0') : String(sequence);
  return `CLM-${yy}${mm}-${seq}`;
}

/**
 * Calculates item totals for a single patient in a claim batch.
 * Fails closed on any invalid, negative, or non-finite numeric input.
 */
export function calculatePatientItemTotals(
  sessionCount: number,
  sessionRate: number,
  evalFee: number = 0
): { sessionsCost: number; total: number } {
  if (
    typeof sessionCount !== 'number' ||
    !Number.isFinite(sessionCount) ||
    sessionCount < 0 ||
    Math.floor(sessionCount) !== sessionCount ||
    typeof sessionRate !== 'number' ||
    !Number.isFinite(sessionRate) ||
    sessionRate < 0 ||
    typeof evalFee !== 'number' ||
    !Number.isFinite(evalFee) ||
    evalFee < 0
  ) {
    throw new AppError({
      category: 'validation',
      code: 'invalid-claim-financial-value',
      message: 'بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة أو تحتوي على قيم مشوهة.',
    });
  }

  const sessionsCost = Math.round(sessionCount * sessionRate * 100) / 100;
  const total = Math.round((sessionsCost + evalFee) * 100) / 100;

  return { sessionsCost, total };
}

/**
 * Calculates aggregate totals for an entire claim from its patient items.
 * Fails closed if any patient item contains corrupt or invalid numeric values.
 */
export function calculateClaimTotals(patients: ClaimPatientItem[]): {
  totalPatients: number;
  totalSessions: number;
  totalAmount: number;
} {
  if (!Array.isArray(patients)) {
    throw new AppError({
      category: 'validation',
      code: 'invalid-claim-financial-value',
      message: 'قائمة بيانات المرضى في المطالبة غير صالحة.',
    });
  }

  const totalPatients = patients.length;
  let totalSessions = 0;
  let totalAmount = 0;

  for (const patient of patients) {
    if (
      typeof patient.sessionCount !== 'number' ||
      !Number.isFinite(patient.sessionCount) ||
      patient.sessionCount < 0 ||
      Math.floor(patient.sessionCount) !== patient.sessionCount ||
      typeof patient.total !== 'number' ||
      !Number.isFinite(patient.total) ||
      patient.total < 0
    ) {
      throw new AppError({
        category: 'validation',
        code: 'invalid-claim-financial-value',
        message: 'بيانات المرضى في المطالبة تحتوي على قيم مالية تالفة أو غير صالحة.',
      });
    }
    totalSessions += patient.sessionCount;
    totalAmount += patient.total;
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
 * Fails closed if baseline discovery or counter document is corrupt.
 */
export async function allocateNextClaimCode(claimDate: string): Promise<{
  claimCode: string;
  sequence: number;
}> {
  const date = new Date(claimDate);
  if (isNaN(date.getTime())) {
    throw new AppError({
      category: 'validation',
      code: 'invalid-claim-date',
      message: 'تاريخ المطالبة غير صالح.',
    });
  }

  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const monthKey = `${yy}${mm}`;
  const counterId = `claims_counter_${monthKey}`;
  const prefix = `CLM-${monthKey}-`;

  const discoverBaseline = async (): Promise<number> => {
    try {
      const existingClaims = await queryDocuments<{ claimCode: string }>(CLAIMS_COLLECTION, [
        where('claimCode', '>=', prefix),
        where('claimCode', '<=', `${prefix}\uf8ff`),
        orderBy('claimCode', 'desc'),
        limit(50),
      ]);

      let maxSeq = 0;
      for (const c of existingClaims) {
        if (c.claimCode && c.claimCode.startsWith(prefix)) {
          const suffix = c.claimCode.substring(prefix.length);
          const parsedSeq = parseInt(suffix, 10);
          if (!isNaN(parsedSeq) && parsedSeq > maxSeq) {
            maxSeq = parsedSeq;
          }
        }
      }
      return maxSeq;
    } catch (err) {
      // Never silently swallow or proceed with 0 when baseline read fails!
      throw new AppError({
        category: 'unknown',
        code: 'claim-counter-baseline-failed',
        message: 'فشل في استكشاف الأساس المرجعي لعداد المطالبات لشهر المطالبة.',
        originalError: err,
      });
    }
  };

  const nextSequence = await runInTransaction(async (trx) => {
    const doc = await trx.get<{ currentSequence?: number; monthKey?: string }>(META_COLLECTION, counterId);
    let current = 0;

    if (doc) {
      if (
        typeof doc.currentSequence !== 'number' ||
        !Number.isFinite(doc.currentSequence) ||
        doc.currentSequence < 0 ||
        Math.floor(doc.currentSequence) !== doc.currentSequence
      ) {
        throw new AppError({
          category: 'validation',
          code: 'malformed-claim-counter',
          message: 'وثيقة عداد المطالبات تالفة أو تحتوي على قيمة تسلسل غير صالحة.',
        });
      }
      current = doc.currentSequence;
    } else {
      current = await discoverBaseline();
    }

    const next = current + 1;
    trx.set(META_COLLECTION, counterId, {
      currentSequence: next,
      monthKey,
      updatedAt: new Date().toISOString(),
    });

    return next;
  });

  const claimCode = generateClaimCode(claimDate, nextSequence);
  return { claimCode, sequence: nextSequence };
}
