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
import { fetchDoctorProfile } from '@/features/administration/api/staffApi';
import { fetchProgramCatalog } from '@/features/programs/api/programsApi';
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
 * Implements Phase 9.1 Hardening:
 * 1. Strict Deterministic Idempotency Key (tx_session_${sessionId})
 * 2. Fail-Closed prerequisite loading: doctor profile and catalog must load authoritatively.
 * 3. Session document existence validation.
 * 4. Two-phase consistency with deterministic compensation if session sync fails.
 * 5. Strict Audit Logging on verified success only.
 */
export async function postPatientPayment(
  rawInput: PostPatientPaymentInput,
  actor: { uid: string; name: string; role: string }
): Promise<FinancialTransaction> {
  try {
    assertAuthenticatedActor(actor);

    const input = postPatientPaymentInputSchema.parse(rawInput);
    const deterministicId = `tx_session_${input.sessionId}`;

    // 1. Idempotency Check: Fetch existing transaction record if any
    const existingRaw = await getDocument<Record<string, unknown>>(
      TRANSACTIONS_COLLECTION,
      deterministicId
    );

    // 2. Validate Session Document Existence
    const sessionDoc = await getDocument<Record<string, unknown>>('sessions', input.sessionId);
    if (!sessionDoc) {
      throw new AppError({
        category: 'not-found',
        code: 'session-not-found',
        message: 'الجلسة السريرية المرتبطة بالدفعة المالية غير موجودة في النظام.',
      });
    }

    if (existingRaw) {
      const parsedExisting = financialTransactionSchema.safeParse(existingRaw);
      if (!parsedExisting.success) {
        throw new AppError({
          category: 'validation',
          code: 'malformed-financial-transaction',
          message: 'المعاملة المالية السابقة المسجلة لهذه الجلسة تحتوي على بيانات تالفة.',
          originalError: parsedExisting.error,
        });
      }

      if (parsedExisting.data.status === 'posted') {
        if (sessionDoc.paymentTxId === deterministicId) {
          // Confirmed completed payment: session was synced
          throw new AppError({
            category: 'validation',
            code: 'duplicate-financial-transaction',
            message: 'تم تسجيل دفعة مالية سابقة لهذه الجلسة بالفعل ولا يمكن تكرار الدفع.',
          });
        } else {
          // Orphaned transaction from previous failed session sync: compensate before creating fresh payment
          await deleteDocument(TRANSACTIONS_COLLECTION, deterministicId);
        }
      }
    }

    // 3. Fail-Closed Prerequisites Load: Never approximate or fallback silently for financial writes
    const [doctorProfile, catalog] = await Promise.all([
      fetchDoctorProfile(input.doctorId),
      fetchProgramCatalog(),
    ]);

    if (!doctorProfile) {
      throw new AppError({
        category: 'not-found',
        code: 'doctor-not-found',
        message: 'بيانات الطبيب غير متوفرة لحساب المستحقات المالية.',
      });
    }

    if (!catalog || !Array.isArray(catalog) || catalog.length === 0) {
      throw new AppError({
        category: 'unknown',
        code: 'catalog-unavailable',
        message: 'دليل البرامج العلاجية غير متوفر لحساب التسعيرة والمستحقات.',
      });
    }

    // 4. Generate Immutable Doctor Due Snapshot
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
        rateConfig: doctorProfile.rateConfig,
      },
      catalog,
    });

    // 5. Generate Immutable Pricing Snapshot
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

    // 6. Write Financial Transaction Document
    await createDocument(TRANSACTIONS_COLLECTION, transaction, deterministicId);

    // 7. Synchronize Session Document with Compensation Strategy
    try {
      await updateDocument('sessions', input.sessionId, {
        amountPaid: input.amount,
        payType: input.paymentMethod,
        paymentRecordedAt: nowIso,
        paymentTxId: deterministicId,
      });
    } catch (syncErr) {
      // Deterministic Compensation: Remove orphaned transaction so future retry can succeed without duplicate rejection
      try {
        await deleteDocument(TRANSACTIONS_COLLECTION, deterministicId);
      } catch (compensationErr) {
        throw new AppError({
          category: 'conflict',
          code: 'session-sync-and-compensation-failed',
          message: 'فشل تحديث بيانات الجلسة السريرية وتعذر التراجع التلقائي عن الحركة المالية. تتطلب العملية تدخلاً تقنياً.',
          originalError: compensationErr,
        });
      }

      throw new AppError({
        category: 'conflict',
        code: 'session-sync-failed',
        message: 'فشل تحديث بيانات الجلسة السريرية المرتبطة بالدفعة المالية. تم التراجع عن العملية لضمان اتساق البيانات.',
        originalError: syncErr,
      });
    }

    // 8. Audit Log: Recorded ONLY after verified completion of both transaction and session sync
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
    const existingRaw = await getDocument<Record<string, unknown>>(
      TRANSACTIONS_COLLECTION,
      input.transactionId
    );

    if (!existingRaw) {
      throw new AppError({
        category: 'not-found',
        code: 'transaction-not-found',
        message: 'المعاملة المالية المطلوب إلغاؤها غير موجودة.',
      });
    }

    const parsedExisting = financialTransactionSchema.safeParse(existingRaw);
    if (!parsedExisting.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-financial-transaction',
        message: 'المعاملة المالية المطلوب إلغاؤها تحتوي على بيانات تالفة.',
        originalError: parsedExisting.error,
      });
    }

    const existing = parsedExisting.data;

    // Deterministic Reconciliation / Idempotency handling
    if (existing.status === 'voided') {
      // Check if attached session was already reconciled
      if (existing.sessionId) {
        const sessionDoc = await getDocument<Record<string, unknown>>('sessions', existing.sessionId);
        if (sessionDoc && (sessionDoc.amountPaid as number) > 0) {
          // Reconcile uncompleted session reversal
          await updateDocument('sessions', existing.sessionId, {
            amountPaid: 0,
            paymentVoidedAt: existing.voidedAt || new Date().toISOString(),
          });
          await recordAuditLog({
            actionType: 'FINANCIAL_TRANSACTION_VOID_RECONCILED',
            description: `تسوية وإلغاء سداد الجلسة السريرية المرتبطة بالحركة الملغاة ${input.transactionId}`,
            userId: actor.uid,
            userName: actor.name,
            userRole: actor.role,
            details: {
              transactionId: input.transactionId,
              sessionId: existing.sessionId,
            },
          });
          return;
        }
      }

      throw new AppError({
        category: 'validation',
        code: 'already-voided',
        message: 'تم إلغاء هذه المعاملة المالية بالفعل مسبقاً.',
      });
    }

    const voidedAt = new Date().toISOString();

    // 1. Update financial transaction to voided
    await updateDocument(TRANSACTIONS_COLLECTION, input.transactionId, {
      status: 'voided',
      voidedAt,
      voidedBy: actor.uid,
      voidReason: input.reason,
    });

    // 2. Synchronize session document if attached
    if (existing.sessionId) {
      try {
        await updateDocument('sessions', existing.sessionId, {
          amountPaid: 0,
          paymentVoidedAt: voidedAt,
        });
      } catch (sessionSyncErr) {
        // Blocker #2: Never swallow session-sync failure!
        // No false success audit!
        // Throw clear AppError to preserve observable error state for recovery.
        throw new AppError({
          category: 'conflict',
          code: 'void-session-sync-failed',
          message: 'تم إلغاء الحركة المالية ولكن تعذر تحديث بيانات الجلسة السريرية المرتبطة. يرجى إعادة المحاولة لتسوية اتساق السجلات.',
          originalError: sessionSyncErr,
        });
      }
    }

    // 3. Audit Log: Recorded ONLY after verified completion of both transaction void and session sync
    await recordAuditLog({
      actionType: 'FINANCIAL_TRANSACTION_VOIDED',
      description: `إلغاء المعاملة المالية ${input.transactionId} لسبب: ${input.reason}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        transactionId: input.transactionId,
        sessionId: existing.sessionId,
        reason: input.reason,
      },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches transactions within a date range (YYYY-MM-DD to YYYY-MM-DD)
 * using true cursor-based pagination.
 *
 * Implements Phase 9.1 Hardening:
 * 1. Bounded chunk queries with cursors until complete matching period is consumed.
 * 2. Deterministic ordering by 'date'.
 * 3. Strict safety ceiling (5,000 records) to protect against memory bloat.
 * 4. Fail-closed parsing: malformed records throw AppError rather than being silently omitted.
 */
export async function fetchTransactionsByDateRange(
  startDate: string,
  endDate: string
): Promise<FinancialTransaction[]> {
  try {
    const allTransactions: FinancialTransaction[] = [];
    const CHUNK_SIZE = 100;
    let lastVisible: DocumentData | null = null;
    let hasMore = true;
    let iteration = 0;
    const MAX_SAFETY_ITERATIONS = 50; // Safety ceiling: up to 5,000 transactions

    while (hasMore && iteration < MAX_SAFETY_ITERATIONS) {
      iteration++;
      const constraints: QueryConstraint[] = [
        where('date', '>=', startDate),
        where('date', '<=', endDate),
        orderBy('date', 'asc'),
        limit(CHUNK_SIZE),
      ];
      if (lastVisible) {
        constraints.push(startAfter(lastVisible));
      }

      const { docs, lastDoc } = await queryDocumentsWithCursor<Record<string, unknown>>(
        TRANSACTIONS_COLLECTION,
        constraints
      );

      for (const raw of docs) {
        const parsed = financialTransactionSchema.safeParse(raw);
        if (!parsed.success) {
          throw new AppError({
            category: 'validation',
            code: 'malformed-financial-transaction',
            message: `المعاملة المالية رقم ${raw.id || 'غير معروف'} تحتوي على بيانات غير صالحة ولا يمكن احتساب التقرير المالي ببيانات ناقصة.`,
            originalError: parsed.error,
          });
        }
        allTransactions.push(parsed.data);
      }

      if (docs.length < CHUNK_SIZE || !lastDoc) {
        hasMore = false;
      } else {
        lastVisible = lastDoc;
      }
    }

    if (hasMore && iteration >= MAX_SAFETY_ITERATIONS) {
      throw new AppError({
        category: 'validation',
        code: 'financial-query-ceiling-exceeded',
        message: 'تجاوزت الاستعلامات المالية السقف الأقصى للأمان (5000 سجل). يرجى تقليص نطاق التاريخ لضمان دقة التقارير.',
      });
    }

    return allTransactions;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches a financial transaction associated with a specific session ID.
 * Fails closed if document exists but is malformed.
 */
export async function fetchTransactionForSession(
  sessionId: string
): Promise<FinancialTransaction | null> {
  try {
    const docId = `tx_session_${sessionId}`;
    const raw = await getDocument<Record<string, unknown>>(TRANSACTIONS_COLLECTION, docId);
    if (!raw) return null;

    const parsed = financialTransactionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-financial-transaction',
        message: `المعاملة المالية المرتبطة بالجلسة ${sessionId} تالفة أو تحتوي على بيانات غير صالحة.`,
        originalError: parsed.error,
      });
    }

    return parsed.data;
  } catch (err) {
    throw normalizeError(err);
  }
}
