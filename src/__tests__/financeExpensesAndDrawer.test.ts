import { describe, it, expect, vi, beforeEach } from 'vitest';
import { calculateDailyCashDrawer } from '@/features/finance/services/cashDrawerCalculator';
import {
  createExpense,
  voidExpense,
  EXPENSES_COLLECTION,
} from '@/features/finance/api/expensesApi';
import {
  recordCashHandoff,
  CASH_HANDOFFS_COLLECTION,
} from '@/features/finance/api/cashHandoffApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type {
  FinancialTransaction,
  ClinicExpense,
  CashHandoff,
} from '@/features/finance/types/financeTypes';

describe('Expenses & Cash Drawer Calculations', () => {
  const actor = {
    uid: 'admin-user-1',
    name: 'مدير العيادة',
    role: 'admin',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('calculateDailyCashDrawer pure service', () => {
    const date = '2026-05-20';

    it('accurately calculates expected cash by summing cash payments and subtracting cash expenses', () => {
      const transactions: FinancialTransaction[] = [
        {
          id: 'tx_1',
          type: 'patient_payment',
          amount: 200,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: '2026-05-20T10:00:00Z',
          createdAt: '2026-05-20T10:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'tx_2',
          type: 'patient_payment',
          amount: 300,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: '2026-05-20T11:00:00Z',
          createdAt: '2026-05-20T11:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'tx_3',
          type: 'patient_payment',
          amount: 400,
          paymentMethod: 'contract', // Non-cash!
          status: 'posted',
          date,
          occurredAt: '2026-05-20T12:00:00Z',
          createdAt: '2026-05-20T12:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'tx_4',
          type: 'patient_payment',
          amount: 250,
          paymentMethod: 'insurance', // Non-cash!
          status: 'posted',
          date,
          occurredAt: '2026-05-20T13:00:00Z',
          createdAt: '2026-05-20T13:00:00Z',
          createdBy: 'u1',
        },
      ];

      const expenses: ClinicExpense[] = [
        {
          id: 'exp_1',
          amount: 100,
          category: 'مستلزمات طبية',
          description: 'شراء كحول',
          paymentMethod: 'cash', // Reduces physical drawer
          date,
          status: 'posted',
          occurredAt: '2026-05-20T14:00:00Z',
          createdAt: '2026-05-20T14:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'exp_2',
          amount: 500,
          category: 'صيانة',
          description: 'صيانة تكييف',
          paymentMethod: 'bank', // Bank transfer: does NOT reduce physical drawer!
          date,
          status: 'posted',
          occurredAt: '2026-05-20T15:00:00Z',
          createdAt: '2026-05-20T15:00:00Z',
          createdBy: 'u1',
        },
      ];

      const drawer = calculateDailyCashDrawer(date, transactions, expenses, null);

      expect(drawer.cashPayments).toBe(500); // 200 + 300
      expect(drawer.cashExpenses).toBe(100); // 100 cash only
      expect(drawer.expectedCash).toBe(400); // 500 - 100
      expect(drawer.contractPayments).toBe(400);
      expect(drawer.insurancePayments).toBe(250);
      expect(drawer.totalTransactionsCount).toBe(4);
      expect(drawer.handoffStatus).toBe('open');
    });

    it('strictly excludes voided transactions and voided expenses from drawer totals', () => {
      const transactions: FinancialTransaction[] = [
        {
          id: 'tx_valid',
          type: 'patient_payment',
          amount: 300,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: '2026-05-20T10:00:00Z',
          createdAt: '2026-05-20T10:00:00Z',
          createdBy: 'u1',
        },
        {
          id: 'tx_voided',
          type: 'patient_payment',
          amount: 1000,
          paymentMethod: 'cash',
          status: 'voided', // Should be completely excluded!
          date,
          occurredAt: '2026-05-20T10:00:00Z',
          createdAt: '2026-05-20T10:00:00Z',
          createdBy: 'u1',
        },
      ];

      const expenses: ClinicExpense[] = [
        {
          id: 'exp_voided',
          amount: 200,
          category: 'بوفيه ونظافة',
          description: 'مصروف ملغي',
          paymentMethod: 'cash',
          date,
          status: 'voided', // Should be completely excluded!
          occurredAt: '2026-05-20T12:00:00Z',
          createdAt: '2026-05-20T12:00:00Z',
          createdBy: 'u1',
        },
      ];

      const drawer = calculateDailyCashDrawer(date, transactions, expenses, null);

      expect(drawer.cashPayments).toBe(300);
      expect(drawer.cashExpenses).toBe(0);
      expect(drawer.expectedCash).toBe(300);
    });

    it('reconciles custody handoff and flags surplus or deficit difference', () => {
      const transactions: FinancialTransaction[] = [
        {
          id: 'tx_1',
          type: 'patient_payment',
          amount: 500,
          paymentMethod: 'cash',
          status: 'posted',
          date,
          occurredAt: '2026-05-20T10:00:00Z',
          createdAt: '2026-05-20T10:00:00Z',
          createdBy: 'u1',
        },
      ];

      const handoff: CashHandoff = {
        id: date,
        date,
        expectedCash: 500,
        actualCash: 480, // 20 EGP deficit
        difference: -20,
        handedBy: 'أحمد',
        handedByUid: 'u1',
        time: '21:00',
        handedAt: '2026-05-20T21:00:00Z',
        status: 'confirmed',
      };

      const drawer = calculateDailyCashDrawer(date, transactions, [], handoff);

      expect(drawer.handoffStatus).toBe('handed_over');
      expect(drawer.handoff?.actualCash).toBe(480);
      expect(drawer.handoff?.difference).toBe(-20);
    });
  });

  describe('Expenses API layer', () => {
    it('creates an expense and logs audit event', async () => {
      const createDocSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('exp_123');

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-3');

      const expense = await createExpense(
        {
          amount: 75,
          category: 'بوفيه ونظافة',
          description: 'شراء شاي وسكر للعيادة',
          paymentMethod: 'cash',
          date: '2026-05-20',
        },
        actor
      );

      expect(expense.amount).toBe(75);
      expect(expense.status).toBe('posted');
      expect(expense.createdBy).toBe(actor.uid);
      expect(createDocSpy).toHaveBeenCalledWith(
        EXPENSES_COLLECTION,
        expect.objectContaining({ amount: 75 }),
        expect.any(String)
      );
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'CLINIC_EXPENSE_CREATED',
          userId: actor.uid,
        })
      );
    });

    it('voids an expense properly', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'exp_123',
        category: 'بوفيه ونظافة',
        amount: 75,
        status: 'posted',
        description: 'شراء شاي',
        date: '2026-05-20',
        paymentMethod: 'cash',
        occurredAt: '2026-05-20T10:00:00Z',
        createdAt: '2026-05-20T10:00:00Z',
        createdBy: 'u1',
      });

      const updateDocSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValue(undefined);

      vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValue('audit-void');

      await voidExpense(
        {
          expenseId: 'exp_123',
          reason: 'تسجيل مكرر بالخطأ',
        },
        actor
      );

      expect(updateDocSpy).toHaveBeenCalledWith(
        EXPENSES_COLLECTION,
        'exp_123',
        expect.objectContaining({
          status: 'voided',
          voidedBy: actor.uid,
          voidReason: 'تسجيل مكرر بالخطأ',
        })
      );
    });
  });

  describe('Cash Handoff API layer', () => {
    it('records cash handoff and accurately calculates difference', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      const createDocSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('2026-05-20');

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-4');

      const handoff = await recordCashHandoff(
        {
          date: '2026-05-20',
          actualCash: 520,
          notes: 'يوجد 20 ج فكة زيادة بالدرج',
        },
        500, // Expected
        actor
      );

      expect(handoff.date).toBe('2026-05-20');
      expect(handoff.expectedCash).toBe(500);
      expect(handoff.actualCash).toBe(520);
      expect(handoff.difference).toBe(20);
      expect(handoff.handedBy).toBe(actor.name);
      expect(createDocSpy).toHaveBeenCalledWith(
        CASH_HANDOFFS_COLLECTION,
        expect.objectContaining({ difference: 20 }),
        '2026-05-20'
      );
      expect(auditSpy).toHaveBeenCalled();
    });
  });
});
