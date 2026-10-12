import {
  getDocument,
  createDocument,
  updateDocument,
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
import {
  createExpenseInputSchema,
  voidExpenseInputSchema,
  clinicExpenseSchema,
} from '../schemas/financeSchemas';
import type {
  ClinicExpense,
  CreateExpenseInput,
  VoidExpenseInput,
} from '../types/financeTypes';

export const EXPENSES_COLLECTION = 'expenses';

function assertAuthenticatedActor(actor?: { uid: string; name: string; role?: string }): void {
  if (!actor || !actor.uid || !actor.uid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لإجراء عمليات المصروفات.',
    });
  }
}

/**
 * Creates an operational clinic expense.
 */
export async function createExpense(
  rawInput: CreateExpenseInput,
  actor: { uid: string; name: string; role: string }
): Promise<ClinicExpense> {
  try {
    assertAuthenticatedActor(actor);

    const input = createExpenseInputSchema.parse(rawInput);
    const id = `exp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();

    const expense: ClinicExpense = {
      id,
      amount: input.amount,
      category: input.category,
      description: input.description,
      paymentMethod: input.paymentMethod,
      date: input.date,
      status: 'posted',
      occurredAt: nowIso,
      createdAt: nowIso,
      createdBy: actor.uid,
      createdByName: actor.name,
      notes: input.notes,
    };

    await createDocument(EXPENSES_COLLECTION, expense, id);

    await recordAuditLog({
      actionType: 'CLINIC_EXPENSE_CREATED',
      description: `تسجيل مصروف جديد (${input.category}): ${input.description} بقيمة ${input.amount} ج.م`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        expenseId: id,
        amount: input.amount,
        category: input.category,
        paymentMethod: input.paymentMethod,
        date: input.date,
      },
    });

    return expense;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Voids an operational clinic expense.
 * Fails closed if expense is missing or malformed.
 */
export async function voidExpense(
  rawInput: VoidExpenseInput,
  actor: { uid: string; name: string; role: string }
): Promise<void> {
  try {
    assertAuthenticatedActor(actor);

    const input = voidExpenseInputSchema.parse(rawInput);
    const existingRaw = await getDocument<Record<string, unknown>>(
      EXPENSES_COLLECTION,
      input.expenseId
    );

    if (!existingRaw) {
      throw new AppError({
        category: 'not-found',
        code: 'expense-not-found',
        message: 'المصروف المطلوب إلغاؤه غير موجود.',
      });
    }

    const parsedExisting = clinicExpenseSchema.safeParse(existingRaw);
    if (!parsedExisting.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-clinic-expense',
        message: 'سجل المصروف المطلوب إلغاؤه يحتوي على بيانات تالفة.',
        originalError: parsedExisting.error,
      });
    }

    const existing = parsedExisting.data;

    if (existing.status === 'voided') {
      throw new AppError({
        category: 'validation',
        code: 'already-voided',
        message: 'تم إلغاء هذا المصروف بالفعل مسبقاً.',
      });
    }

    const voidedAt = new Date().toISOString();

    await updateDocument(EXPENSES_COLLECTION, input.expenseId, {
      status: 'voided',
      voidedAt,
      voidedBy: actor.uid,
      voidReason: input.reason,
    });

    await recordAuditLog({
      actionType: 'CLINIC_EXPENSE_VOIDED',
      description: `إلغاء مصروف ${input.expenseId} (${existing.description}) لسبب: ${input.reason}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        expenseId: input.expenseId,
        reason: input.reason,
      },
    });
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Fetches expenses within a date range (YYYY-MM-DD to YYYY-MM-DD)
 * using true cursor-based pagination.
 *
 * Implements Phase 9.1 Hardening:
 * 1. Bounded chunk queries with cursors until complete matching period is consumed.
 * 2. Deterministic ordering by 'date'.
 * 3. Strict safety ceiling (5,000 records) to protect against memory bloat.
 * 4. Fail-closed parsing: malformed records throw AppError rather than being silently omitted.
 */
export async function fetchExpensesByDateRange(
  startDate: string,
  endDate: string
): Promise<ClinicExpense[]> {
  try {
    const allExpenses: ClinicExpense[] = [];
    const CHUNK_SIZE = 100;
    let lastVisible: DocumentData | null = null;
    let hasMore = true;
    let iteration = 0;
    const MAX_SAFETY_ITERATIONS = 50; // Safety ceiling: up to 5,000 records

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
        EXPENSES_COLLECTION,
        constraints
      );

      for (const raw of docs) {
        const parsed = clinicExpenseSchema.safeParse(raw);
        if (!parsed.success) {
          throw new AppError({
            category: 'validation',
            code: 'malformed-clinic-expense',
            message: `سجل المصروف رقم ${raw.id || 'غير معروف'} يحتوي على بيانات غير صالحة ولا يمكن احتساب التقرير المالي ببيانات ناقصة.`,
            originalError: parsed.error,
          });
        }
        allExpenses.push(parsed.data);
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
        message: 'تجاوزت استعلامات المصروفات السقف الأقصى للأمان (5000 سجل). يرجى تقليص نطاق التاريخ لضمان دقة التقارير.',
      });
    }

    return allExpenses;
  } catch (err) {
    throw normalizeError(err);
  }
}
