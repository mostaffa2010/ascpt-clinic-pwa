import { ClaimStatus, InsuranceClaim } from '../types/insuranceClaimTypes';
import { InsuranceSettlement } from '../types/insuranceSettlementTypes';
import { AppError } from '@/shared/lib/errors';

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

  if (
    typeof settlementGross !== 'number' ||
    !Number.isFinite(settlementGross) ||
    settlementGross <= 0 ||
    typeof deductions !== 'number' ||
    !Number.isFinite(deductions) ||
    deductions < 0
  ) {
    return {
      valid: false,
      error: 'قيم التحصيل أو الخصم غير صالحة أو تحتوي على أرقام سالبة أو غير محددة.',
    };
  }

  const remaining = Math.round(claim.remainingAmount * 100) / 100;
  
  if (remaining <= 0) {
    return { valid: false, error: 'المطالبة مسددة بالكامل بالفعل (Remaining = 0).' };
  }

  // A settlement's gross cleared amount shouldn't exceed the remaining un-settled balance by more than rounding precision
  const safeGross = Math.round(settlementGross * 100) / 100;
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
 * Applies one settlement delta to an authoritative claim balance.
 * The parent claim is the concurrency anchor for settlement transactions.
 */
export function applySettlementDeltaToClaim(
  claim: InsuranceClaim,
  settlement: InsuranceSettlement,
  direction: 'add' | 'remove'
): {
  settledAmount: number;
  deductions: number;
  remainingAmount: number;
  status: ClaimStatus;
  settledDate?: string;
  settlementIds: string[];
} {
  if (
    typeof settlement.netAmount !== 'number' ||
    !Number.isFinite(settlement.netAmount) ||
    settlement.netAmount < 0 ||
    typeof settlement.deductions !== 'number' ||
    !Number.isFinite(settlement.deductions) ||
    settlement.deductions < 0
  ) {
    throw new AppError({
      category: 'validation',
      code: 'malformed-insurance-settlement',
      message: `سند التحصيل ${settlement.id} يحتوي على قيم مالية مشوهة أو غير صالحة.`,
    });
  }

  const multiplier = direction === 'add' ? 1 : -1;
  const settledAmount = Math.round((claim.settledAmount + multiplier * settlement.netAmount) * 100) / 100;
  const deductions = Math.round((claim.deductions + multiplier * settlement.deductions) * 100) / 100;

  if (settledAmount < 0 || deductions < 0) {
    throw new AppError({
      category: 'conflict',
      code: 'claim-settlement-balance-underflow',
      message: 'لا يمكن تطبيق حركة التسوية لأن رصيد المطالبة الحالي لا يتوافق مع سجل التحصيلات.',
    });
  }

  const totalAccounted = Math.round((settledAmount + deductions) * 100) / 100;
  const remainingAmount = Math.max(0, Math.round((claim.totalAmount - totalAccounted) * 100) / 100);
  const currentIds = Array.isArray(claim.settlementIds) ? claim.settlementIds : [];
  const settlementIds = direction === 'add'
    ? Array.from(new Set([...currentIds, settlement.id]))
    : currentIds.filter((id) => id !== settlement.id);

  let status: ClaimStatus = claim.status;
  if (claim.status !== 'voided') {
    if (remainingAmount <= 0.001 && totalAccounted > 0) status = 'settled';
    else if (totalAccounted > 0) status = 'partially_settled';
    else if (claim.status === 'settled' || claim.status === 'partially_settled') status = 'approved';
  }

  return {
    settledAmount,
    deductions,
    remainingAmount,
    status,
    settledDate: direction === 'add' ? settlement.settlementDate : claim.settledDate,
    settlementIds,
  };
}

/**
 * Reconciles a claim's financial balance and status based on its active posted settlements.
 * Fails closed on any malformed or non-finite financial settlement value.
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
    if (
      typeof s.netAmount !== 'number' ||
      !Number.isFinite(s.netAmount) ||
      s.netAmount < 0 ||
      typeof s.deductions !== 'number' ||
      !Number.isFinite(s.deductions) ||
      s.deductions < 0
    ) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-insurance-settlement',
        message: `سند التحصيل ${s.id} يحتوي على قيم مالية مشوهة أو غير صالحة.`,
      });
    }

    settledAmount += s.netAmount;
    deductions += s.deductions;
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
