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
  InsuranceClaim,
  CreateInsuranceClaimInput,
  UpdateClaimStatusInput,
  VoidInsuranceClaimInput,
  InsuranceClaimFilters,
} from '../types/insuranceClaimTypes';
import {
  insuranceClaimSchema,
  createInsuranceClaimInputSchema,
  updateClaimStatusInputSchema,
  voidInsuranceClaimInputSchema,
  normalizeClaimStatus,
} from '../schemas/insuranceClaimSchemas';
import {
  allocateNextClaimCode,
  calculateClaimTotals,
} from '../services/claimBatchingService';
import { assertLegalClaimTransition } from '../services/claimLifecycleEngine';

export const CLAIMS_COLLECTION = 'insurance_claims';

function assertAuthenticatedActor(actor?: { uid: string; name?: string; role?: string }): void {
  if (!actor || !actor.uid || !actor.uid.trim()) {
    throw new AppError({
      category: 'permission',
      code: 'unauthenticated',
      message: 'يجب توفر هوية مستخدم معتمد لإجراء عمليات مطالبات التأمين.',
    });
  }
}

/**
 * Creates a new insurance claim batch with calculated totals and generated claim code.
 */
export async function createInsuranceClaim(
  rawInput: CreateInsuranceClaimInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceClaim> {
  try {
    assertAuthenticatedActor(actor);

    const validatedInput = createInsuranceClaimInputSchema.parse(rawInput);
    const totals = calculateClaimTotals(validatedInput.patientsData);

    if (totals.totalPatients === 0 || totals.totalAmount <= 0) {
      throw new AppError({
        category: 'validation',
        code: 'invalid_claim_totals',
        message: 'لا يمكن إنشاء مطالبة بدون مرضى أو بإجمالي مالي يساوي صفر.',
      });
    }

    const claimId =
      validatedInput.idempotencyKey && validatedInput.idempotencyKey.trim()
        ? validatedInput.idempotencyKey.trim()
        : `claim_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // Idempotency: If claim already exists, return it without allocating a new sequence or creating duplicates
    const existing = await fetchClaimById(claimId);
    if (existing) {
      return existing;
    }

    // Allocate unique, atomic sequential claim code (CLM-YYMM-XX)
    const { claimCode } = await allocateNextClaimCode(validatedInput.claimDate);
    const nowIso = new Date().toISOString();

    const claimData: InsuranceClaim = {
      id: claimId,
      claimCode,
      companyName: validatedInput.companyName.trim(),
      startDate: validatedInput.startDate,
      endDate: validatedInput.endDate,
      claimDate: validatedInput.claimDate,
      taxNumber: validatedInput.taxNumber?.trim(),
      defaultSessionRate: validatedInput.defaultSessionRate,
      defaultEvalFee: validatedInput.defaultEvalFee,

      totalPatients: totals.totalPatients,
      totalSessions: totals.totalSessions,
      totalAmount: totals.totalAmount,

      settledAmount: 0,
      deductions: 0,
      remainingAmount: totals.totalAmount,
      settlementIds: [],

      status: 'submitted',
      patientsData: validatedInput.patientsData,

      createdAt: nowIso,
      createdBy: actor.uid,
      createdByName: actor.name,
      submittedAt: nowIso,
      submittedBy: actor.uid,
      notes: validatedInput.notes?.trim(),
    };

    const parsedClaim = insuranceClaimSchema.parse(claimData);
    await createDocument(CLAIMS_COLLECTION, parsedClaim, claimId);

    // Audit log (awaited for integrity)
    await recordAuditLog({
      actionType: 'insurance_claim_create',
      description: `إصدار مطالبة تأمين ${claimCode} لشركة ${parsedClaim.companyName}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role || 'receptionist',
      details: {
        claimCode,
        companyName: parsedClaim.companyName,
        totalAmount: parsedClaim.totalAmount,
        totalPatients: parsedClaim.totalPatients,
      },
    });

    return parsedClaim;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Normalizes a raw Firestore claim document for schema parsing without coercing corrupt numbers to 0.
 */
function normalizeClaimDocForParsing(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const doc = raw as Record<string, unknown>;

  let remaining = doc.remainingAmount;
  // Compute remainingAmount only if omitted in legacy doc and components are valid finite numbers
  if (
    remaining === undefined &&
    typeof doc.totalAmount === 'number' &&
    Number.isFinite(doc.totalAmount) &&
    typeof doc.settledAmount === 'number' &&
    Number.isFinite(doc.settledAmount) &&
    typeof doc.deductions === 'number' &&
    Number.isFinite(doc.deductions)
  ) {
    remaining = Math.max(0, Math.round((doc.totalAmount - (doc.settledAmount + doc.deductions)) * 100) / 100);
  }

  return {
    ...doc,
    status: normalizeClaimStatus(doc.status),
    remainingAmount: remaining,
  };
}

/**
 * Fetches insurance claims with bounded query pagination and optional filtering.
 */
export async function fetchClaims(options?: {
  filters?: InsuranceClaimFilters;
  limitCount?: number;
  lastDoc?: DocumentData | null;
}): Promise<{ claims: InsuranceClaim[]; lastDoc: DocumentData | null; hasMore: boolean }> {
  try {
    const limitNum = Math.min(Math.max(1, options?.limitCount || 25), 100);
    const constraints: QueryConstraint[] = [];

    if (options?.filters?.companyName && options.filters.companyName.trim()) {
      constraints.push(where('companyName', '==', options.filters.companyName.trim()));
    }

    if (options?.filters?.status && options.filters.status !== 'all') {
      constraints.push(where('status', '==', options.filters.status));
    }

    constraints.push(orderBy('claimDate', 'desc'));
    constraints.push(limit(limitNum));

    if (options?.lastDoc) {
      constraints.push(startAfter(options.lastDoc));
    }

    const { docs, lastDoc } = await queryDocumentsWithCursor<InsuranceClaim>(
      CLAIMS_COLLECTION,
      constraints
    );

    const claims: InsuranceClaim[] = [];
    for (const raw of docs) {
      const normalized = normalizeClaimDocForParsing(raw);
      const parsed = insuranceClaimSchema.safeParse(normalized);
      if (!parsed.success) {
        throw new AppError({
          category: 'validation',
          code: 'malformed-insurance-claim',
          message: `مطالبة التأمين تالفة أو تحتوي على بيانات غير صالحة (معرف: ${raw.id || 'غير معروف'}). تم إيقاف العملية لمنع إخفاء أو تشويه السجلات.`,
          originalError: parsed.error,
        });
      }
      claims.push(parsed.data);
    }

    return {
      claims,
      lastDoc,
      hasMore: docs.length === limitNum,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Fetches a single claim by its document ID.
 */
export async function fetchClaimById(claimId: string): Promise<InsuranceClaim | null> {
  try {
    if (!claimId || !claimId.trim()) return null;
    const raw = await getDocument<InsuranceClaim>(CLAIMS_COLLECTION, claimId.trim());
    if (!raw) return null;

    const normalized = normalizeClaimDocForParsing(raw);
    const parsed = insuranceClaimSchema.safeParse(normalized);
    if (!parsed.success) {
      throw new AppError({
        category: 'validation',
        code: 'malformed-insurance-claim',
        message: `مطالبة التأمين تالفة أو تحتوي على بيانات غير صالحة (معرف: ${claimId}). تم إيقاف العملية لمنع قراءة بيانات مشوهة.`,
        originalError: parsed.error,
      });
    }

    return parsed.data;
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Updates a claim's status according to canonical lifecycle rules.
 */
export async function updateClaimStatus(
  rawInput: UpdateClaimStatusInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceClaim> {
  try {
    assertAuthenticatedActor(actor);
    const validated = updateClaimStatusInputSchema.parse(rawInput);

    const existing = await fetchClaimById(validated.claimId);
    if (!existing) {
      throw new AppError({
        category: 'not-found',
        code: 'claim_not_found',
        message: 'مطالبة التأمين غير موجودة.',
      });
    }

    assertLegalClaimTransition(existing.status, validated.status);

    const nowIso = new Date().toISOString();
    const updates: Partial<InsuranceClaim> = {
      status: validated.status,
      updatedAt: nowIso,
      updatedBy: actor.uid,
    };

    if (validated.status === 'voided') {
      updates.voidedAt = nowIso;
      updates.voidedBy = actor.uid;
      updates.voidReason = validated.reason || 'إلغاء بواسطة المستخدم';
    }

    await updateDocument(CLAIMS_COLLECTION, validated.claimId, updates);

    await recordAuditLog({
      actionType: 'insurance_claim_update',
      description: `تحديث حالة مطالبة التأمين ${existing.claimCode} إلى ${validated.status}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role || 'receptionist',
      details: {
        claimCode: existing.claimCode,
        fromStatus: existing.status,
        toStatus: validated.status,
        reason: validated.reason,
      },
    });

    return {
      ...existing,
      ...updates,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}

/**
 * Voids an insurance claim, verifying that no active settlements exist.
 */
export async function voidInsuranceClaim(
  rawInput: VoidInsuranceClaimInput,
  actor: { uid: string; name: string; role?: string }
): Promise<InsuranceClaim> {
  try {
    assertAuthenticatedActor(actor);
    const validated = voidInsuranceClaimInputSchema.parse(rawInput);

    const existing = await fetchClaimById(validated.claimId);
    if (!existing) {
      throw new AppError({
        category: 'not-found',
        code: 'claim_not_found',
        message: 'مطالبة التأمين غير موجودة.',
      });
    }

    if (existing.status === 'voided') {
      return existing;
    }

    if (existing.settledAmount > 0) {
      throw new AppError({
        category: 'validation',
        code: 'claim_has_settlements',
        message: 'لا يمكن إلغاء مطالبة مسددة أو محصلة جزئياً قبل إلغاء سندات التحصيل المرتبطة بها أولاً.',
      });
    }

    assertLegalClaimTransition(existing.status, 'voided');

    const nowIso = new Date().toISOString();
    const updates: Partial<InsuranceClaim> = {
      status: 'voided',
      voidedAt: nowIso,
      voidedBy: actor.uid,
      voidReason: validated.reason,
      updatedAt: nowIso,
      updatedBy: actor.uid,
    };

    await updateDocument(CLAIMS_COLLECTION, validated.claimId, updates);

    await recordAuditLog({
      actionType: 'insurance_claim_void',
      description: `إلغاء مطالبة التأمين ${existing.claimCode}: ${validated.reason}`,
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role || 'receptionist',
      details: {
        claimCode: existing.claimCode,
        reason: validated.reason,
      },
    });

    return {
      ...existing,
      ...updates,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}
