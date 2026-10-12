import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  postPatientPayment,
  voidTransaction,
  fetchTransactionsByDateRange,
  fetchTransactionForSession,
  TRANSACTIONS_COLLECTION,
} from '@/features/finance/api/transactionsApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as staffApi from '@/features/administration/api/staffApi';
import * as programsApi from '@/features/programs/api/programsApi';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import { AppError } from '@/shared/lib/errors';
import type { PostPatientPaymentInput } from '@/features/finance/types/financeTypes';

describe('Financial Transactions API & Idempotency', () => {
  const actor = {
    uid: 'reception-user-1',
    name: 'أحمد الاستقبال',
    role: 'receptionist',
  };

  const samplePaymentInput: PostPatientPaymentInput = {
    patientId: 'pat-100',
    patientName: 'محمد سعيد',
    sessionId: 'session-200',
    doctorId: 'doc-300',
    doctorName: 'د. يوسف',
    amount: 150,
    paymentMethod: 'cash',
    date: '2026-05-15',
    programId: 'regular',
    bodyPartsCount: 1,
    entryType: 'session',
    notes: 'سداد نقدي في الاستقبال',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('postPatientPayment', () => {
    it('creates financial transaction with deterministic ID and snapshots', async () => {
      // Mock: no existing transaction, and valid existing session
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'session-200',
          patientId: 'pat-100',
          doctorId: 'doc-300',
        });

      // Mock doctor profile & catalog
      vi.spyOn(staffApi, 'fetchDoctorProfile').mockResolvedValueOnce({
        uid: 'doc-300',
        name: 'د. يوسف',
        email: 'youssef@ascpt.com',
        active: true,
        schedule: {
          workingDays: [6, 1, 3],
          shiftStart: '14:00',
          shiftEnd: '21:00',
        },
        rateConfig: {
          seniorityLevel: 'junior',
          canExamine: false,
          examinationRate: 0,
          customProgramRates: {},
          legacyRates: {
            regularSessionRate: 40,
            scoliosisRate: 70,
            hemiplegiaRate: 50,
            quadriplegiaRate: 60,
            pediatricRate: 50,
            specialSessionRate: 80,
          },
        },
      });

      vi.spyOn(programsApi, 'fetchProgramCatalog').mockResolvedValueOnce([
        {
          id: 'regular',
          name: 'جلسة عادية',
          defaultPatientPrice: 150,
          juniorDoctorRate: 40,
          seniorDoctorRate: 55,
          isBuiltIn: true,
          isActive: true,
        },
      ]);

      const createDocSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('tx_session_session-200');

      const updateDocSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValue(undefined);

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-1');

      const tx = await postPatientPayment(samplePaymentInput, actor);

      expect(tx.id).toBe('tx_session_session-200');
      expect(tx.status).toBe('posted');
      expect(tx.amount).toBe(150);
      expect(tx.paymentMethod).toBe('cash');
      expect(tx.pricingSnapshot?.patientPrice).toBe(150);
      expect(tx.pricingSnapshot?.pricingSource).toBe('program_catalog');
      expect(tx.doctorDueSnapshot?.calculatedDue).toBe(40);
      expect(tx.createdBy).toBe(actor.uid);

      // Firestore assertions
      expect(createDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        expect.objectContaining({
          id: 'tx_session_session-200',
          amount: 150,
          status: 'posted',
        }),
        'tx_session_session-200'
      );

      // Session document synchronization assertion
      expect(updateDocSpy).toHaveBeenCalledWith(
        'sessions',
        'session-200',
        expect.objectContaining({
          amountPaid: 150,
          payType: 'cash',
        })
      );

      // Audit log assertion
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'FINANCIAL_PAYMENT_POSTED',
          userId: actor.uid,
        })
      );
    });

    it('rejects duplicate payment submission for already posted session (Idempotency)', async () => {
      // Mock existing posted transaction
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_session-200',
        status: 'posted',
        amount: 150,
      });

      await expect(postPatientPayment(samplePaymentInput, actor)).rejects.toThrow(
        AppError
      );
    });

    it('fails closed when actor is unauthenticated', async () => {
      await expect(
        postPatientPayment(samplePaymentInput, { uid: '', name: '', role: '' })
      ).rejects.toThrow(AppError);
    });
  });

  describe('voidTransaction', () => {
    it('successfully voids an existing transaction and updates session', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_session-200',
        sessionId: 'session-200',
        type: 'patient_payment',
        amount: 150,
        paymentMethod: 'cash',
        date: '2026-05-15',
        occurredAt: '2026-05-15T10:00:00Z',
        createdAt: '2026-05-15T10:00:00Z',
        createdBy: 'user-1',
        status: 'posted',
      });

      const updateDocSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValue(undefined);

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-2');

      await voidTransaction(
        {
          transactionId: 'tx_session_session-200',
          reason: 'خطأ في إدخال المبلغ وتكرار السند',
        },
        actor
      );

      expect(updateDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        'tx_session_session-200',
        expect.objectContaining({
          status: 'voided',
          voidedBy: actor.uid,
          voidReason: 'خطأ في إدخال المبلغ وتكرار السند',
        })
      );

      expect(updateDocSpy).toHaveBeenCalledWith(
        'sessions',
        'session-200',
        expect.objectContaining({
          amountPaid: 0,
        })
      );

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'FINANCIAL_TRANSACTION_VOIDED',
          userId: actor.uid,
        })
      );
    });

    it('rejects voiding an already voided transaction', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_session-200',
        type: 'patient_payment',
        amount: 150,
        paymentMethod: 'cash',
        date: '2026-05-15',
        occurredAt: '2026-05-15T10:00:00Z',
        createdAt: '2026-05-15T10:00:00Z',
        createdBy: 'user-1',
        status: 'voided',
      });

      await expect(
        voidTransaction(
          {
            transactionId: 'tx_session_session-200',
            reason: 'محاولة إعادة الإلغاء',
          },
          actor
        )
      ).rejects.toThrow('تم إلغاء هذه المعاملة المالية بالفعل مسبقاً.');
    });

    it('throws not-found error if transaction does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      await expect(
        voidTransaction(
          {
            transactionId: 'non-existent-tx',
            reason: 'غير موجود',
          },
          actor
        )
      ).rejects.toThrow('المعاملة المالية المطلوب إلغاؤها غير موجودة.');
    });
  });

  describe('fetchTransactionsByDateRange & fetchTransactionForSession', () => {
    it('fetches transactions by date range', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValueOnce({
        docs: [
          {
            id: 'tx_1',
            type: 'patient_payment',
            amount: 200,
            paymentMethod: 'cash',
            status: 'posted',
            date: '2026-05-15',
            occurredAt: '2026-05-15T10:00:00Z',
            createdAt: '2026-05-15T10:00:00Z',
            createdBy: 'user-1',
          },
        ],
        lastDoc: null,
      });

      const list = await fetchTransactionsByDateRange('2026-05-01', '2026-05-31');
      expect(list).toHaveLength(1);
      expect(list[0]?.id).toBe('tx_1');
    });

    it('fetches transaction for session by deterministic ID', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_session-200',
        type: 'patient_payment',
        amount: 150,
        paymentMethod: 'cash',
        status: 'posted',
        date: '2026-05-15',
        occurredAt: '2026-05-15T10:00:00Z',
        createdAt: '2026-05-15T10:00:00Z',
        createdBy: 'user-1',
      });

      const tx = await fetchTransactionForSession('session-200');
      expect(tx).not.toBeNull();
      expect(tx?.id).toBe('tx_session_session-200');
    });
  });
});
