import { ClaimStatus, InsuranceClaim } from '../types/insuranceClaimTypes';
import { InsuranceSettlement } from '../types/insuranceSettlementTypes';

/**
 * Valid transitions graph for insurance claim lifecycles.
 */
const LEGAL_TRANSITIONS: Record<ClaimStatus, readonly ClaimStatus[]> = {
  draft: ['submitted', 'voided'],
  submitted: ['approved', 'rejected', 'partially_settled', 'settled', 'voided'],
  approved: ['partially_settled', 'settled', 'rejected', 'voided'],
  partially_settled: ['settled', 'voided'],
  rejected: ['submitted', 'voided'],
  settled: ['voided'],
  voided: [],
};

/**
 * Checks whether transitioning from `fromStatus` to `toStatus` is permitted.
 */
export function isLegalClaimTransition(fromStatus: ClaimStatus, toStatus: ClaimStatus): boolean {
  if (fromStatus === toStatus) return true;
  const allowed = LEGAL_TRANSITIONS[fromStatus];
  return Boolean(allowed && allowed.includes(toStatus));
}

/**
 * Asserts that transitioning from `fromStatus` to `toStatus` is permitted, throwing an error otherwise.
 */
export function assertLegalClaimTransition(fromStatus: ClaimStatus, toStatus: ClaimStatus): void {
  if (!isLegalClaimTransition(fromStatus, toStatus)) {
    throw new Error(
      `غير مسموح بنقل حالة المطالبة من "${fromStatus}" إلى "${toStatus}". الانتقال غير صالح قانونياً.`
    );
  }
}

/**
 * Validates whether a new settlement can be applied to a given claim.
 */
export function validateSettlementAgainstClaim(
  claim: InsuranceClaim,
  settlementGross: number,
  deductions: number
): { valid: boolean; error?: string } {
  if (claim.status === 'voided') {
    return { valid: false, error: 'لا يمكن تسجيل تحصيل على مطالبة ملغاة (Voided).' };
  }
  if (claim.status === 'rejected') {
    return { valid: false, error: 'لا يمكن تسجيل تحصيل على مطالبة مرفوضة من شركة التأمين.' };
  }
  if (claim.status === 'draft') {
    return { valid: false, error: 'لا يمكن تحصيل مطالبة ما زالت مسودة ولم تُعتمد وتُرسل للشركة.' };
  }

  const remaining = Math.round((claim.remainingAmount ?? (claim.totalAmount - (claim.settledAmount + claim.deductions))) * 100) / 100;
  
  if (remaining <= 0) {
    return { valid: false, error: 'المطالبة مسددة بالكامل بالفعل (Remaining = 0).' };
  }

  // A settlement's gross cleared amount shouldn't exceed the remaining un-settled balance by more than rounding precision
  const safeGross = Math.round(Number(settlementGross) * 100) / 100;
  if (safeGross > remaining + 0.05) {
    return {
      valid: false,
      error: `مبلغ التحصيل المطلوب (${safeGross}) يتجاوز الرصيد المتبقي من المطالبة (${remaining}).`,
    };
  }

  if (deductions > safeGross) {
    return { valid: false, error: 'قيمة الخصومات لا يمكن أن تتجاوز مبلغ التحصيل.' };
  }

  return { valid: true };
}

/**
 * Reconciles a claim's financial balance and status based on its active posted settlements.
 */
export function reconcileClaimSettlements(
  claim: InsuranceClaim,
  activeSettlements: InsuranceSettlement[]
): {
  settledAmount: number;
  deductions: number;
  remainingAmount: number;
  status: ClaimStatus;
  settledDate?: string;
  settlementIds: string[];
} {
  const posted = activeSettlements.filter((s) => s.status === 'posted');

  let settledAmount = 0;
  let deductions = 0;
  let latestDate: string | undefined = undefined;
  const settlementIds: string[] = [];

  for (const s of posted) {
    settledAmount += s.netAmount || 0;
    deductions += s.deductions || 0;
    settlementIds.push(s.id);
    if (!latestDate || s.settlementDate > latestDate) {
      latestDate = s.settlementDate;
    }
  }

  settledAmount = Math.round(settledAmount * 100) / 100;
  deductions = Math.round(deductions * 100) / 100;

  const totalAccounted = Math.round((settledAmount + deductions) * 100) / 100;
  const remainingAmount = Math.max(0, Math.round((claim.totalAmount - totalAccounted) * 100) / 100);

  // If claim is voided, preserve voided status
  if (claim.status === 'voided') {
    return {
      settledAmount,
      deductions,
      remainingAmount,
      status: 'voided',
      settledDate: latestDate,
      settlementIds,
    };
  }

  let resultingStatus: ClaimStatus = claim.status;

  if (remainingAmount <= 0.001 && totalAccounted > 0) {
    resultingStatus = 'settled';
  } else if (totalAccounted > 0 && remainingAmount > 0.001) {
    resultingStatus = 'partially_settled';
  } else {
    // If all settlements were voided or 0
    if (claim.status === 'settled' || claim.status === 'partially_settled') {
      resultingStatus = 'approved';
    }
  }

  return {
    settledAmount,
    deductions,
    remainingAmount,
    status: resultingStatus,
    settledDate: latestDate,
    settlementIds,
  };
}
