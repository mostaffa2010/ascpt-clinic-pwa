import { describe, it, expect, vi, beforeEach } from 'vitest';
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
});
