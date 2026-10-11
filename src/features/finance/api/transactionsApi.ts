import {
  getDocument,
  createDocument,
  updateDocument,
  queryDocuments,
  where,
  limit,
  type QueryConstraint,
} from '@/shared/lib/firebase/firestoreAdapter';
import { AppError, normalizeError } from '@/shared/lib/errors';
import { recordAuditLog } from '@/features/administration/api/auditLogApi';
import { fetchDoctorProfile } from '@/features/administration/api/staffApi';
import { fetchProgramCatalog } from '@/features/programs/api/programsApi';
import { BUILT_IN_REGULAR_PROGRAM } from '@/features/programs/services/fallbackRates';
import { calculateDoctorDue } from '../services/doctorDueCalculator';
import { capturePricingSnapshot } from '../services/pricingSnapshotService';
import {
  postPatientPaymentInputSchema,
  voidTransactionInputSchema,
  financialTransactionSchema,
} from '../schemas/financeSchemas';
import type {
  FinancialTransaction,
  PostPatientPaymentInput,
  VoidTransactionInput,
} from '../types/financeTypes';

export const TRANSACTIONS_COLLECTION = 'financial_transactions';

function assertAuthenticatedActor(actor?: { uid: string; name: string; role?: string }): void {
  if (!actor || !actor.uid || !actor.uid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لإجراء المعاملات المالية.',
    });
  }
}

/**
 * Posts a patient payment tied to a clinical session.
 *
 * Implements:
 * 1. Deterministic Idempotency Key (tx_session_${sessionId})
 * 2. Immutable pricing snapshot capture
 * 3. Immutable doctor due snapshot capture
 * 4. Backward-compatible session update (amountPaid, payType)
 * 5. Strict Audit Logging
 */
export async function postPatientPayment(
  rawInput: PostPatientPaymentInput,
  actor: { uid: string; name: string; role: string }
): Promise<FinancialTransaction> {
  try {
    assertAuthenticatedActor(actor);

    const input = postPatientPaymentInputSchema.parse(rawInput);
    const deterministicId = `tx_session_${input.sessionId}`;

    // 1. Idempotency Check: Reject duplicate posted payments for the same session
    const existingTx = await getDocument<FinancialTransaction>(
      TRANSACTIONS_COLLECTION,
      deterministicId
    );

    if (existingTx && existingTx.status === 'posted') {
      throw new AppError({
        category: 'validation',
        code: 'duplicate-financial-transaction',
        message: 'تم تسجيل دفعة مالية سابقة لهذه الجلسة بالفعل ولا يمكن تكرار الدفع.',
      });
    }

    // 2. Fetch Doctor Profile & Program Catalog for snapshot resolution
    const [doctorProfileResult, catalogResult] = await Promise.allSettled([
      fetchDoctorProfile(input.doctorId),
      fetchProgramCatalog(),
    ]);

    const doctorProfile = doctorProfileResult.status === 'fulfilled' ? doctorProfileResult.value : null;
    const catalog = catalogResult.status === 'fulfilled' ? catalogResult.value : [BUILT_IN_REGULAR_PROGRAM];

    // 3. Generate Immutable Doctor Due Snapshot
    const doctorDueSnapshot = calculateDoctorDue({
      session: {
        entryType: input.entryType,
        bodyPartsCount: input.bodyPartsCount,
        programId: input.programId,
        isSpecial: input.isSpecial,
      },
      doctor: {
        id: input.doctorId,
        name: input.doctorName,
        rateConfig: doctorProfile?.rateConfig,
      },
      catalog,
    });

    // 4. Generate Immutable Pricing Snapshot
    const pricingSnapshot = capturePricingSnapshot({
      programId: input.programId,
      catalog,
      amount: input.amount,
      payType: input.paymentMethod,
    });

    const nowIso = new Date().toISOString();

    const transaction: FinancialTransaction = {
      id: deterministicId,
      type: 'patient_payment',
      patientId: input.patientId,
      patientName: input.patientName,
      sessionId: input.sessionId,
      doctorId: input.doctorId,
      doctorName: input.doctorName,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      pricingSnapshot,
      doctorDueSnapshot,
      status: 'posted',
      date: input.date,
      occurredAt: nowIso,
      createdAt: nowIso,
      createdBy: actor.uid,
      createdByName: actor.name,
      notes: input.notes,
    };

    // 5. Store Transaction Document
    await createDocument(TRANSACTIONS_COLLECTION, transaction, deterministicId);

    // 6. Dual Compatibility: Update session document with paid status
    try {
      await updateDocument('sessions', input.sessionId, {
        amountPaid: input.amount,
        payType: input.paymentMethod,
        paymentRecordedAt: nowIso,
        paymentTxId: deterministicId,
      });
    } catch {
      // In test or legacy environments, session document might not exist or fail non-critically
    }

    // 7. Audit Log
    await recordAuditLog({
      actionType: 'FINANCIAL_PAYMENT_POSTED',
      description: `تسجيل دفعة نقدية/سداد للمريض ${input.patientName} بمبلغ ${input.amount} ج.م`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      targetUid: input.patientId,
      details: {
        transactionId: deterministicId,
        sessionId: input.sessionId,
        doctorId: input.doctorId,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
      },
    });

    return transaction;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Voids a posted financial transaction.
 * Does not delete the record; flags it as voided with reason and actor details.
 */
export async function voidTransaction(
  rawInput: VoidTransactionInput,
  actor: { uid: string; name: string; role: string }
): Promise<void> {
  try {
    assertAuthenticatedActor(actor);

    const input = voidTransactionInputSchema.parse(rawInput);
    const existing = await getDocument<FinancialTransaction>(
      TRANSACTIONS_COLLECTION,
      input.transactionId
    );

    if (!existing) {
      throw new AppError({
        category: 'not-found',
        code: 'transaction-not-found',
        message: 'المعاملة المالية المطلوب إلغاؤها غير موجودة.',
      });
    }

    if (existing.status === 'voided') {
      throw new AppError({
        category: 'validation',
        code: 'already-voided',
        message: 'تم إلغاء هذه المعاملة المالية بالفعل مسبقاً.',
      });
    }

    const voidedAt = new Date().toISOString();

    await updateDocument(TRANSACTIONS_COLLECTION, input.transactionId, {
      status: 'voided',
      voidedAt,
      voidedBy: actor.uid,
      voidReason: input.reason,
    });

    // Dual compatibility: update session record if attached
    if (existing.sessionId) {
      try {
        await updateDocument('sessions', existing.sessionId, {
          amountPaid: 0,
          paymentVoidedAt: voidedAt,
        });
      } catch {
        // Non-critical session sync
      }
    }

    await recordAuditLog({
      actionType: 'FINANCIAL_TRANSACTION_VOIDED',
      description: `إلغاء المعاملة المالية ${input.transactionId} لسبب: ${input.reason}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        transactionId: input.transactionId,
        reason: input.reason,
      },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches transactions within a date range (YYYY-MM-DD to YYYY-MM-DD).
 * Bounded with limit(500) to protect memory and Firebase Spark quota.
 */
export async function fetchTransactionsByDateRange(
  startDate: string,
  endDate: string
): Promise<FinancialTransaction[]> {
  try {
    const constraints: QueryConstraint[] = [
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      limit(500),
    ];

    const rawDocs = await queryDocuments<Record<string, unknown>>(
      TRANSACTIONS_COLLECTION,
      constraints
    );

    const transactions: FinancialTransaction[] = [];
    for (const raw of rawDocs) {
      const parsed = financialTransactionSchema.safeParse(raw);
      if (parsed.success) {
        transactions.push(parsed.data);
      }
    }

    return transactions;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches a financial transaction associated with a specific session ID.
 */
export async function fetchTransactionForSession(
  sessionId: string
): Promise<FinancialTransaction | null> {
  try {
    const docId = `tx_session_${sessionId}`;
    const raw = await getDocument<Record<string, unknown>>(TRANSACTIONS_COLLECTION, docId);
    if (!raw) return null;

    const parsed = financialTransactionSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    throw normalizeError(err);
  }
}
