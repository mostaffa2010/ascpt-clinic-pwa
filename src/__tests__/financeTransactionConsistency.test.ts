import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  postPatientPayment,
  voidTransaction,
  TRANSACTIONS_COLLECTION,
} from '@/features/finance/api/transactionsApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as staffApi from '@/features/administration/api/staffApi';
import * as programsApi from '@/features/programs/api/programsApi';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type { PostPatientPaymentInput } from '@/features/finance/types/financeTypes';

describe('Phase 9.1.1 Finance Transaction Consistency & Immutability Hardening', () => {
  const receptionistActor = {
    uid: 'rec-007',
    name: 'سارة الاستقبال',
    role: 'receptionist',
  };

  const samplePaymentInput: PostPatientPaymentInput = {
    patientId: 'pat-555',
    patientName: 'عمر خالد',
    sessionId: 'sess-777',
    doctorId: 'doc-333',
    doctorName: 'د. يوسف',
    amount: 250,
    paymentMethod: 'cash',
    date: '2026-06-01',
    programId: 'regular',
    bodyPartsCount: 1,
    entryType: 'session',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Blocker #1: Payment Session-Sync Compensation & Scenario Handling', () => {
    const mockDoctorAndCatalog = () => {
      vi.spyOn(staffApi, 'fetchDoctorProfile').mockResolvedValue({
        uid: 'doc-333',
        name: 'د. يوسف',
        email: 'youssef@ascpt.com',
        active: true,
        schedule: { workingDays: [1, 2], shiftStart: '10:00', shiftEnd: '18:00' },
        rateConfig: {
          seniorityLevel: 'junior',
          canExamine: false,
          examinationRate: 0,
          customProgramRates: {},
          legacyRates: {
            regularSessionRate: 50,
            scoliosisRate: 80,
            hemiplegiaRate: 60,
            quadriplegiaRate: 70,
            pediatricRate: 60,
            specialSessionRate: 90,
          },
        },
      });

      vi.spyOn(programsApi, 'fetchProgramCatalog').mockResolvedValue([
        {
          id: 'regular',
          name: 'جلسة عادية',
          defaultPatientPrice: 250,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
          isActive: true,
        },
      ]);
    };

    it('Scenario A: Rejects duplicate payment submission when session is already synced', async () => {
      // 1. Transaction exists
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          amount: 250,
          paymentMethod: 'cash',
          date: '2026-06-01',
          occurredAt: '2026-06-01T10:00:00Z',
          createdAt: '2026-06-01T10:00:00Z',
          createdBy: receptionistActor.uid,
        })
        // 2. Session exists and confirms synced transaction ID
        .mockResolvedValueOnce({
          id: 'sess-777',
          paymentTxId: 'tx_session_sess-777',
          amountPaid: 250,
        });

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow('تم تسجيل دفعة مالية سابقة لهذه الجلسة بالفعل ولا يمكن تكرار الدفع.');
    });

    it('Scenario B: Clean payment creation when no prior transaction exists', async () => {
      mockDoctorAndCatalog();

      // 1. No existing transaction
      // 2. Valid session exists
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'sess-777', patientId: 'pat-555' });

      const createTxSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('tx_session_sess-777');

      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-ok');

      const result = await postPatientPayment(samplePaymentInput, receptionistActor);

      expect(result.id).toBe('tx_session_sess-777');
      expect(result.status).toBe('posted');
      expect(createTxSpy).toHaveBeenCalledTimes(1);
      expect(updateSessionSpy).toHaveBeenCalledWith(
        'sessions',
        'sess-777',
        expect.objectContaining({
          amountPaid: 250,
          paymentTxId: 'tx_session_sess-777',
        })
      );
      expect(auditSpy).toHaveBeenCalledTimes(1);
    });

    it('Scenario C: Recovers orphaned transaction from previous failed session-sync and allows retry', async () => {
      mockDoctorAndCatalog();

      // 1. Transaction exists from failed attempt
      // 2. Session exists but was NEVER synced (paymentTxId missing or undefined)
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          amount: 250,
          paymentMethod: 'cash',
          date: '2026-06-01',
          occurredAt: '2026-06-01T10:00:00Z',
          createdAt: '2026-06-01T10:00:00Z',
          createdBy: receptionistActor.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-777',
          patientId: 'pat-555',
          // Note: paymentTxId is absent!
        });

      const deleteDocSpy = vi
        .spyOn(firestoreAdapter, 'deleteDocument')
        .mockResolvedValueOnce(undefined);

      const createTxSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('tx_session_sess-777');

      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-retry-ok');

      const result = await postPatientPayment(samplePaymentInput, receptionistActor);

      // Orphan compensation executed
      expect(deleteDocSpy).toHaveBeenCalledWith(TRANSACTIONS_COLLECTION, 'tx_session_sess-777');
      // Fresh clean transaction created and synced
      expect(createTxSpy).toHaveBeenCalledTimes(1);
      expect(updateSessionSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('posted');
    });

    it('throws observable AppError if both session sync and compensation delete fail', async () => {
      mockDoctorAndCatalog();

      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'sess-777', patientId: 'pat-555' });

      vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValueOnce('tx_session_sess-777');

      // Session update fails
      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValueOnce(
        new Error('Network error on session update')
      );

      // Compensation delete also fails
      vi.spyOn(firestoreAdapter, 'deleteDocument').mockRejectedValueOnce(
        new Error('Network error on compensation delete')
      );

      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow('فشل تحديث بيانات الجلسة السريرية وتعذر التراجع التلقائي عن الحركة المالية.');

      // No false success audit
      expect(auditSpy).not.toHaveBeenCalled();
    });
  });

  describe('2. Blocker #2: Payment Void Session-Sync Failure & Deterministic Recovery', () => {
    it('throws AppError and skips success audit when session update fails during voiding', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_sess-777',
        sessionId: 'sess-777',
        type: 'patient_payment',
        amount: 250,
        paymentMethod: 'cash',
        date: '2026-06-01',
        occurredAt: '2026-06-01T10:00:00Z',
        createdAt: '2026-06-01T10:00:00Z',
        createdBy: receptionistActor.uid,
        status: 'posted',
      });

      const updateDocSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined) // Transaction void update succeeds
        .mockRejectedValueOnce(new Error('Session update connection lost')); // Session sync fails!

      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        voidTransaction(
          { transactionId: 'tx_session_sess-777', reason: 'سداد خاطئ بالاستقبال' },
          receptionistActor
        )
      ).rejects.toThrow('تم إلغاء الحركة المالية ولكن تعذر تحديث بيانات الجلسة السريرية المرتبطة.');

      // Verified: Transaction was updated to voided
      expect(updateDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        'tx_session_sess-777',
        expect.objectContaining({ status: 'voided' })
      );

      // Verified: ZERO false success audit log was written!
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('deterministically reconciles uncompleted session reversal on retry of voided transaction', async () => {
      // Transaction is already voided from previous attempt
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          sessionId: 'sess-777',
          type: 'patient_payment',
          amount: 250,
          paymentMethod: 'cash',
          date: '2026-06-01',
          occurredAt: '2026-06-01T10:00:00Z',
          createdAt: '2026-06-01T10:00:00Z',
          createdBy: receptionistActor.uid,
          status: 'voided',
          voidedAt: '2026-06-01T11:00:00Z',
          voidReason: 'سداد خاطئ',
        })
        // Linked session is still un-reversed (amountPaid > 0)
        .mockResolvedValueOnce({
          id: 'sess-777',
          amountPaid: 250,
          paymentTxId: 'tx_session_sess-777',
        });

      const updateDocSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);

      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-reconciled');

      // Retry voidTransaction
      await voidTransaction(
        { transactionId: 'tx_session_sess-777', reason: 'سداد خاطئ' },
        receptionistActor
      );

      // Session reversal was successfully completed
      expect(updateDocSpy).toHaveBeenCalledWith(
        'sessions',
        'sess-777',
        expect.objectContaining({ amountPaid: 0 })
      );

      // Logged reconciliation audit event
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'FINANCIAL_TRANSACTION_VOID_RECONCILED',
          userId: receptionistActor.uid,
        })
      );
    });

    it('rejects voiding if transaction and session are already fully voided and reconciled', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          sessionId: 'sess-777',
          type: 'patient_payment',
          amount: 250,
          paymentMethod: 'cash',
          date: '2026-06-01',
          occurredAt: '2026-06-01T10:00:00Z',
          createdAt: '2026-06-01T10:00:00Z',
          createdBy: receptionistActor.uid,
          status: 'voided',
        })
        .mockResolvedValueOnce({
          id: 'sess-777',
          amountPaid: 0, // Already reconciled!
        });

      await expect(
        voidTransaction(
          { transactionId: 'tx_session_sess-777', reason: 'محاولة إعادة الإلغاء' },
          receptionistActor
        )
      ).rejects.toThrow('تم إلغاء هذه المعاملة المالية بالفعل مسبقاً.');
    });
  });

  describe('3. Blocker #3: Firestore Financial Immutability Rule Invariants', () => {
    const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

    it('verifies cash handoffs are strictly immutable (update: if false; delete: if false;)', () => {
      const handoffBlock = rulesContent.slice(
        rulesContent.indexOf('match /cash_handoffs/{dateStr}'),
        rulesContent.indexOf('match /financial_transactions/{txId}')
      );

      expect(handoffBlock).toContain('allow update: if false;');
      expect(handoffBlock).toContain('allow delete: if false;');
      expect(handoffBlock).not.toContain('allow update: if isUserActive() && isAdmin();');
    });

    it('verifies expenses allow only posted -> voided transition with immutable business fields', () => {
      const expenseBlock = rulesContent.slice(
        rulesContent.indexOf('match /expenses/{expenseId}'),
        rulesContent.indexOf('match /appointments/{apptId}')
      );

      expect(expenseBlock).toContain("resource.data.status == 'posted'");
      expect(expenseBlock).toContain("request.resource.data.status == 'voided'");
      expect(expenseBlock).toContain(
        "hasOnly(['status', 'voidedAt', 'voidedBy', 'voidReason'])"
      );
      expect(expenseBlock).toContain('allow delete: if false;');
    });

    it('verifies financial transactions update is restricted exclusively to posted -> voided transition', () => {
      const txBlock = rulesContent.slice(
        rulesContent.indexOf('match /financial_transactions/{txId}'),
        rulesContent.indexOf('match /clinical_options/{category}')
      );

      expect(txBlock).toContain("resource.data.status == 'posted'");
      expect(txBlock).toContain("request.resource.data.status == 'voided'");
      expect(txBlock).toContain(
        "hasOnly(['status', 'voidedAt', 'voidedBy', 'voidReason'])"
      );
    });

    it('verifies financial transactions deletion is strictly restricted to uncompleted session-sync compensation', () => {
      const txBlock = rulesContent.slice(
        rulesContent.indexOf('match /financial_transactions/{txId}'),
        rulesContent.indexOf('match /clinical_options/{category}')
      );

      const deleteRule = txBlock.split('allow delete:')[1]?.split(';')[0] ?? '';

      // Staff-independent: Must NOT restrict deletion to original creator identity
      expect(deleteRule).not.toContain('resource.data.createdBy == request.auth.uid');
      // Must require patient_payment type
      expect(deleteRule).toContain("resource.data.type == 'patient_payment'");
      // Must require posted status
      expect(deleteRule).toContain("resource.data.status == 'posted'");
      // Must require session link
      expect(deleteRule).toContain('resource.data.sessionId is string');
      // Must verify session exists
      expect(deleteRule).toContain('exists(/databases/$(database)/documents/sessions/$(resource.data.sessionId))');
      // Must verify session was NOT synced
      expect(deleteRule).toContain(
        "get(/databases/$(database)/documents/sessions/$(resource.data.sessionId)).data.paymentTxId != resource.data.id"
      );
    });
  });
});
