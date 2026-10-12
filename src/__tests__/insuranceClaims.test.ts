import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateClaimCode,
  calculatePatientItemTotals,
  calculateClaimTotals,
  allocateNextClaimCode,
} from '@/features/insurance/services/claimBatchingService';
import {
  isLegalClaimTransition,
  assertLegalClaimTransition,
} from '@/features/insurance/services/claimLifecycleEngine';
import {
  insuranceClaimSchema,
  normalizeClaimStatus,
} from '@/features/insurance/schemas/insuranceClaimSchemas';
import {
  createInsuranceClaim,
  fetchClaims,
  fetchClaimById,
  updateClaimStatus,
  voidInsuranceClaim,
  CLAIMS_COLLECTION,
} from '@/features/insurance/api/insuranceClaimsApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type { InsuranceClaim, ClaimPatientItem } from '@/features/insurance/types/insuranceClaimTypes';

describe('Insurance Claims Foundation & Lifecycle Hardening', () => {
  const actor = {
    uid: 'reception-user-1',
    name: 'موظف الاستقبال',
    role: 'receptionist',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(null);
  });

  describe('claimBatchingService & Atomic Sequencing', () => {
    it('generates canonical ASCPT claim codes CLM-YYMM-XX', () => {
      const code1 = generateClaimCode('2026-05-15', 1);
      expect(code1).toBe('CLM-2605-01');

      const code2 = generateClaimCode('2026-10-02', 12);
      expect(code2).toBe('CLM-2610-12');
    });

    it('atomically allocates unique sequential claim codes using transactional counter', async () => {
      let counter = 5;
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      vi.spyOn(firestoreAdapter, 'runInTransaction').mockImplementation(async (fn) => {
        const handler: firestoreAdapter.TransactionHandler = {
          get: async <T>() => ({ currentSequence: counter } as unknown as T),
          set: (_coll, _id, data) => {
            counter = (data as unknown as { currentSequence: number }).currentSequence;
          },
          update: () => {},
          delete: () => {},
        };
        return await fn(handler);
      });

      const res1 = await allocateNextClaimCode('2026-10-15');
      expect(res1.sequence).toBe(6);
      expect(res1.claimCode).toBe('CLM-2610-06');

      const res2 = await allocateNextClaimCode('2026-10-15');
      expect(res2.sequence).toBe(7);
      expect(res2.claimCode).toBe('CLM-2610-07');
    });

    it('discovers highest existing claim code when counter doc does not exist yet', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([
        { claimCode: 'CLM-2610-14' },
      ]);

      vi.spyOn(firestoreAdapter, 'runInTransaction').mockImplementation(async (fn) => {
        const handler: firestoreAdapter.TransactionHandler = {
          get: async () => null, // doc does not exist
          set: () => {},
          update: () => {},
          delete: () => {},
        };
        return await fn(handler);
      });

      const res = await allocateNextClaimCode('2026-10-15');
      // baseline 14 + 1 = 15
      expect(res.sequence).toBe(15);
      expect(res.claimCode).toBe('CLM-2610-15');
    });

    it('fails closed when baseline discovery fails instead of silently defaulting to zero', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockRejectedValue(
        new Error('Firestore index missing or network failure')
      );

      vi.spyOn(firestoreAdapter, 'runInTransaction').mockImplementation(async (fn) => {
        const handler: firestoreAdapter.TransactionHandler = {
          get: async () => null, // counter doc does not exist
          set: () => {},
          update: () => {},
          delete: () => {},
        };
        return await fn(handler);
      });

      await expect(allocateNextClaimCode('2026-10-15')).rejects.toThrowError(
        /فشل في استكشاف الأساس المرجعي لعداد المطالبات/
      );
    });

    it('fails closed when counter document in Firestore contains malformed currentSequence', async () => {
      vi.spyOn(firestoreAdapter, 'runInTransaction').mockImplementation(async (fn) => {
        const handler: firestoreAdapter.TransactionHandler = {
          get: async <T>() => ({ currentSequence: -5 } as unknown as T),
          set: () => {},
          update: () => {},
          delete: () => {},
        };
        return await fn(handler);
      });

      await expect(allocateNextClaimCode('2026-10-15')).rejects.toThrowError(
        /وثيقة عداد المطالبات تالفة/
      );
    });

    it('handles claim sequence > 99 deterministically without ambiguous wrapping', () => {
      const code100 = generateClaimCode('2026-10-15', 100);
      expect(code100).toBe('CLM-2610-100');

      const code150 = generateClaimCode('2026-10-15', 150);
      expect(code150).toBe('CLM-2610-150');

      expect(() => generateClaimCode('2026-10-15', 0)).toThrowError(
        /رقم تسلسل المطالبة يجب أن يكون عدداً صحيحاً موجباً/
      );
      expect(() => generateClaimCode('2026-10-15', -1)).toThrowError(
        /رقم تسلسل المطالبة يجب أن يكون عدداً صحيحاً موجباً/
      );
    });

    it('calculates patient item totals correctly with and without eval fee', () => {
      const res1 = calculatePatientItemTotals(12, 150, 0);
      expect(res1.sessionsCost).toBe(1800);
      expect(res1.total).toBe(1800);

      const res2 = calculatePatientItemTotals(8, 200, 150);
      expect(res2.sessionsCost).toBe(1600);
      expect(res2.total).toBe(1750);
    });

    it('calculates aggregate claim totals accurately', () => {
      const patients: ClaimPatientItem[] = [
        {
          claimItemId: 'item-1',
          patientId: 'p-1',
          patientName: 'مريض 1',
          attendedSessions: [],
          sessionCount: 6,
          sessionRate: 150,
          sessionsCost: 900,
          total: 900,
        },
        {
          claimItemId: 'item-2',
          patientId: 'p-2',
          patientName: 'مريض 2',
          attendedSessions: [],
          sessionCount: 10,
          sessionRate: 150,
          evalFee: 100,
          sessionsCost: 1500,
          total: 1600,
        },
      ];

      const totals = calculateClaimTotals(patients);
      expect(totals.totalPatients).toBe(2);
      expect(totals.totalSessions).toBe(16);
      expect(totals.totalAmount).toBe(2500);
    });
  });

  describe('claimLifecycleEngine transitions', () => {
    it('allows legal transitions in the claim lifecycle graph', () => {
      expect(isLegalClaimTransition('draft', 'submitted')).toBe(true);
      expect(isLegalClaimTransition('submitted', 'approved')).toBe(true);
      expect(isLegalClaimTransition('approved', 'partially_settled')).toBe(true);
      expect(isLegalClaimTransition('partially_settled', 'settled')).toBe(true);
      expect(isLegalClaimTransition('submitted', 'voided')).toBe(true);
      expect(isLegalClaimTransition('submitted', 'rejected')).toBe(true);
      expect(isLegalClaimTransition('rejected', 'submitted')).toBe(true);
    });

    it('rejects illegal transitions like settled to draft or voided to submitted', () => {
      expect(isLegalClaimTransition('settled', 'draft')).toBe(false);
      expect(isLegalClaimTransition('voided', 'submitted')).toBe(false);
      expect(isLegalClaimTransition('voided', 'approved')).toBe(false);

      expect(() => assertLegalClaimTransition('settled', 'draft')).toThrowError(
        /غير مسموح بنقل حالة المطالبة/
      );
    });
  });

  describe('Schemas and legacy normalization', () => {
    it('normalizes legacy status values like pending and partial', () => {
      expect(normalizeClaimStatus('pending')).toBe('submitted');
      expect(normalizeClaimStatus('partial')).toBe('partially_settled');
      expect(normalizeClaimStatus('settled')).toBe('settled');
      expect(normalizeClaimStatus('approved')).toBe('approved');
      expect(normalizeClaimStatus('unknown_value')).toBe('submitted');
    });

    it('validates insurance claim schema and rejects negative total amount', () => {
      const validClaim = {
        id: 'claim_1',
        claimCode: 'CLM-2605-01',
        companyName: 'نقابة المهندسين',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        claimDate: '2026-06-01',
        totalPatients: 1,
        totalSessions: 10,
        totalAmount: 1500,
        settledAmount: 0,
        deductions: 0,
        remainingAmount: 1500,
        status: 'submitted',
        patientsData: [
          {
            claimItemId: 'it-1',
            patientId: 'p-1',
            patientName: 'أحمد علي',
            attendedSessions: [],
            sessionCount: 10,
            sessionRate: 150,
            sessionsCost: 1500,
            total: 1500,
          },
        ],
        createdAt: '2026-06-01T10:00:00Z',
        createdBy: 'user-1',
      };

      expect(() => insuranceClaimSchema.parse(validClaim)).not.toThrow();

      const invalidClaim = { ...validClaim, totalAmount: -100 };
      expect(() => insuranceClaimSchema.parse(invalidClaim)).toThrow();
    });
  });

  describe('insuranceClaimsApi operations & Fail-Closed Integrity', () => {
    it('creates an insurance claim with deterministic code, persists to firestore, and writes audit log', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      vi.spyOn(firestoreAdapter, 'runInTransaction').mockImplementation(async (fn) => {
        const handler: firestoreAdapter.TransactionHandler = {
          get: async () => null,
          set: () => {},
          update: () => {},
          delete: () => {},
        };
        return await fn(handler);
      });
      const createDocSpy = vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValue('claim_123');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit_123');

      const input = {
        companyName: 'نقابة المهندسين',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        claimDate: '2026-06-01',
        defaultSessionRate: 150,
        patientsData: [
          {
            claimItemId: 'it-1',
            patientId: 'p-1',
            patientName: 'أحمد علي',
            attendedSessions: [],
            sessionCount: 10,
            sessionRate: 150,
            sessionsCost: 1500,
            total: 1500,
          },
        ],
      };

      const result = await createInsuranceClaim(input, actor);

      expect(result.claimCode).toMatch(/^CLM-2606-\d{2}$/);
      expect(result.totalAmount).toBe(1500);
      expect(result.remainingAmount).toBe(1500);
      expect(result.status).toBe('submitted');

      expect(createDocSpy).toHaveBeenCalledWith(
        CLAIMS_COLLECTION,
        expect.objectContaining({
          companyName: 'نقابة المهندسين',
          totalAmount: 1500,
        }),
        expect.any(String)
      );

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: actor.uid,
          actionType: 'insurance_claim_create',
        })
      );
    });

    it('rejects claim creation when actor is unauthenticated', async () => {
      const input = {
        companyName: 'نقابة المهندسين',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        claimDate: '2026-06-01',
        patientsData: [
          {
            claimItemId: 'it-1',
            patientId: 'p-1',
            patientName: 'أحمد علي',
            attendedSessions: [],
            sessionCount: 1,
            sessionRate: 150,
            sessionsCost: 150,
            total: 150,
          },
        ],
      };

      await expect(
        createInsuranceClaim(input, { uid: '', name: '' })
      ).rejects.toThrowError(/يجب توفر هوية مستخدم معتمد/);
    });

    it('fails closed when a fetched claim document is malformed instead of silently skipping', async () => {
      const corruptDoc = {
        id: 'corrupt_claim_1',
        claimCode: 'CLM-2605-01',
        // missing companyName and invalid totalAmount
        totalAmount: -999,
        status: 'submitted',
      };

      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [corruptDoc as unknown as InsuranceClaim],
        lastDoc: null,
      });

      await expect(fetchClaims()).rejects.toThrowError(/مطالبة التأمين تالفة/);
    });

    it('fails closed when a single fetched claim is malformed', async () => {
      const corruptDoc = {
        id: 'claim_corrupt_2',
        totalAmount: -500,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(corruptDoc);

      await expect(fetchClaimById('claim_corrupt_2')).rejects.toThrowError(/مطالبة التأمين تالفة/);
    });

    it('updates claim status legally and writes audit log', async () => {
      const existingClaim: InsuranceClaim = {
        id: 'claim_1',
        claimCode: 'CLM-2605-01',
        companyName: 'مصر للتأمين',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        claimDate: '2026-06-01',
        totalPatients: 1,
        totalSessions: 5,
        totalAmount: 1000,
        settledAmount: 0,
        deductions: 0,
        remainingAmount: 1000,
        status: 'submitted',
        patientsData: [],
        createdAt: '2026-06-01T10:00:00Z',
        createdBy: actor.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingClaim);
      const updateDocSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue(undefined);
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit_123');

      const updated = await updateClaimStatus(
        { claimId: 'claim_1', status: 'approved' },
        actor
      );

      expect(updated.status).toBe('approved');
      expect(updateDocSpy).toHaveBeenCalledWith(
        CLAIMS_COLLECTION,
        'claim_1',
        expect.objectContaining({ status: 'approved' })
      );
      expect(auditSpy).toHaveBeenCalled();
    });

    it('blocks voiding a claim if it has active settled amounts', async () => {
      const partiallySettledClaim: InsuranceClaim = {
        id: 'claim_2',
        claimCode: 'CLM-2605-02',
        companyName: 'مصر للتأمين',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        claimDate: '2026-06-01',
        totalPatients: 1,
        totalSessions: 5,
        totalAmount: 1000,
        settledAmount: 500,
        deductions: 0,
        remainingAmount: 500,
        status: 'partially_settled',
        patientsData: [],
        createdAt: '2026-06-01T10:00:00Z',
        createdBy: actor.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(partiallySettledClaim);

      await expect(
        voidInsuranceClaim({ claimId: 'claim_2', reason: 'إلغاء تجريبي' }, actor)
      ).rejects.toThrowError(/لا يمكن إلغاء مطالبة مسددة أو محصلة جزئياً/);
    });
  });

  describe('Strict Financial Validation — Fail Closed (Section 20)', () => {
    it('fails closed when calculating patient item totals with negative or non-finite inputs', () => {
      expect(() => calculatePatientItemTotals(-1, 150, 0)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
      expect(() => calculatePatientItemTotals(1.5, 150, 0)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
      expect(() => calculatePatientItemTotals(5, -100, 0)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
      expect(() => calculatePatientItemTotals(5, NaN, 0)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
      expect(() => calculatePatientItemTotals(5, 150, -50)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
      expect(() => calculatePatientItemTotals(5, 150, Infinity)).toThrowError(
        /بيانات حساب الجلسات أو الأسعار في المطالبة غير صالحة/
      );
    });

    it('fails closed when calculating aggregate claim totals with invalid patient items', () => {
      const corruptPatient: ClaimPatientItem = {
        claimItemId: 'bad_1',
        patientId: 'p_1',
        patientName: 'مريض',
        attendedSessions: [],
        sessionCount: -3, // Invalid negative
        sessionRate: 150,
        sessionsCost: 450,
        total: 450,
      };

      expect(() => calculateClaimTotals([corruptPatient])).toThrowError(
        /بيانات المرضى في المطالبة تحتوي على قيم مالية تالفة/
      );

      const corruptTotalPatient: ClaimPatientItem = {
        claimItemId: 'bad_2',
        patientId: 'p_2',
        patientName: 'مريض 2',
        attendedSessions: [],
        sessionCount: 2,
        sessionRate: 150,
        sessionsCost: 300,
        total: NaN, // Corrupt NaN total
      };

      expect(() => calculateClaimTotals([corruptTotalPatient])).toThrowError(
        /بيانات المرضى في المطالبة تحتوي على قيم مالية تالفة/
      );
    });

    it('fails schema validation on corrupt or negative financial values', () => {
      const baseValidClaim = {
        id: 'claim_val_1',
        claimCode: 'CLM-2610-01',
        companyName: 'مصر للتأمين',
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        claimDate: '2026-10-31',
        totalPatients: 1,
        totalSessions: 1,
        totalAmount: 1000,
        settledAmount: 0,
        deductions: 0,
        remainingAmount: 1000,
        status: 'submitted',
        patientsData: [],
        createdAt: '2026-10-31T10:00:00Z',
        createdBy: actor.uid,
      };

      // Negative totalAmount
      expect(
        insuranceClaimSchema.safeParse({ ...baseValidClaim, totalAmount: -100 }).success
      ).toBe(false);

      // NaN totalAmount
      expect(
        insuranceClaimSchema.safeParse({ ...baseValidClaim, totalAmount: NaN }).success
      ).toBe(false);

      // Negative settledAmount
      expect(
        insuranceClaimSchema.safeParse({ ...baseValidClaim, settledAmount: -50 }).success
      ).toBe(false);

      // Negative deductions
      expect(
        insuranceClaimSchema.safeParse({ ...baseValidClaim, deductions: -10 }).success
      ).toBe(false);

      // Negative remainingAmount
      expect(
        insuranceClaimSchema.safeParse({ ...baseValidClaim, remainingAmount: -5 }).success
      ).toBe(false);

      // Impossible relationship: settledAmount + deductions exceeds totalAmount
      expect(
        insuranceClaimSchema.safeParse({
          ...baseValidClaim,
          settledAmount: 800,
          deductions: 300, // 800 + 300 = 1100 > 1000
          remainingAmount: 0,
        }).success
      ).toBe(false);

      // Impossible relationship: remainingAmount does not equal totalAmount - (settled + deductions)
      expect(
        insuranceClaimSchema.safeParse({
          ...baseValidClaim,
          settledAmount: 200,
          deductions: 100,
          remainingAmount: 500, // Should be 700!
        }).success
      ).toBe(false);
    });

    it('fails closed in fetchClaimById when totalAmount or settledAmount is corrupt non-numeric', async () => {
      const corruptDoc = {
        id: 'claim_corrupt_str',
        claimCode: 'CLM-2610-01',
        companyName: 'مصر للتأمين',
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        claimDate: '2026-10-31',
        totalPatients: 1,
        totalSessions: 1,
        totalAmount: 'INVALID_AMOUNT', // Not a number
        settledAmount: 0,
        deductions: 0,
        remainingAmount: 1000,
        status: 'submitted',
        patientsData: [],
        createdAt: '2026-10-31T10:00:00Z',
        createdBy: actor.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(corruptDoc);

      await expect(fetchClaimById('claim_corrupt_str')).rejects.toThrowError(
        /مطالبة التأمين تالفة/
      );
    });
  });

  describe('Claim Creation Idempotency (Section 17 & 21)', () => {
    it('returns existing claim without allocating a second sequence when idempotencyKey is reused', async () => {
      const existingClaim: InsuranceClaim = {
        id: 'claim_idem_1',
        claimCode: 'CLM-2610-01',
        companyName: 'مصر للتأمين',
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        claimDate: '2026-10-31',
        totalPatients: 1,
        totalSessions: 2,
        totalAmount: 300,
        settledAmount: 0,
        deductions: 0,
        remainingAmount: 300,
        status: 'submitted',
        patientsData: [],
        createdAt: '2026-10-31T10:00:00Z',
        createdBy: actor.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingClaim);
      const createDocSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      const result = await createInsuranceClaim(
        {
          idempotencyKey: 'claim_idem_1',
          companyName: 'مصر للتأمين',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          claimDate: '2026-10-31',
          patientsData: [
            {
              claimItemId: 'item_1',
              patientId: 'p_1',
              patientName: 'مريض',
              attendedSessions: [],
              sessionCount: 2,
              sessionRate: 150,
              sessionsCost: 300,
              total: 300,
            },
          ],
        },
        actor
      );

      expect(result.id).toBe('claim_idem_1');
      expect(result.claimCode).toBe('CLM-2610-01');
      // Must not call createDocument again
      expect(createDocSpy).not.toHaveBeenCalled();
    });
  });

  describe('Claim Counter Firestore Security Rules Invariant (Section 22)', () => {
    it('enforces strict permissions and increment-only semantics for /meta/{metaId}', () => {
      const rulesPath = path.resolve(__dirname, '../../firestore.rules');
      const rulesContent = fs.readFileSync(rulesPath, 'utf-8');

      const metaBlock = rulesContent.slice(
        rulesContent.indexOf('match /meta/{metaId}'),
        rulesContent.indexOf('match /clinic_settings/{settingId}')
      );

      // 1. Read restricted to Admin and Receptionist
      expect(metaBlock).toContain('allow read: if isUserActive() && (isAdmin() || isReceptionist());');

      // 2. Create restricted to claims_counter regex with positive integer
      expect(metaBlock).toContain("metaId.matches('^claims_counter_[0-9]{4}$')");
      expect(metaBlock).toContain('request.resource.data.currentSequence is int');
      expect(metaBlock).toContain('request.resource.data.currentSequence >= 1');

      // 3. Update restricted to strict increment by exactly 1
      expect(metaBlock).toContain(
        'request.resource.data.currentSequence == resource.data.currentSequence + 1'
      );
      expect(metaBlock).toContain(
        'request.resource.data.monthKey == resource.data.monthKey'
      );

      // 4. Deletion permanently forbidden
      expect(metaBlock).toContain('allow delete: if false;');
    });
  });
});
