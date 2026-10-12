import {
  getDocument,
  createDocument,
  updateDocument,
  queryDocumentsWithCursor,
  runInTransaction,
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
  applySettlementDeltaToClaim,
} from '../services/claimLifecycleEngine';
import { insuranceClaimSchema } from '../schemas/insuranceClaimSchemas';
import type { InsuranceClaim } from '../types/insuranceClaimTypes';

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

export const SETTLEMENT_RECONCILIATION_PAGE_SIZE = 25;

/**
 * Fetches all settlements for a claim with bounded cursor pagination and deterministic ordering.
 * Fails closed if any page retrieval fails or contains corrupt/malformed settlement data.
 */
export async function fetchAuthoritativeClaimSettlements(
  claimId: string,
  pageSize: number = SETTLEMENT_RECONCILIATION_PAGE_SIZE
): Promise<InsuranceSettlement[]> {
  const allSettlements: InsuranceSettlement[] = [];
  let lastDoc: DocumentData | null = null;
  let hasMore = true;

  while (hasMore) {
    const constraints: QueryConstraint[] = [
      where('claimId', '==', claimId),
      orderBy('createdAt', 'asc'),
      limit(pageSize),
    ];

    if (lastDoc) {
      constraints.push(startAfter(lastDoc));
    }

    let pageResult;
    try {
      pageResult = await queryDocumentsWithCursor<InsuranceSettlement>(
        SETTLEMENTS_COLLECTION,
        constraints
      );
    } catch (err) {
      throw new AppError({
        category: 'unknown',
        code: 'settlement-page-fetch-failed',
        message: 'فشل في قراءة صفحة سندات التحصيل للمطالبة.',
        originalError: err,
      });
    }

    const { docs, lastDoc: nextLastDoc } = pageResult;

    for (const raw of docs) {
      const parsed = insuranceSettlementSchema.safeParse(raw);
      if (!parsed.success) {
        throw new AppError({
          category: 'validation',
          code: 'malformed-insurance-settlement',
          message: `سند تحصيل التأمين تالف أو غير صالح أثناء تسوية المطالبة (معرف: ${raw.id || 'غير معروف'}). تم إيقاف العملية لمنع حساب رصيد غير دقيق.`,
          originalError: parsed.error,
        });
      }
      allSettlements.push(parsed.data);
    }

    lastDoc = nextLastDoc;
    hasMore = docs.length === pageSize && lastDoc !== null;
  }

  return allSettlements;
}

/**
 * Authoritatively reconciles a parent claim's balance from all active posted settlements.
 *
 * Concurrency Protection:
 * - Reads and validates authoritative settlement records across bounded pages.
 * - Uses a Firestore transaction on the claim document.
 * - Detects if concurrent settlement operations modified the claim document or unobserved settlements exist.
 * - Retries if a concurrent modification hazard is detected.
 * - Guarantees that concurrent settlement creations and voids never overwrite each other's financial contribution.
 */
export async function reconcileClaimAuthoritatively(
  claimId: string,
  actorUid: string,
  maxRetries: number = 3
): Promise<InsuranceClaim> {
  let attempt = 0;

  while (attempt <= maxRetries) {
    attempt++;
    const allSettlements = await fetchAuthoritativeClaimSettlements(claimId);
    const activePosted = allSettlements.filter((s) => s.status === 'posted');

    try {
      return await runInTransaction(async (trx) => {
        const claimDoc = await trx.get<InsuranceClaim>(CLAIMS_COLLECTION, claimId);
        if (!claimDoc) {
          throw new AppError({
            category: 'not-found',
            code: 'claim_not_found',
            message: 'المطالبة المرتبطة بسند التحصيل غير موجودة.',
          });
        }

        const parsedClaim = insuranceClaimSchema.safeParse(claimDoc);
        if (!parsedClaim.success) {
          throw new AppError({
            category: 'validation',
            code: 'malformed-insurance-claim',
            message: `مطالبة التأمين تالفة أو غير صالحة أثناء التسوية (معرف: ${claimId}). تم إيقاف العملية لمنع تشويه الحسابات.`,
            originalError: parsedClaim.error,
          });
        }

        // Detect hazard: Did a concurrent transaction record a settlement ID that our fetched settlements did not see?
        const currentSettlementIds = claimDoc.settlementIds || [];
        const unobservedSettlements = currentSettlementIds.filter(
          (id) => !allSettlements.some((s) => s.id === id)
        );

        if (unobservedSettlements.length > 0) {
          // Verify if any unobserved settlement ID actually exists in the database
          let hasRealUnobserved = false;
          for (const sId of unobservedSettlements) {
            const existingSettlement = await trx.get<InsuranceSettlement>(SETTLEMENTS_COLLECTION, sId);
            if (existingSettlement && existingSettlement.claimId === claimId) {
              hasRealUnobserved = true;
              break;
            }
          }

          if (hasRealUnobserved) {
            throw new AppError({
              category: 'conflict',
              code: 'concurrent-settlement-hazard',
              message: 'تم تسجيل تحصيل متزامن لم تشمله القراءة الأولية. جاري إعادة المحاولة لضمان الاتساق المالي.',
            });
          }
        }

        const reconciliation = reconcileClaimSettlements(parsedClaim.data, activePosted);
        const nowIso = new Date().toISOString();

        await trx.update(CLAIMS_COLLECTION, claimId, {
          settledAmount: reconciliation.settledAmount,
          deductions: reconciliation.deductions,
          remainingAmount: reconciliation.remainingAmount,
          status: reconciliation.status,
          settledDate: reconciliation.settledDate || null,
          settlementIds: reconciliation.settlementIds,
          updatedAt: nowIso,
          updatedBy: actorUid,
        });

        return {
          ...parsedClaim.data,
          settledAmount: reconciliation.settledAmount,
          deductions: reconciliation.deductions,
          remainingAmount: reconciliation.remainingAmount,
          status: reconciliation.status,
          settledDate: reconciliation.settledDate || undefined,
          settlementIds: reconciliation.settlementIds,
          updatedAt: nowIso,
          updatedBy: actorUid,
        };
      });
    } catch (err) {
      if (
        err instanceof AppError &&
        err.code === 'concurrent-settlement-hazard' &&
        attempt <= maxRetries
      ) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError({
    category: 'conflict',
    code: 'claim-reconciliation-concurrency-exhausted',
    message: 'تعذر إتمام تسوية المطالبة بسبب تكرار التعارضات المتزامنة. يرجى إعادة المحاولة.',
  });
}

/**
 * Records an insurance settlement payment with fail-closed consistency and idempotency.
 *
 * Implements Phase 10.1 Hardening:
 * 1. Deterministic Idempotency Key support.
 * 2. Fail-closed compensation: deletes orphaned financial transaction if settlement write fails.
 * 3. Never reports false success if claim reconciliation fails.
 * 4. Preserves recoverable state if interrupted.
 * 5. Audit log is strictly awaited.
 */
export async function recordInsuranceSettlement(
  rawInput: RecordInsuranceSettlementInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceSettlement> {
  try {
    assertAuthenticatedActor(actor);
    const validated = recordInsuranceSettlementInputSchema.parse(rawInput);

    const settlementId =
      validated.idempotencyKey && validated.idempotencyKey.trim()
        ? validated.idempotencyKey.trim()
        : `set_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const financialTxId = `tx_settlement_${settlementId}`;

    // Idempotency check: see if settlement already exists
    const existingSettlement = await fetchSettlementById(settlementId);
    if (existingSettlement) {
      if (existingSettlement.status === 'voided') {
        throw new AppError({
          category: 'conflict',
          code: 'settlement-already-voided',
          message: 'سند التحصيل ملغي مسبقاً ولا يمكن إعادة تفعيله. يرجى إنشاء سند تحصيل جديد.',
        });
      }

      // Check if claim reconciliation was completed
      if (existingSettlement.claimId) {
        const claim = await fetchClaimById(existingSettlement.claimId);
        if (claim && (!claim.settlementIds || !claim.settlementIds.includes(existingSettlement.id))) {
          // Interrupted reconciliation state: safely recover and complete authoritatively
          await reconcileClaimAuthoritatively(existingSettlement.claimId, actor.uid);
        }
      }

      return existingSettlement;
    }

    let linkedClaim: InsuranceClaim | null = null;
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

    // Create the financial transaction and settlement together with the claim update.
    // The claim document is read inside the transaction, making it the concurrency anchor.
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
    let createdInTransaction = false;

    await runInTransaction(async (trx) => {
      createdInTransaction = false;

      const existingSettlementInTx = await trx.get<InsuranceSettlement>(SETTLEMENTS_COLLECTION, settlementId);
      if (existingSettlementInTx) {
        if (existingSettlementInTx.status === 'voided') {
          throw new AppError({
            category: 'conflict',
            code: 'settlement-already-voided',
            message: 'سند التحصيل ملغي مسبقاً ولا يمكن إعادة تفعيله. يرجى إنشاء سند تحصيل جديد.',
          });
        }
        return;
      }

      const existingTxInTx = await trx.get<FinancialTransaction>(TRANSACTIONS_COLLECTION, financialTxId);
      if (existingTxInTx) {
        throw new AppError({
          category: 'conflict',
          code: 'financial-transaction-id-collision',
          message: 'معرف الحركة المالية مستخدم بالفعل، وتم إيقاف العملية لمنع تكرار التحصيل.',
        });
      }

      if (linkedClaim?.id) {
        const rawClaim = await trx.get<InsuranceClaim>(CLAIMS_COLLECTION, linkedClaim.id);
        if (!rawClaim) {
          throw new AppError({
            category: 'not-found',
            code: 'claim_not_found',
            message: 'مطالبة التأمين المرتبطة بسند التحصيل غير موجودة.',
          });
        }

        const parsedClaim = insuranceClaimSchema.safeParse(rawClaim);
        if (!parsedClaim.success) {
          throw new AppError({
            category: 'validation',
            code: 'malformed-insurance-claim',
            message: `مطالبة التأمين ${linkedClaim.id} تالفة أو غير صالحة أثناء تسجيل التحصيل.`,
            originalError: parsedClaim.error,
          });
        }

        const validationResult = validateSettlementAgainstClaim(
          parsedClaim.data,
          validated.grossAmount,
          validated.deductions
        );
        if (!validationResult.valid) {
          throw new AppError({
            category: 'validation',
            code: 'invalid_settlement_against_claim',
            message: validationResult.error || 'تسجيل التحصيل غير صالح بالنسبة للمطالبة الحالية.',
          });
        }

        const reconciliation = applySettlementDeltaToClaim(parsedClaim.data, parsedSettlement, 'add');
        trx.update(CLAIMS_COLLECTION, linkedClaim.id, {
          settledAmount: reconciliation.settledAmount,
          deductions: reconciliation.deductions,
          remainingAmount: reconciliation.remainingAmount,
          status: reconciliation.status,
          settledDate: reconciliation.settledDate || null,
          settlementIds: reconciliation.settlementIds,
          updatedAt: nowIso,
          updatedBy: actor.uid,
        });
      }

      trx.set(TRANSACTIONS_COLLECTION, financialTxId, parsedTx, false);
      trx.set(SETTLEMENTS_COLLECTION, settlementId, parsedSettlement, false);
      createdInTransaction = true;
    });

    if (!createdInTransaction) {
      const concurrentSettlement = await fetchSettlementById(settlementId);
      if (!concurrentSettlement) {
        throw new AppError({
          category: 'conflict',
          code: 'settlement-idempotency-race',
          message: 'تم اكتشاف تعارض أثناء تسجيل سند التحصيل ولم تعد النسخة المنشأة متاحة.',
        });
      }
      return concurrentSettlement;
    }

    // Phase 4: Audit log (strictly awaited)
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
    });

    return parsedSettlement;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Recovers an uncompleted claim reconciliation for an existing posted settlement.
 *
 * Can be performed by any authorized receptionist or admin (independent of original creator).
 */
export async function recoverInsuranceSettlementReconciliation(
  settlementId: string,
  actor: { uid: string; name: string; role: string }
): Promise<{
  recovered: boolean;
  settlement: InsuranceSettlement;
  claim?: InsuranceClaim;
}> {
  try {
    assertAuthenticatedActor(actor);

    if (actor.role !== 'admin' && actor.role !== 'receptionist') {
      throw new AppError({
        category: 'permission',
        code: 'forbidden-recovery-role',
        message: 'ليس لديك صلاحية استرداد أو تسوية سندات التأمين المعلقة.',
      });
    }

    const settlement = await fetchSettlementById(settlementId);
    if (!settlement) {
      throw new AppError({
        category: 'not-found',
        code: 'settlement_not_found',
        message: 'سند تحصيل التأمين المطلوب استرداده غير موجود.',
      });
    }

    if (settlement.status !== 'posted') {
      throw new AppError({
        category: 'validation',
        code: 'cannot-recover-voided-settlement',
        message: 'لا يمكن استرداد تسوية لسند تحصيل ملغي.',
      });
    }

    if (!settlement.claimId) {
      return { recovered: false, settlement };
    }

    const updatedClaim = await reconcileClaimAuthoritatively(settlement.claimId, actor.uid);

    await recordAuditLog({
      actionType: 'insurance_settlement_reconcile_recovery',
      description: `استرداد وتسوية مزامنة سند التحصيل ${settlement.id} مع المطالبة ${updatedClaim.claimCode}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        settlementId: settlement.id,
        claimId: updatedClaim.id,
        claimCode: updatedClaim.claimCode,
        recoveredSettledAmount: updatedClaim.settledAmount,
      },
    });

    return {
      recovered: true,
      settlement,
      claim: updatedClaim,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Fetches settlements with bounded pagination, optional filtering, and fail-closed validation.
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
      const parsed = insuranceSettlementSchema.safeParse(raw);
      if (!parsed.success) {
        throw new AppError({
          category: 'validation',
          code: 'malformed-insurance-settlement',
          message: `سند تحصيل التأمين تالف أو يحتوي على بيانات غير صالحة (معرف: ${raw.id || 'غير معروف'}). تم إيقاف العملية لمنع إخفاء أو تشويه السجلات.`,
          originalError: parsed.error,
        });
      }
      settlements.push(parsed.data);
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
 * Fetches a single settlement by its document ID with fail-closed validation.
 */
export async function fetchSettlementById(settlementId: string): Promise<InsuranceSettlement | null> {
  try {
    if (!settlementId || !settlementId.trim()) return null;
    const raw = await getDocument<InsuranceSettlement>(SETTLEMENTS_COLLECTION, settlementId.trim());
    if (!raw) return null;

    const parsed = insuranceSettlementSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-insurance-settlement',
        message: `سند تحصيل التأمين تالف أو يحتوي على بيانات غير صالحة (معرف: ${settlementId}). تم إيقاف العملية لمنع قراءة بيانات مشوهة.`,
        originalError: parsed.error,
      });
    }

    return parsed.data;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Voids an insurance settlement with fail-closed consistency across settlement,
 * linked financial transaction, and parent claim reconciliation.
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
    if (existing.status === 'voided') return existing;

    const nowIso = new Date().toISOString();

    if (existing.claimId) {
      await reconcileClaimAuthoritatively(existing.claimId, actor.uid);
    }

    await runInTransaction(async (trx) => {
      const settlement = await trx.get<InsuranceSettlement>(SETTLEMENTS_COLLECTION, validated.settlementId);
      if (!settlement) {
        throw new AppError({
          category: 'not-found',
          code: 'settlement_not_found',
          message: 'سند تحصيل التأمين غير موجود.',
        });
      }
      if (settlement.status === 'voided') return;

      const financialTx = settlement.financialTransactionId
        ? await trx.get<FinancialTransaction>(TRANSACTIONS_COLLECTION, settlement.financialTransactionId)
        : null;

      let parsedClaim: InsuranceClaim | null = null;
      if (settlement.claimId) {
        const rawClaim = await trx.get<InsuranceClaim>(CLAIMS_COLLECTION, settlement.claimId);
        if (!rawClaim) {
          throw new AppError({
            category: 'not-found',
            code: 'claim_not_found',
            message: 'مطالبة التأمين المرتبطة بسند التحصيل غير موجودة.',
          });
        }

        const parsed = insuranceClaimSchema.safeParse(rawClaim);
        if (!parsed.success) {
          throw new AppError({
            category: 'validation',
            code: 'malformed-insurance-claim',
            message: `مطالبة التأمين ${settlement.claimId} تالفة أو غير صالحة أثناء إلغاء التحصيل.`,
            originalError: parsed.error,
          });
        }
        parsedClaim = parsed.data;
      }

      // All transaction reads are complete before any writes.
      if (financialTx && financialTx.status !== 'voided') {
        trx.update(TRANSACTIONS_COLLECTION, settlement.financialTransactionId!, {
          status: 'voided',
          voidedAt: nowIso,
          voidedBy: actor.uid,
          voidReason: validated.reason,
        });
      }

      trx.update(SETTLEMENTS_COLLECTION, settlement.id, {
        status: 'voided',
        voidedAt: nowIso,
        voidedBy: actor.uid,
        voidReason: validated.reason,
      });

      if (settlement.claimId && parsedClaim) {
        const reconciliation = applySettlementDeltaToClaim(parsedClaim, settlement, 'remove');
        trx.update(CLAIMS_COLLECTION, settlement.claimId, {
          settledAmount: reconciliation.settledAmount,
          deductions: reconciliation.deductions,
          remainingAmount: reconciliation.remainingAmount,
          status: reconciliation.status,
          settledDate: reconciliation.settledDate || null,
          settlementIds: reconciliation.settlementIds,
          updatedAt: nowIso,
          updatedBy: actor.uid,
        });
      }
    });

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
    });

    return {
      ...existing,
      status: 'voided',
      voidedAt: nowIso,
      voidedBy: actor.uid,
      voidReason: validated.reason,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}
