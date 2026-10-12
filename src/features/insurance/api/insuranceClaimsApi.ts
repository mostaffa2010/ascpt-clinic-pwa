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
  generateClaimCode,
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

    // Determine sequence number for claim code (CLM-YYMM-XX)
    const date = new Date(validatedInput.claimDate);
    const validDate = isNaN(date.getTime()) ? new Date() : date;
    const yy = String(validDate.getFullYear()).slice(-2);
    const mm = String(validDate.getMonth() + 1).padStart(2, '0');
    const prefix = `CLM-${yy}${mm}-`;

    const recentSnapshot = await queryDocumentsWithCursor<InsuranceClaim>(CLAIMS_COLLECTION, [
      orderBy('createdAt', 'desc'),
      limit(50),
    ]);

    let maxSeq = 0;
    for (const doc of recentSnapshot.docs) {
      if (doc.claimCode && doc.claimCode.startsWith(prefix)) {
        const seqPart = parseInt(doc.claimCode.substring(prefix.length), 10);
        if (!isNaN(seqPart) && seqPart > maxSeq) {
          maxSeq = seqPart;
        }
      }
    }

    const claimCode = generateClaimCode(validatedInput.claimDate, maxSeq + 1);
    const claimId = `claim_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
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

    // Audit log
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
    }).catch(() => {
      // Audit non-fatal
    });

    return parsedClaim;
  } catch (error) {
    throw normalizeError(error);
  }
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
      try {
        const normalized = {
          ...raw,
          status: normalizeClaimStatus(raw.status),
          settledAmount: Number(raw.settledAmount) || 0,
          deductions: Number(raw.deductions) || 0,
          remainingAmount:
            raw.remainingAmount !== undefined
              ? Number(raw.remainingAmount)
              : Math.max(0, (Number(raw.totalAmount) || 0) - ((Number(raw.settledAmount) || 0) + (Number(raw.deductions) || 0))),
          totalPatients: Number(raw.totalPatients) || (raw.patientsData ? raw.patientsData.length : 0),
          totalSessions: Number(raw.totalSessions) || 0,
          totalAmount: Number(raw.totalAmount) || 0,
        };
        claims.push(insuranceClaimSchema.parse(normalized));
      } catch {
        // Skip corrupt record or log
      }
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

    const normalized = {
      ...raw,
      status: normalizeClaimStatus(raw.status),
      settledAmount: Number(raw.settledAmount) || 0,
      deductions: Number(raw.deductions) || 0,
      remainingAmount:
        raw.remainingAmount !== undefined
          ? Number(raw.remainingAmount)
          : Math.max(0, (Number(raw.totalAmount) || 0) - ((Number(raw.settledAmount) || 0) + (Number(raw.deductions) || 0))),
    };

    return insuranceClaimSchema.parse(normalized);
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
    }).catch(() => {});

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
    }).catch(() => {});

    return {
      ...existing,
      ...updates,
    };
  } catch (error) {
    throw normalizeError(error);
  }
}
