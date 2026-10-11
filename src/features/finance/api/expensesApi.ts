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
 */
export async function voidExpense(
  rawInput: VoidExpenseInput,
  actor: { uid: string; name: string; role: string }
): Promise<void> {
  try {
    assertAuthenticatedActor(actor);

    const input = voidExpenseInputSchema.parse(rawInput);
    const existing = await getDocument<ClinicExpense>(EXPENSES_COLLECTION, input.expenseId);

    if (!existing) {
      throw new AppError({
        category: 'not-found',
        code: 'expense-not-found',
        message: 'المصروف المطلوب إلغاؤه غير موجود.',
      });
    }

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
 * Fetches expenses within a date range (YYYY-MM-DD to YYYY-MM-DD).
 * Bounded with limit(500) to protect memory and Firebase Spark quota.
 */
export async function fetchExpensesByDateRange(
  startDate: string,
  endDate: string
): Promise<ClinicExpense[]> {
  try {
    const constraints: QueryConstraint[] = [
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      limit(500),
    ];

    const rawDocs = await queryDocuments<Record<string, unknown>>(
      EXPENSES_COLLECTION,
      constraints
    );

    const expenses: ClinicExpense[] = [];
    for (const raw of rawDocs) {
      const parsed = clinicExpenseSchema.safeParse(raw);
      if (parsed.success) {
        expenses.push(parsed.data);
      }
    }

    return expenses;
  } catch (err) {
    throw normalizeError(err);
  }
}
