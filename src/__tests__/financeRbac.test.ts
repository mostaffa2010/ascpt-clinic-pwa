import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ALL_ROLES, ROLE_PERMISSIONS, hasPermission } from '@/features/auth/types/permissions';
import {
  postPatientPayment,
  voidTransaction,
} from '@/features/finance/api/transactionsApi';
import {
  createExpense,
  voidExpense,
} from '@/features/finance/api/expensesApi';
import { recordCashHandoff } from '@/features/finance/api/cashHandoffApi';
import type { PostPatientPaymentInput } from '@/features/finance/types/financeTypes';

describe('Phase 9.1 Finance RBAC & Capability Boundaries', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Role Definition & Permissions Integrity', () => {
    it('confirms the canonical roles are exactly admin, doctor, and receptionist', () => {
      expect(ALL_ROLES).toEqual(['admin', 'doctor', 'receptionist']);
      // Explicitly verify no fictional accountant role exists
      expect((ALL_ROLES as readonly string[]).includes('accountant')).toBe(false);
    });

    it('verifies admin role has full finance permissions', () => {
      const adminPerms = ROLE_PERMISSIONS.admin;
      expect(adminPerms).toContain('finance:read');
      expect(adminPerms).toContain('finance:write');
      expect(hasPermission(adminPerms, 'finance:read')).toBe(true);
      expect(hasPermission(adminPerms, 'finance:write')).toBe(true);
    });

    it('verifies receptionist role has desk finance write permissions', () => {
      const receptionistPerms = ROLE_PERMISSIONS.receptionist;
      expect(receptionistPerms).toContain('finance:write');
      expect(hasPermission(receptionistPerms, 'finance:write')).toBe(true);
      // Receptionist should not have system management permissions
      expect(hasPermission(receptionistPerms, 'settings:manage')).toBe(false);
      expect(hasPermission(receptionistPerms, 'users:manage')).toBe(false);
    });

    it('verifies doctor role has zero finance write permissions', () => {
      const doctorPerms = ROLE_PERMISSIONS.doctor;
      expect(doctorPerms).not.toContain('finance:read');
      expect(doctorPerms).not.toContain('finance:write');
      expect(hasPermission(doctorPerms, 'finance:write')).toBe(false);
    });
  });

  describe('2. Fail-Closed Authentication Guards on Finance APIs', () => {
    const validPaymentInput: PostPatientPaymentInput = {
      patientId: 'pat-1',
      patientName: 'مريض تجريبي',
      sessionId: 'sess-1',
      doctorId: 'doc-1',
      doctorName: 'د. كريم',
      amount: 150,
      paymentMethod: 'cash',
      date: '2026-05-15',
      programId: 'regular',
      bodyPartsCount: 1,
      entryType: 'session',
    };

    it('rejects postPatientPayment when actor is unauthenticated or missing uid', async () => {
      await expect(
        postPatientPayment(validPaymentInput, { uid: '', name: 'مجهول', role: 'receptionist' })
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء المعاملات المالية.');

      await expect(
        postPatientPayment(validPaymentInput, { uid: '   ', name: 'مجهول', role: 'receptionist' })
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء المعاملات المالية.');
    });

    it('rejects voidTransaction when actor is unauthenticated', async () => {
      await expect(
        voidTransaction(
          { transactionId: 'tx-1', reason: 'إلغاء تجريبي' },
          { uid: '', name: 'مجهول', role: 'admin' }
        )
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء المعاملات المالية.');
    });

    it('rejects createExpense when actor is unauthenticated', async () => {
      await expect(
        createExpense(
          {
            amount: 50,
            category: 'بوفيه',
            description: 'شاي',
            paymentMethod: 'cash',
            date: '2026-05-15',
          },
          { uid: '', name: 'مجهول', role: 'receptionist' }
        )
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء عمليات المصروفات.');
    });

    it('rejects voidExpense when actor is unauthenticated', async () => {
      await expect(
        voidExpense(
          { expenseId: 'exp-1', reason: 'إلغاء تجريبي' },
          { uid: '', name: 'مجهول', role: 'receptionist' }
        )
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء عمليات المصروفات.');
    });

    it('rejects recordCashHandoff when actor is unauthenticated', async () => {
      await expect(
        recordCashHandoff(
          { date: '2026-05-15', actualCash: 500 },
          500,
          { uid: '', name: 'مجهول', role: 'receptionist' }
        )
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لتسليم درج النقدية.');
    });
  });
});
