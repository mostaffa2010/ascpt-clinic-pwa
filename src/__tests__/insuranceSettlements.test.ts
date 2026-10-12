import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  validateSettlementAgainstClaim,
  reconcileClaimSettlements,
} from '@/features/insurance/services/claimLifecycleEngine';
import {
  recordInsuranceSettlementInputSchema,
} from '@/features/insurance/schemas/insuranceSettlementSchemas';
import {
  recordInsuranceSettlement,
  recoverInsuranceSettlementReconciliation,
  voidInsuranceSettlement,
  fetchSettlements,
  fetchSettlementById,
  SETTLEMENTS_COLLECTION,
  TRANSACTIONS_COLLECTION,
} from '@/features/insurance/api/insuranceSettlementsApi';
import { CLAIMS_COLLECTION } from '@/features/insurance/api/insuranceClaimsApi';
import { calculateDailyCashDrawer } from '@/features/finance/services/cashDrawerCalculator';
import { aggregateMonthlyFinancialReport } from '@/features/finance/services/financialAggregator';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type { InsuranceClaim } from '@/features/insurance/types/insuranceClaimTypes';
import type { InsuranceSettlement } from '@/features/insurance/types/insuranceSettlementTypes';
import type { FinancialTransaction } from '@/features/finance/types/financeTypes';

describe('Insurance Settlements & Financial Consistency Hardening', () => {
  const actor = {
    uid: 'reception-user-1',
    name: 'موظف الخزينة أ',
    role: 'receptionist',
  };

  const actorB = {
    uid: 'reception-user-2',
    name: 'موظف الخزينة ب',
    role: 'receptionist',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Settlement Schemas and Validations', () => {
    it('validates a correct settlement input without deductions', () => {
      const valid = {
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-05',
        paymentMethod: 'bank',
        grossAmount: 5000,
        deductions: 0,
      };

      const parsed = recordInsuranceSettlementInputSchema.parse(valid);
      expect(parsed.grossAmount).toBe(5000);
      expect(parsed.deductions).toBe(0);
    });

    it('rejects settlement input when deductions exceed gross amount', () => {
      const invalid = {
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-05',
        paymentMethod: 'bank',
        grossAmount: 5000,
        deductions: 6000,
        deductionReason: 'استقطاعات',
      };

      expect(() => recordInsuranceSettlementInputSchema.parse(invalid)).toThrowError(
        /قيمة الخصومات لا يمكن أن تتجاوز/
      );
    });

    it('requires deductionReason when deductions > 0', () => {
      const invalid = {
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-05',
        paymentMethod: 'bank',
        grossAmount: 5000,
        deductions: 500,
        deductionReason: '',
      };

      expect(() => recordInsuranceSettlementInputSchema.parse(invalid)).toThrowError(
        /يرجى كتابة سبب الخصم/
      );
    });
  });

  describe('Domain Reconciliation and Over-settlement Protection', () => {
    const baseClaim: InsuranceClaim = {
      id: 'claim_1',
      claimCode: 'CLM-2605-01',
      companyName: 'نقابة المهندسين',
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      claimDate: '2026-06-01',
      totalPatients: 2,
      totalSessions: 10,
      totalAmount: 3000,
      settledAmount: 0,
      deductions: 0,
      remainingAmount: 3000,
      status: 'submitted',
      patientsData: [],
      createdAt: '2026-06-01T10:00:00Z',
      createdBy: 'u1',
    };

    it('prevents over-settlement beyond remaining claim balance', () => {
      const check1 = validateSettlementAgainstClaim(baseClaim, 3500, 0);
      expect(check1.valid).toBe(false);
      expect(check1.error).toMatch(/يتجاوز الرصيد المتبقي/);

      const check2 = validateSettlementAgainstClaim(baseClaim, 2000, 0);
      expect(check2.valid).toBe(true);
    });

    it('reconciles partial settlement and moves claim to partially_settled', () => {
      const settlements: InsuranceSettlement[] = [
        {
          id: 'set_1',
          companyName: 'نقابة المهندسين',
          claimPeriod: '2026-05',
          settlementDate: '2026-06-05',
          paymentMethod: 'bank',
          grossAmount: 1500,
          deductions: 100,
          netAmount: 1400,
          status: 'posted',
          createdAt: '2026-06-05T10:00:00Z',
          createdBy: 'u1',
        },
      ];

      const res = reconcileClaimSettlements(baseClaim, settlements);
      expect(res.settledAmount).toBe(1400);
      expect(res.deductions).toBe(100);
      expect(res.remainingAmount).toBe(1500); // 3000 - (1400 + 100)
      expect(res.status).toBe('partially_settled');
    });

    it('reconciles full settlement and marks claim as settled', () => {
      const settlements: InsuranceSettlement[] = [
        {
          id: 'set_1',
          companyName: 'نقابة المهندسين',
          claimPeriod: '2026-05',
          settlementDate: '2026-06-05',
          paymentMethod: 'bank',
          grossAmount: 3000,
          deductions: 200,
          netAmount: 2800,
          status: 'posted',
          createdAt: '2026-06-05T10:00:00Z',
          createdBy: 'u1',
        },
      ];

      const res = reconcileClaimSettlements(baseClaim, settlements);
      expect(res.settledAmount).toBe(2800);
      expect(res.deductions).toBe(200);
      expect(res.remainingAmount).toBe(0);
      expect(res.status).toBe('settled');
    });
  });

  describe('Settlement Creation, Compensation & Idempotency (Invariants A, B, C)', () => {
    const targetClaim: InsuranceClaim = {
      id: 'claim_1',
      claimCode: 'CLM-2605-01',
      companyName: 'نقابة المهندسين',
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      claimDate: '2026-06-01',
      totalPatients: 2,
      totalSessions: 10,
      totalAmount: 2000,
      settledAmount: 0,
      deductions: 0,
      remainingAmount: 2000,
      status: 'submitted',
      patientsData: [],
      createdAt: '2026-06-01T10:00:00Z',
      createdBy: 'u1',
    };

    it('Invariant A: Tripartite consistency on successful settlement creation', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return targetClaim;
        if (coll === SETTLEMENTS_COLLECTION) return null; // not exist yet
        return null;
      });

      const createDocSpy = vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValue('doc_id');
      const updateDocSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue(undefined);
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit_123');

      const input = {
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank' as const,
        grossAmount: 2000,
        deductions: 100,
        deductionReason: 'دمغة وضريبة',
      };

      const settlement = await recordInsuranceSettlement(input, actor);

      expect(settlement.netAmount).toBe(1900);
      expect(settlement.status).toBe('posted');

      // 1. Financial transaction created
      expect(createDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        expect.objectContaining({
          type: 'insurance_settlement',
          amount: 1900,
          paymentMethod: 'bank',
          status: 'posted',
        }),
        expect.stringMatching(/^tx_settlement_/)
      );

      // 2. Settlement doc created
      expect(createDocSpy).toHaveBeenCalledWith(
        SETTLEMENTS_COLLECTION,
        expect.objectContaining({
          grossAmount: 2000,
          deductions: 100,
          netAmount: 1900,
        }),
        expect.any(String)
      );

      // 3. Claim reconciled
      expect(updateDocSpy).toHaveBeenCalledWith(
        CLAIMS_COLLECTION,
        'claim_1',
        expect.objectContaining({
          settledAmount: 1900,
          deductions: 100,
          remainingAmount: 0,
          status: 'settled',
        })
      );

      expect(auditSpy).toHaveBeenCalled();
    });

    it('Invariant B1: Cleans up orphaned financial transaction if settlement write fails', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return targetClaim;
        return null;
      });

      vi.spyOn(firestoreAdapter, 'createDocument').mockImplementation(async (coll) => {
        if (coll === TRANSACTIONS_COLLECTION) return 'tx_123';
        if (coll === SETTLEMENTS_COLLECTION) throw new Error('Firestore write settlement error');
        return 'doc_id';
      });

      const deleteDocSpy = vi.spyOn(firestoreAdapter, 'deleteDocument').mockResolvedValue(undefined);

      const input = {
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank' as const,
        grossAmount: 1000,
        deductions: 0,
      };

      await expect(recordInsuranceSettlement(input, actor)).rejects.toThrowError(
        /Firestore write settlement error/
      );

      // Verified compensation deletion of the orphaned transaction
      expect(deleteDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        expect.stringMatching(/^tx_settlement_/)
      );
    });

    it('Invariant B2: Fails closed with explicit error if claim reconciliation fails', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return targetClaim;
        return null;
      });

      vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValue('doc_id');
      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValue(
        new Error('Network failure updating claim')
      );

      const input = {
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank' as const,
        grossAmount: 1000,
        deductions: 0,
      };

      await expect(recordInsuranceSettlement(input, actor)).rejects.toThrowError(
        /تم تسجيل الحركة المالية وسند التحصيل، ولكن تعذر تحديث رصيد المطالبة/
      );
    });

    it('Invariant C: Idempotent retry with existing key returns completed settlement without duplicates', async () => {
      const existingSettlement: InsuranceSettlement = {
        id: 'set_idempotent_1',
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank',
        grossAmount: 1000,
        deductions: 0,
        netAmount: 1000,
        status: 'posted',
        createdAt: '2026-06-10T10:00:00Z',
        createdBy: actor.uid,
      };

      const alreadyReconciledClaim: InsuranceClaim = {
        ...targetClaim,
        settledAmount: 1000,
        settlementIds: ['set_idempotent_1'],
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === SETTLEMENTS_COLLECTION && id === 'set_idempotent_1') return existingSettlement;
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return alreadyReconciledClaim;
        return null;
      });

      const createDocSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      const input = {
        idempotencyKey: 'set_idempotent_1',
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank' as const,
        grossAmount: 1000,
        deductions: 0,
      };

      const result = await recordInsuranceSettlement(input, actor);

      expect(result.id).toBe('set_idempotent_1');
      // No duplicate financial transactions written
      expect(createDocSpy).not.toHaveBeenCalled();
    });

    it('Invariant C2: Rejects retrying or reusing an already voided settlement ID', async () => {
      const voidedSettlement: InsuranceSettlement = {
        id: 'set_voided_1',
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank',
        grossAmount: 1000,
        deductions: 0,
        netAmount: 1000,
        status: 'voided',
        createdAt: '2026-06-10T10:00:00Z',
        createdBy: actor.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === SETTLEMENTS_COLLECTION && id === 'set_voided_1') return voidedSettlement;
        return null;
      });

      const input = {
        idempotencyKey: 'set_voided_1',
        claimId: 'claim_1',
        companyName: 'نقابة المهندسين',
        claimPeriod: 'شهر 2026-05',
        settlementDate: '2026-06-10',
        paymentMethod: 'bank' as const,
        grossAmount: 1000,
        deductions: 0,
      };

      await expect(recordInsuranceSettlement(input, actor)).rejects.toThrowError(
        /سند التحصيل ملغي مسبقاً ولا يمكن إعادة تفعيله/
      );
    });
  });

  describe('Voiding Consistency & Fail-Closed Behavior (Invariants D & E)', () => {
    const settlement: InsuranceSettlement = {
      id: 'set_1',
      claimId: 'claim_1',
      claimCode: 'CLM-2605-01',
      companyName: 'نقابة المهندسين',
      claimPeriod: 'شهر 2026-05',
      settlementDate: '2026-06-10',
      paymentMethod: 'bank',
      grossAmount: 2000,
      deductions: 100,
      netAmount: 1900,
      status: 'posted',
      financialTransactionId: 'tx_settlement_set_1',
      createdAt: '2026-06-10T10:00:00Z',
      createdBy: actor.uid,
    };

    const parentClaim: InsuranceClaim = {
      id: 'claim_1',
      claimCode: 'CLM-2605-01',
      companyName: 'نقابة المهندسين',
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      claimDate: '2026-06-01',
      totalPatients: 2,
      totalSessions: 10,
      totalAmount: 2000,
      settledAmount: 1900,
      deductions: 100,
      remainingAmount: 0,
      status: 'settled',
      settlementIds: ['set_1'],
      patientsData: [],
      createdAt: '2026-06-01T10:00:00Z',
      createdBy: 'u1',
    };

    it('Invariant D: Successfully voids settlement, voids financial transaction, and reconciles claim', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === SETTLEMENTS_COLLECTION && id === 'set_1') return settlement;
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return parentClaim;
        if (coll === TRANSACTIONS_COLLECTION && id === 'tx_settlement_set_1') {
          return { id: 'tx_settlement_set_1', status: 'posted' };
        }
        return null;
      });

      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [settlement],
        lastDoc: null,
      });

      const updateDocSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue(undefined);
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit_123');

      await voidInsuranceSettlement(
        { settlementId: 'set_1', reason: 'إلغاء لخطأ في القيد' },
        actor
      );

      // 1. Financial transaction voided
      expect(updateDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        'tx_settlement_set_1',
        expect.objectContaining({ status: 'voided' })
      );

      // 2. Settlement doc voided
      expect(updateDocSpy).toHaveBeenCalledWith(
        SETTLEMENTS_COLLECTION,
        'set_1',
        expect.objectContaining({ status: 'voided' })
      );

      // 3. Claim balance recalculated back to 0 settled
      expect(updateDocSpy).toHaveBeenCalledWith(
        CLAIMS_COLLECTION,
        'claim_1',
        expect.objectContaining({
          settledAmount: 0,
          deductions: 0,
          remainingAmount: 2000,
          status: 'approved',
        })
      );

      expect(auditSpy).toHaveBeenCalled();
    });

    it('Invariant E: Fails closed if voiding financial transaction fails (no false settlement void)', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === SETTLEMENTS_COLLECTION && id === 'set_1') return settlement;
        if (coll === TRANSACTIONS_COLLECTION && id === 'tx_settlement_set_1') {
          return { id: 'tx_settlement_set_1', status: 'posted' };
        }
        return null;
      });

      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValue(
        new Error('Permission denied on financial transaction void')
      );

      await expect(
        voidInsuranceSettlement({ settlementId: 'set_1', reason: 'إلغاء' }, actor)
      ).rejects.toThrowError(/فشل إلغاء الحركة المالية المرتبطة بسند التحصيل/);
    });
  });

  describe('Recovery by Different Authorized Staff Member (Invariant F)', () => {
    const unReconciledClaim: InsuranceClaim = {
      id: 'claim_1',
      claimCode: 'CLM-2605-01',
      companyName: 'نقابة المهندسين',
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      claimDate: '2026-06-01',
      totalPatients: 2,
      totalSessions: 10,
      totalAmount: 2000,
      settledAmount: 0,
      deductions: 0,
      remainingAmount: 2000,
      status: 'submitted',
      settlementIds: [],
      patientsData: [],
      createdAt: '2026-06-01T10:00:00Z',
      createdBy: 'u1',
    };

    const settlementCreatedByActorA: InsuranceSettlement = {
      id: 'set_1',
      claimId: 'claim_1',
      companyName: 'نقابة المهندسين',
      claimPeriod: 'شهر 2026-05',
      settlementDate: '2026-06-10',
      paymentMethod: 'bank',
      grossAmount: 2000,
      deductions: 100,
      netAmount: 1900,
      status: 'posted',
      createdAt: '2026-06-10T10:00:00Z',
      createdBy: actor.uid, // Created by Receptionist A
    };

    it('allows Receptionist B (different UID) to safely recover and reconcile the claim', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === SETTLEMENTS_COLLECTION && id === 'set_1') return settlementCreatedByActorA;
        if (coll === CLAIMS_COLLECTION && id === 'claim_1') return unReconciledClaim;
        return null;
      });

      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [settlementCreatedByActorA],
        lastDoc: null,
      });

      const updateDocSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue(undefined);
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit_123');

      // Actor B (different staff member) executes recovery
      const res = await recoverInsuranceSettlementReconciliation('set_1', actorB);

      expect(res.recovered).toBe(true);
      expect(res.claim?.settledAmount).toBe(1900);
      expect(res.claim?.status).toBe('settled');

      expect(updateDocSpy).toHaveBeenCalledWith(
        CLAIMS_COLLECTION,
        'claim_1',
        expect.objectContaining({
          settledAmount: 1900,
          deductions: 100,
          status: 'settled',
        })
      );

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: actorB.uid,
          actionType: 'insurance_settlement_reconcile_recovery',
        })
      );
    });

    it('rejects recovery attempted by unauthorized role (e.g. doctor)', async () => {
      const doctorActor = { uid: 'doc_1', name: 'د. كريم', role: 'doctor' };
      await expect(
        recoverInsuranceSettlementReconciliation('set_1', doctorActor)
      ).rejects.toThrowError(/ليس لديك صلاحية استرداد أو تسوية سندات التأمين/);
    });
  });

  describe('Malformed Data Fails Closed (Invariant G)', () => {
    it('fails closed when fetched settlement document is malformed instead of skipping', async () => {
      const corruptSettlement = {
        id: 'set_corrupt_1',
        grossAmount: -500, // Invalid negative
        status: 'posted',
      };

      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [corruptSettlement as unknown as InsuranceSettlement],
        lastDoc: null,
      });

      await expect(fetchSettlements()).rejects.toThrowError(/سند تحصيل التأمين تالف/);
    });

    it('fails closed when a single fetched settlement is malformed', async () => {
      const corruptSettlement = {
        id: 'set_corrupt_2',
        companyName: 'تأمين',
        grossAmount: -100,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(corruptSettlement);

      await expect(fetchSettlementById('set_corrupt_2')).rejects.toThrowError(
        /سند تحصيل التأمين تالف/
      );
    });
  });

  describe('Cash Drawer & Monthly Report Financial Integration', () => {
    it('includes cash insurance settlements in daily cash drawer calculations', () => {
      const date = '2026-06-15';
      const transactions: FinancialTransaction[] = [
        {
          id: 'tx_pay_1',
          type: 'patient_payment',
          amount: 500,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: `${date}T10:00:00Z`,
          createdAt: `${date}T10:00:00Z`,
          createdBy: 'u1',
        },
        // Cash insurance settlement
        {
          id: 'tx_settle_cash',
          type: 'insurance_settlement',
          amount: 1200,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: `${date}T12:00:00Z`,
          createdAt: `${date}T12:00:00Z`,
          createdBy: 'u1',
        },
        // Bank insurance settlement (non-cash)
        {
          id: 'tx_settle_bank',
          type: 'insurance_settlement',
          amount: 3000,
          paymentMethod: 'bank',
          status: 'posted',
          date,
          occurredAt: `${date}T13:00:00Z`,
          createdAt: `${date}T13:00:00Z`,
          createdBy: 'u1',
        },
      ];

      const drawer = calculateDailyCashDrawer(date, transactions, []);

      // expectedCash = 500 + 1200 = 1700
      expect(drawer.cashPayments).toBe(500);
      expect(drawer.cashInsuranceSettlements).toBe(1200);
      expect(drawer.nonCashInsuranceSettlements).toBe(3000);
      expect(drawer.expectedCash).toBe(1700);
    });

    it('includes insurance settlements in monthly aggregated revenue report', () => {
      const transactions: FinancialTransaction[] = [
        {
          id: 'tx_1',
          type: 'patient_payment',
          amount: 1000,
          paymentMethod: 'cash',
          status: 'posted',
          date: '2026-06-01',
          occurredAt: '2026-06-01T10:00:00Z',
          createdAt: '2026-06-01T10:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'tx_2',
          type: 'insurance_settlement',
          amount: 2500,
          paymentMethod: 'bank',
          status: 'posted',
          date: '2026-06-15',
          occurredAt: '2026-06-15T10:00:00Z',
          createdAt: '2026-06-15T10:00:00Z',
          createdBy: 'u1',
        },
      ];

      const report = aggregateMonthlyFinancialReport(2026, 6, transactions, []);

      expect(report.grossIncome).toBe(3500);
      expect(report.insuranceIncome).toBe(2500);
      expect(report.netOperationalResult).toBe(3500);
    });
  });
});
