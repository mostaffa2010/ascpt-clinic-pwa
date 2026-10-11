import {
  getDocument,
  createDocument,
} from '@/shared/lib/firebase/firestoreAdapter';
import { AppError, normalizeError } from '@/shared/lib/errors';
import { recordAuditLog } from '@/features/administration/api/auditLogApi';
import {
  recordCashHandoffInputSchema,
  cashHandoffSchema,
} from '../schemas/financeSchemas';
import type {
  CashHandoff,
  RecordCashHandoffInput,
} from '../types/financeTypes';

export const CASH_HANDOFFS_COLLECTION = 'cash_handoffs';

function assertAuthenticatedActor(actor?: { uid: string; name: string; role?: string }): void {
  if (!actor || !actor.uid || !actor.uid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لتسليم درج النقدية.',
    });
  }
}

/**
 * Fetches the daily cash handoff record for a specific business date (YYYY-MM-DD).
 */
export async function fetchCashHandoffForDate(date: string): Promise<CashHandoff | null> {
  try {
    const raw = await getDocument<Record<string, unknown>>(CASH_HANDOFFS_COLLECTION, date);
    if (!raw) return null;

    const parsed = cashHandoffSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Records or updates the daily cash handoff custody for a specific date.
 */
export async function recordCashHandoff(
  rawInput: RecordCashHandoffInput,
  expectedCash: number,
  actor: { uid: string; name: string; role: string }
): Promise<CashHandoff> {
  try {
    assertAuthenticatedActor(actor);

    const input = recordCashHandoffInputSchema.parse(rawInput);
    const difference = input.actualCash - expectedCash;
    const now = new Date();
    const time = now.toLocaleTimeString('ar-EG-u-nu-latn', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const handedAt = now.toISOString();

    const handoff: CashHandoff = {
      id: input.date,
      date: input.date,
      expectedCash,
      actualCash: input.actualCash,
      difference,
      handedBy: actor.name,
      handedByUid: actor.uid,
      time,
      handedAt,
      notes: input.notes,
      status: 'confirmed',
    };

    await createDocument(CASH_HANDOFFS_COLLECTION, handoff, input.date);

    await recordAuditLog({
      actionType: 'CASH_HANDOFF_RECORDED',
      description: `تسليم نقدية يوم ${input.date}: المتوقع ${expectedCash} ج.م، الفعلي ${input.actualCash} ج.م، الفارق ${difference} ج.م`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      details: {
        date: input.date,
        expectedCash,
        actualCash: input.actualCash,
        difference,
      },
    });

    return handoff;
  } catch (err) {
    throw normalizeError(err);
  }
}
