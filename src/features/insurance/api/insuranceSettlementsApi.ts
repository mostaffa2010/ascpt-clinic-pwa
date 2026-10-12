import {
  getDocument,
  createDocument,
  updateDocument,
  deleteDocument,
  queryDocumentsWithCursor,
  where,
  orderBy,
  limit,
  startAfter,
  type QueryConstraint,
  type DocumentData,
} from '@/shared/lib/firebase/firestoreAdapter';
import { AppError, normalizeError } from '@/shared/lib/errors';
import { recordAuditLog } from '@/features/administration/api/auditLogApi';
import { FinancialTransaction } from '@/features/finance/types/financeTypes';
import { financialTransactionSchema } from '@/features/finance/schemas/financeSchemas';
import {
  InsuranceSettlement,
  RecordInsuranceSettlementInput,
  VoidInsuranceSettlementInput,
  InsuranceSettlementFilters,
} from '../types/insuranceSettlementTypes';
import {
  insuranceSettlementSchema,
  recordInsuranceSettlementInputSchema,
  voidInsuranceSettlementInputSchema,
} from '../schemas/insuranceSettlementSchemas';
import { fetchClaimById, CLAIMS_COLLECTION } from './insuranceClaimsApi';
import {
  validateSettlementAgainstClaim,
  reconcileClaimSettlements,
} from '../services/claimLifecycleEngine';

export const SETTLEMENTS_COLLECTION = 'insurance_settlements';
export const TRANSACTIONS_COLLECTION = 'financial_transactions';

function assertAuthenticatedActor(actor?: { uid: string; name?: string; role?: string }): void {
  if (!actor || !actor.uid || !actor.uid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لتسجيل تحصيلات التأمين.',
    });
  }
}

/**
 * Records an insurance settlement payment, creates a financial transaction,
 * and reconciles the parent claim balance if linked.
 */
export async function recordInsuranceSettlement(
  rawInput: RecordInsuranceSettlementInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceSettlement> {
  try {
    assertAuthenticatedActor(actor);
    const validated = recordInsuranceSettlementInputSchema.parse(rawInput);

    let linkedClaim = null;
    if (validated.claimId && validated.claimId.trim()) {
      linkedClaim = await fetchClaimById(validated.claimId.trim());
      if (!linkedClaim) {
        throw new AppError({
          category: 'not-found',
          code: 'claim_not_found',
          message: 'مطالبة التأمين المحددة غير موجودة.',
        });
      }

      const validationResult = validateSettlementAgainstClaim(
        linkedClaim,
        validated.grossAmount,
        validated.deductions
      );
      if (!validationResult.valid) {
        throw new AppError({
          category: 'validation',
          code: 'invalid_settlement_against_claim',
          message: validationResult.error || 'تسجيل التحصيل غير صالح بالنسبة للمطالبة.',
        });
      }
    }

    const netAmount = Math.round((validated.grossAmount - validated.deductions) * 100) / 100;
    const nowIso = new Date().toISOString();
    const settlementId = `set_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const financialTxId = `tx_settlement_${settlementId}`;

    const settlementData: InsuranceSettlement = {
      id: settlementId,
      claimId: linkedClaim?.id,
      claimCode: linkedClaim?.claimCode,
      companyName: validated.companyName.trim(),
      claimPeriod: validated.claimPeriod.trim(),
      settlementDate: validated.settlementDate,
      paymentMethod: validated.paymentMethod,

      grossAmount: validated.grossAmount,
      deductions: validated.deductions,
      deductionReason: validated.deductionReason?.trim(),
      netAmount,

      referenceNumber: validated.referenceNumber?.trim(),
      notes: validated.notes?.trim(),

      status: 'posted',
      financialTransactionId: financialTxId,

      createdAt: nowIso,
      createdBy: actor.uid,
      createdByName: actor.name,
    };

    const parsedSettlement = insuranceSettlementSchema.parse(settlementData);

    // 1. Prepare Financial Transaction
    const financialTxData: FinancialTransaction = {
      id: financialTxId,
      type: 'insurance_settlement',
      amount: netAmount,
      paymentMethod: validated.paymentMethod,
      date: validated.settlementDate,
      occurredAt: nowIso,
      status: 'posted',
      settlementId,
      claimId: linkedClaim?.id,
      companyName: validated.companyName.trim(),
      referenceNumber: validated.referenceNumber?.trim(),
      notes: validated.notes?.trim(),
      createdAt: nowIso,
      createdBy: actor.uid,
      createdByName: actor.name,
    };

    const parsedTx = financialTransactionSchema.parse(financialTxData);

    // Phase 1: Write Financial Transaction
    await createDocument(TRANSACTIONS_COLLECTION, parsedTx, financialTxId);

    // Phase 2: Write Settlement
    try {
      await createDocument(SETTLEMENTS_COLLECTION, parsedSettlement, settlementId);
    } catch (settlementErr) {
      // Fail-closed compensation: roll back financial transaction
      await deleteDocument(TRANSACTIONS_COLLECTION, financialTxId).catch(() => {});
      throw normalizeError(settlementErr);
    }

    // Phase 3: Reconcile parent claim if linked
    if (linkedClaim) {
      try {
        const currentSettled = Number(linkedClaim.settledAmount) || 0;
        const currentDeductions = Number(linkedClaim.deductions) || 0;
        const newSettledAmount = Math.round((currentSettled + netAmount) * 100) / 100;
        const newDeductionsAmount = Math.round((currentDeductions + validated.deductions) * 100) / 100;
        const totalAccounted = Math.round((newSettledAmount + newDeductionsAmount) * 100) / 100;
        const remainingAmount = Math.max(0, Math.round((linkedClaim.totalAmount - totalAccounted) * 100) / 100);

        const newStatus = remainingAmount <= 0.001 ? 'settled' : 'partially_settled';
        const updatedSettlementIds = Array.from(
          new Set([...(linkedClaim.settlementIds || []), settlementId])
        );

        await updateDocument(CLAIMS_COLLECTION, linkedClaim.id, {
          settledAmount: newSettledAmount,
          deductions: newDeductionsAmount,
          remainingAmount,
          status: newStatus,
          settledDate: validated.settlementDate,
          settlementIds: updatedSettlementIds,
          updatedAt: nowIso,
          updatedBy: actor.uid,
        });
      } catch (claimReconcileErr) {
        // Log warning but don't fail financial posting
        console.warn('Failed to reconcile claim balance after settlement posting:', claimReconcileErr);
      }
    }

    // Audit log
    await recordAuditLog({
      actionType: 'insurance_settlement_create',
      description: `تسجيل سند تحصيل تأمين بمبلغ ${parsedSettlement.netAmount} ج.م لشركة ${parsedSettlement.companyName}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role || 'receptionist',
      details: {
        settlementId,
        financialTxId,
        claimId: linkedClaim?.id,
        claimCode: linkedClaim?.claimCode,
        companyName: parsedSettlement.companyName,
        netAmount: parsedSettlement.netAmount,
        paymentMethod: parsedSettlement.paymentMethod,
      },
    }).catch(() => {});

    return parsedSettlement;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Fetches settlements with bounded pagination and optional filtering.
 */
export async function fetchSettlements(options?: {
  filters?: InsuranceSettlementFilters;
  limitCount?: number;
  lastDoc?: DocumentData | null;
}): Promise<{ settlements: InsuranceSettlement[]; lastDoc: DocumentData | null; hasMore: boolean }> {
  try {
    const limitNum = Math.min(Math.max(1, options?.limitCount || 25), 100);
    const constraints: QueryConstraint[] = [];

    if (options?.filters?.companyName && options.filters.companyName.trim()) {
      constraints.push(where('companyName', '==', options.filters.companyName.trim()));
    }

    if (options?.filters?.status && options.filters.status !== 'all') {
      constraints.push(where('status', '==', options.filters.status));
    }

    if (options?.filters?.paymentMethod && options.filters.paymentMethod !== 'all') {
      constraints.push(where('paymentMethod', '==', options.filters.paymentMethod));
    }

    constraints.push(orderBy('settlementDate', 'desc'));
    constraints.push(limit(limitNum));

    if (options?.lastDoc) {
      constraints.push(startAfter(options.lastDoc));
    }

    const { docs, lastDoc } = await queryDocumentsWithCursor<InsuranceSettlement>(
      SETTLEMENTS_COLLECTION,
      constraints
    );

    const settlements: InsuranceSettlement[] = [];
    for (const raw of docs) {
      try {
        settlements.push(insuranceSettlementSchema.parse(raw));
      } catch {
        // Skip corrupt record
      }
    }

    return {
      settlements,
      lastDoc,
      hasMore: docs.length === limitNum,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Fetches a single settlement by its document ID.
 */
export async function fetchSettlementById(settlementId: string): Promise<InsuranceSettlement | null> {
  try {
    if (!settlementId || !settlementId.trim()) return null;
    const raw = await getDocument<InsuranceSettlement>(SETTLEMENTS_COLLECTION, settlementId.trim());
    if (!raw) return null;
    return insuranceSettlementSchema.parse(raw);
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Voids an insurance settlement, voids its linked financial transaction,
 * and reconciles the parent claim balance.
 */
export async function voidInsuranceSettlement(
  rawInput: VoidInsuranceSettlementInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceSettlement> {
  try {
    assertAuthenticatedActor(actor);
    const validated = voidInsuranceSettlementInputSchema.parse(rawInput);

    const existing = await fetchSettlementById(validated.settlementId);
    if (!existing) {
      throw new AppError({
        category: 'not-found',
        code: 'settlement_not_found',
        message: 'سند تحصيل التأمين غير موجود.',
      });
    }

    if (existing.status === 'voided') {
      return existing;
    }

    const nowIso = new Date().toISOString();

    // 1. Void linked financial transaction
    if (existing.financialTransactionId) {
      await updateDocument(TRANSACTIONS_COLLECTION, existing.financialTransactionId, {
        status: 'voided',
        voidedAt: nowIso,
        voidedBy: actor.uid,
        voidReason: validated.reason,
      }).catch((txErr) => {
        console.warn('Failed to void linked financial transaction:', txErr);
      });
    }

    // 2. Void settlement
    const updates: Partial<InsuranceSettlement> = {
      status: 'voided',
      voidedAt: nowIso,
      voidedBy: actor.uid,
      voidReason: validated.reason,
    };
    await updateDocument(SETTLEMENTS_COLLECTION, validated.settlementId, updates);

    // 3. Reconcile parent claim if linked
    if (existing.claimId) {
      try {
        const claim = await fetchClaimById(existing.claimId);
        if (claim) {
          // Query all settlements for this claim to recalculate
          const { docs: allClaimSettlements } = await queryDocumentsWithCursor<InsuranceSettlement>(
            SETTLEMENTS_COLLECTION,
            [where('claimId', '==', existing.claimId)]
          );

          // Exclude this voided settlement
          const activeSettlements = allClaimSettlements
            .filter((s) => s.id !== existing.id && s.status === 'posted')
            .map((s) => insuranceSettlementSchema.parse(s));

          const reconciliation = reconcileClaimSettlements(claim, activeSettlements);

          await updateDocument(CLAIMS_COLLECTION, claim.id, {
            settledAmount: reconciliation.settledAmount,
            deductions: reconciliation.deductions,
            remainingAmount: reconciliation.remainingAmount,
            status: reconciliation.status,
            settlementIds: reconciliation.settlementIds,
            settledDate: reconciliation.settledDate || null,
            updatedAt: nowIso,
            updatedBy: actor.uid,
          });
        }
      } catch (reconcileErr) {
        console.warn('Failed to re-reconcile claim after voiding settlement:', reconcileErr);
      }
    }

    // 4. Audit log
    await recordAuditLog({
      actionType: 'insurance_settlement_void',
      description: `إلغاء سند تحصيل تأمين ${existing.id}: ${validated.reason}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role || 'receptionist',
      details: {
        settlementId: validated.settlementId,
        financialTxId: existing.financialTransactionId,
        claimId: existing.claimId,
        reason: validated.reason,
      },
    }).catch(() => {});

    return {
      ...existing,
      ...updates,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}
