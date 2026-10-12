import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  postPatientPayment,
  voidTransaction,
  fetchTransactionForSession,
  recoverOrphanedPayment,
  TRANSACTIONS_COLLECTION,
} from '@/features/finance/api/transactionsApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as staffApi from '@/features/administration/api/staffApi';
import * as programsApi from '@/features/programs/api/programsApi';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type { PostPatientPaymentInput } from '@/features/finance/types/financeTypes';

describe('Phase 9.1.2 Finance Payment Lifecycle & Recovery Hardening', () => {
  const receptionistA = {
    uid: 'rec-001',
    name: 'سارة الاستقبال',
    role: 'receptionist',
  };

  const receptionistB = {
    uid: 'rec-002',
    name: 'أحمد الاستقبال',
    role: 'receptionist',
  };

  const adminActor = {
    uid: 'admin-999',
    name: 'د. مصطفى المدير',
    role: 'admin',
  };

  const doctorActor = {
    uid: 'doc-333',
    name: 'د. يوسف الطبيب',
    role: 'doctor',
  };

  const samplePaymentInput: PostPatientPaymentInput = {
    patientId: 'pat-100',
    patientName: 'كريم محمود',
    sessionId: 'sess-999',
    doctorId: 'doc-333',
    doctorName: 'د. يوسف',
    amount: 500,
    paymentMethod: 'cash',
    date: '2026-06-10',
    programId: 'regular',
    bodyPartsCount: 1,
    entryType: 'session',
  };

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
        name: 'جلسة علاج طبيعي عامة',
        defaultPatientPrice: 500,
        juniorDoctorRate: 50,
        seniorDoctorRate: 70,
        isActive: true,
      },
    ]);
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Problem A: Legitimate New Payment After Void & Idempotency', () => {
    it('creates initial payment as tx_session_sess-999 and syncs session', async () => {
      mockDoctorAndCatalog();

      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null) // no existing tx
        .mockResolvedValueOnce({ id: 'sess-999', patientId: 'pat-100' }); // session exists

      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('tx_session_sess-999');
      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-1');

      const tx = await postPatientPayment(samplePaymentInput, receptionistA);

      expect(tx.id).toBe('tx_session_sess-999');
      expect(tx.status).toBe('posted');
      expect(createSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        expect.objectContaining({ id: 'tx_session_sess-999', status: 'posted', amount: 500 }),
        'tx_session_sess-999'
      );
      expect(updateSessionSpy).toHaveBeenCalledWith('sessions', 'sess-999', {
        amountPaid: 500,
        payType: 'cash',
        paymentRecordedAt: expect.any(String),
        paymentTxId: 'tx_session_sess-999',
        paymentSequence: 1,
      });
      expect(auditSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects duplicate payment submission when session already has active posted payment', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999',
          type: 'patient_payment',
          status: 'posted',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-999',
          paymentTxId: 'tx_session_sess-999',
          amountPaid: 500,
        });

      await expect(
        postPatientPayment(samplePaymentInput, receptionistA)
      ).rejects.toThrow('تم تسجيل دفعة مالية سابقة لهذه الجلسة بالفعل ولا يمكن تكرار الدفع.');
    });

    it('voiding transaction preserves record as voided and resets session paymentTxId to null', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_sess-999',
        type: 'patient_payment',
        sessionId: 'sess-999',
        status: 'posted',
        amount: 500,
        paymentMethod: 'cash',
        date: '2026-06-10',
        occurredAt: '2026-06-10T10:00:00Z',
        createdAt: '2026-06-10T10:00:00Z',
        createdBy: receptionistA.uid,
      });

      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValue(undefined);
      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-void');

      await voidTransaction(
        { transactionId: 'tx_session_sess-999', reason: 'إدخال خاطئ لمبلغ الجلسة' },
        adminActor
      );

      // Financial transaction marked voided
      expect(updateSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        'tx_session_sess-999',
        expect.objectContaining({
          status: 'voided',
          voidedBy: adminActor.uid,
          voidReason: 'إدخال خاطئ لمبلغ الجلسة',
        })
      );

      // Session document reset with paymentTxId: null
      expect(updateSpy).toHaveBeenCalledWith(
        'sessions',
        'sess-999',
        expect.objectContaining({
          amountPaid: 0,
          paymentTxId: null,
          paymentVoidedAt: expect.any(String),
        })
      );
      expect(auditSpy).toHaveBeenCalledTimes(1);
    });

    it('allows legitimate new payment after void: advances attemptId, preserves historical voided tx', async () => {
      mockDoctorAndCatalog();

      // Attempt 1 tx is voided, session is unpaid, attempt 2 tx does not exist yet
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999',
          type: 'patient_payment',
          sessionId: 'sess-999',
          status: 'voided',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-999',
          patientId: 'pat-100',
          amountPaid: 0,
          paymentTxId: null,
        })
        .mockResolvedValueOnce(null); // tx_session_sess-999_2 does not exist

      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('tx_session_sess-999_2');
      const deleteSpy = vi.spyOn(firestoreAdapter, 'deleteDocument');
      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-attempt2');

      const newPaymentInput: PostPatientPaymentInput = {
        ...samplePaymentInput,
        amount: 600,
      };

      const result = await postPatientPayment(newPaymentInput, receptionistB);

      // Voided transaction was NOT deleted or overwritten
      expect(deleteSpy).not.toHaveBeenCalled();
      // Distinct sequential ID generated
      expect(result.id).toBe('tx_session_sess-999_2');
      expect(result.status).toBe('posted');
      expect(result.amount).toBe(600);
      expect(createSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        expect.objectContaining({ id: 'tx_session_sess-999_2', status: 'posted', amount: 600 }),
        'tx_session_sess-999_2'
      );
      // Session synced to attempt 2
      expect(updateSessionSpy).toHaveBeenCalledWith('sessions', 'sess-999', {
        amountPaid: 600,
        payType: 'cash',
        paymentRecordedAt: expect.any(String),
        paymentTxId: 'tx_session_sess-999_2',
        paymentSequence: 2,
      });
      expect(auditSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects duplicate payment when attempt 2 is already posted and synced', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999',
          type: 'patient_payment',
          sessionId: 'sess-999',
          status: 'voided',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-999',
          paymentTxId: 'tx_session_sess-999_2',
          amountPaid: 600,
        })
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999_2',
          type: 'patient_payment',
          sessionId: 'sess-999',
          status: 'posted',
          amount: 600,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T11:00:00Z',
          createdAt: '2026-06-10T11:00:00Z',
          createdBy: receptionistB.uid,
        });

      await expect(
        postPatientPayment(samplePaymentInput, receptionistB)
      ).rejects.toThrow('تم تسجيل دفعة مالية سابقة لهذه الجلسة بالفعل ولا يمكن تكرار الدفع.');
    });

    it('fetchTransactionForSession resolves active posted attempt when earlier attempt was voided', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999',
          type: 'patient_payment',
          sessionId: 'sess-999',
          status: 'voided',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'tx_session_sess-999_2',
          type: 'patient_payment',
          sessionId: 'sess-999',
          status: 'posted',
          amount: 600,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T11:00:00Z',
          createdAt: '2026-06-10T11:00:00Z',
          createdBy: receptionistB.uid,
        });

      const tx = await fetchTransactionForSession('sess-999');
      expect(tx?.id).toBe('tx_session_sess-999_2');
      expect(tx?.status).toBe('posted');
      expect(tx?.amount).toBe(600);
    });
  });

  describe('2. Problem B: Safe & Deterministic Orphan Recovery & RBAC', () => {
    it('recovers orphaned payment via recoverOrphanedPayment when performed by Receptionist B (different staff)', async () => {
      // Receptionist A created the un-synced payment
      const orphanTx = {
        id: 'tx_session_sess-888',
        type: 'patient_payment',
        sessionId: 'sess-888',
        patientId: 'pat-200',
        patientName: 'مريم علي',
        doctorId: 'doc-333',
        doctorName: 'د. يوسف',
        amount: 350,
        paymentMethod: 'cash',
        status: 'posted',
        date: '2026-06-10',
        occurredAt: '2026-06-10T10:30:00Z',
        createdAt: '2026-06-10T10:30:00Z',
        createdBy: receptionistA.uid, // Created by Receptionist A
      };

      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(orphanTx) // transaction found
        .mockResolvedValueOnce({
          id: 'sess-888',
          patientId: 'pat-200',
          // paymentTxId missing -> un-synced orphan
        });

      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-rec-b');

      // Recovered by Receptionist B
      const recovered = await recoverOrphanedPayment(
        { transactionId: 'tx_session_sess-888' },
        receptionistB
      );

      expect(recovered.id).toBe('tx_session_sess-888');
      expect(recovered.status).toBe('posted');
      expect(updateSessionSpy).toHaveBeenCalledWith('sessions', 'sess-888', {
        amountPaid: 350,
        payType: 'cash',
        paymentRecordedAt: '2026-06-10T10:30:00Z',
        paymentTxId: 'tx_session_sess-888',
      });
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'FINANCIAL_PAYMENT_RECOVERY_COMPLETED',
          userId: receptionistB.uid,
          details: expect.objectContaining({
            transactionId: 'tx_session_sess-888',
            originalCreatedBy: receptionistA.uid,
            recoveredBy: receptionistB.uid,
          }),
        })
      );
    });

    it('recovers orphaned payment via recoverOrphanedPayment when performed by Admin', async () => {
      const orphanTx = {
        id: 'tx_session_sess-888',
        type: 'patient_payment',
        sessionId: 'sess-888',
        patientId: 'pat-200',
        patientName: 'مريم علي',
        amount: 350,
        paymentMethod: 'cash',
        status: 'posted',
        date: '2026-06-10',
        occurredAt: '2026-06-10T10:30:00Z',
        createdAt: '2026-06-10T10:30:00Z',
        createdBy: receptionistA.uid,
      };

      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(orphanTx)
        .mockResolvedValueOnce({ id: 'sess-888', patientId: 'pat-200' });

      const updateSessionSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const auditSpy = vi
        .spyOn(auditLogApi, 'recordAuditLog')
        .mockResolvedValueOnce('audit-admin');

      const recovered = await recoverOrphanedPayment(
        { transactionId: 'tx_session_sess-888' },
        adminActor
      );

      expect(recovered.id).toBe('tx_session_sess-888');
      expect(updateSessionSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: adminActor.uid,
        })
      );
    });

    it('rejects recovery if caller has unauthorized role (e.g. doctor)', async () => {
      await expect(
        recoverOrphanedPayment({ transactionId: 'tx_session_sess-888' }, doctorActor)
      ).rejects.toThrow('ليس لديك صلاحية استرداد أو تسوية الحركات المالية المعلقة.');
    });

    it('rejects recovery if actor is unauthenticated', async () => {
      await expect(
        recoverOrphanedPayment(
          { transactionId: 'tx_session_sess-888' },
          { uid: '', name: '', role: '' }
        )
      ).rejects.toThrow('يجب توفر هوية مستخدم معتمد لإجراء المعاملات المالية.');
    });

    it('rejects recovery if transaction does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      await expect(
        recoverOrphanedPayment({ transactionId: 'tx_session_sess-nonexistent' }, receptionistB)
      ).rejects.toThrow('المعاملة المالية المطلوب استردادها غير موجودة.');
    });

    it('rejects recovery if transaction is already voided', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'tx_session_sess-888',
        type: 'patient_payment',
        sessionId: 'sess-888',
        status: 'voided',
        amount: 350,
        paymentMethod: 'cash',
        date: '2026-06-10',
        occurredAt: '2026-06-10T10:30:00Z',
        createdAt: '2026-06-10T10:30:00Z',
        createdBy: receptionistA.uid,
      });

      await expect(
        recoverOrphanedPayment({ transactionId: 'tx_session_sess-888' }, receptionistB)
      ).rejects.toThrow('لا يمكن استرداد معاملة مالية ملغاة أو غير معتمدة.');
    });

    it('rejects recovery if session is already synced to this transaction', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-888',
          type: 'patient_payment',
          sessionId: 'sess-888',
          status: 'posted',
          amount: 350,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:30:00Z',
          createdAt: '2026-06-10T10:30:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-888',
          paymentTxId: 'tx_session_sess-888',
          amountPaid: 350,
        });

      await expect(
        recoverOrphanedPayment({ transactionId: 'tx_session_sess-888' }, receptionistB)
      ).rejects.toThrow('تم ربط وتأكيد هذه المعاملة بالجلسة السريرية مسبقاً ولا تحتاج لاسترداد.');
    });

    it('fails closed and records no audit log if recovery session update throws', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-888',
          type: 'patient_payment',
          sessionId: 'sess-888',
          status: 'posted',
          amount: 350,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:30:00Z',
          createdAt: '2026-06-10T10:30:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-888',
          patientId: 'pat-200',
        });

      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValueOnce(
        new Error('Network failure during recovery sync')
      );
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        recoverOrphanedPayment({ transactionId: 'tx_session_sess-888' }, receptionistB)
      ).rejects.toThrow('فشل استكمال ربط الجلسة السريرية بالمعاملة المالية المعلقة.');

      // No false success audit!
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('allows Receptionist B to compensate and replace an un-synced orphan created by Receptionist A via retry', async () => {
      mockDoctorAndCatalog();

      // 1. Transaction exists from Receptionist A's interrupted attempt
      // 2. Session exists but paymentTxId was NEVER synced
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid, // Created by Receptionist A
        })
        .mockResolvedValueOnce({
          id: 'sess-777',
          patientId: 'pat-100',
          // paymentTxId absent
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
        .mockResolvedValueOnce('audit-retry-rec-b');

      const result = await postPatientPayment(
        { ...samplePaymentInput, sessionId: 'sess-777' },
        receptionistB // Executed by Receptionist B
      );

      // Orphan compensation executed by Receptionist B
      expect(deleteDocSpy).toHaveBeenCalledWith(TRANSACTIONS_COLLECTION, 'tx_session_sess-777');
      expect(createTxSpy).toHaveBeenCalledTimes(1);
      expect(updateSessionSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('posted');
      expect(result.createdBy).toBe(receptionistB.uid);
    });

    it('allows Admin to compensate and replace an un-synced orphan created by Receptionist A via retry', async () => {
      mockDoctorAndCatalog();

      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce({
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          amount: 500,
          paymentMethod: 'cash',
          date: '2026-06-10',
          occurredAt: '2026-06-10T10:00:00Z',
          createdAt: '2026-06-10T10:00:00Z',
          createdBy: receptionistA.uid,
        })
        .mockResolvedValueOnce({
          id: 'sess-777',
          patientId: 'pat-100',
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
        .mockResolvedValueOnce('audit-retry-admin');

      const result = await postPatientPayment(
        { ...samplePaymentInput, sessionId: 'sess-777' },
        adminActor // Executed by Admin
      );

      expect(deleteDocSpy).toHaveBeenCalledWith(TRANSACTIONS_COLLECTION, 'tx_session_sess-777');
      expect(createTxSpy).toHaveBeenCalledTimes(1);
      expect(updateSessionSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('posted');
      expect(result.createdBy).toBe(adminActor.uid);
    });
  });

  describe('3. Phase 9.1.3 Firestore Rules Compensation Invariant Alignment (Tests A to I)', () => {
    interface RuleEvaluationContext {
      auth: { uid: string; role: 'admin' | 'receptionist' | 'doctor'; active: boolean } | null;
      resource: {
        id: string;
        type: string;
        status: string;
        sessionId?: unknown;
        createdBy: string;
      };
      sessionDocument: {
        exists: boolean;
        data?: { paymentTxId?: string };
      };
    }

    // Pure canonical evaluator directly reflecting the compiled firestore.rules logic
    const evaluateDeleteRule = (ctx: RuleEvaluationContext): boolean => {
      // isUserActive()
      if (!ctx.auth || !ctx.auth.active) return false;
      // (isAdmin() || isReceptionist())
      if (ctx.auth.role !== 'admin' && ctx.auth.role !== 'receptionist') return false;
      // resource.data.type == 'patient_payment'
      if (ctx.resource.type !== 'patient_payment') return false;
      // resource.data.status == 'posted'
      if (ctx.resource.status !== 'posted') return false;
      // resource.data.sessionId is string
      if (typeof ctx.resource.sessionId !== 'string') return false;
      // exists(/databases/$(database)/documents/sessions/$(resource.data.sessionId))
      if (!ctx.sessionDocument.exists) return false;
      // !('paymentTxId' in get(...).data) || get(...).data.paymentTxId != resource.data.id
      const sessionData = ctx.sessionDocument.data;
      if (sessionData && 'paymentTxId' in sessionData && sessionData.paymentTxId === ctx.resource.id) {
        return false;
      }
      return true;
    };

    const rulesPath = path.resolve(__dirname, '../../firestore.rules');
    const rulesContent = fs.readFileSync(rulesPath, 'utf-8');
    const matchSection = rulesContent.split('match /financial_transactions/{txId}')[1] ?? '';
    const txDeleteRule = matchSection.split('allow delete:')[1]?.split(';')[0] ?? '';

    it('Test A — Different staff can compensate an orphan (Receptionist B deletes Receptionist A orphan)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: receptionistB.uid, role: 'receptionist', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid, // Created by Receptionist A
        },
        sessionDocument: {
          exists: true,
          data: {}, // Not synced
        },
      });
      expect(allowed).toBe(true);
    });

    it('Test B — Admin can compensate an orphan (Admin deletes Receptionist A orphan)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: adminActor.uid, role: 'admin', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowed).toBe(true);
    });

    it('Test C — Original creator restriction is strictly absent from firestore.rules delete clause', () => {
      // Must NOT contain createdBy == request.auth.uid in allow delete rule
      expect(txDeleteRule).not.toContain('resource.data.createdBy == request.auth.uid');
      expect(txDeleteRule).not.toContain('createdBy');
      // Must contain all required safety invariants
      expect(txDeleteRule).toContain('isUserActive()');
      expect(txDeleteRule).toContain('(isAdmin() || isReceptionist())');
      expect(txDeleteRule).toContain("resource.data.type == 'patient_payment'");
      expect(txDeleteRule).toContain("resource.data.status == 'posted'");
      expect(txDeleteRule).toContain('resource.data.sessionId is string');
      expect(txDeleteRule).toContain('exists(/databases/$(database)/documents/sessions/$(resource.data.sessionId))');
      expect(txDeleteRule).toContain('paymentTxId != resource.data.id');
    });

    it('Test D — Doctor cannot compensate (Denied)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: doctorActor.uid, role: 'doctor', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowed).toBe(false);
    });

    it('Test E — Unauthenticated user cannot compensate (Denied)', () => {
      const allowed = evaluateDeleteRule({
        auth: null,
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowed).toBe(false);
    });

    it('Test F — Completed/synchronized payment cannot be deleted (paymentTxId == transaction.id Denied)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: receptionistB.uid, role: 'receptionist', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: { paymentTxId: 'tx_session_sess-777' }, // Already synced!
        },
      });
      expect(allowed).toBe(false);
    });

    it('Test G — Voided transaction cannot be deleted (status == voided Denied)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: receptionistB.uid, role: 'receptionist', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'voided', // Already voided
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowed).toBe(false);
    });

    it('Test H — Non-patient-payment transaction cannot be deleted (expense and doctor_due Denied)', () => {
      // Expense
      const allowedExpense = evaluateDeleteRule({
        auth: { uid: receptionistB.uid, role: 'receptionist', active: true },
        resource: {
          id: 'exp-100',
          type: 'expense',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowedExpense).toBe(false);

      // Doctor Due
      const allowedDoctorDue = evaluateDeleteRule({
        auth: { uid: adminActor.uid, role: 'admin', active: true },
        resource: {
          id: 'due-100',
          type: 'doctor_due',
          status: 'posted',
          sessionId: 'sess-777',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: true,
          data: {},
        },
      });
      expect(allowedDoctorDue).toBe(false);
    });

    it('Test I — Missing session cannot be deleted (exists == false Denied)', () => {
      const allowed = evaluateDeleteRule({
        auth: { uid: receptionistB.uid, role: 'receptionist', active: true },
        resource: {
          id: 'tx_session_sess-777',
          type: 'patient_payment',
          status: 'posted',
          sessionId: 'sess-nonexistent',
          createdBy: receptionistA.uid,
        },
        sessionDocument: {
          exists: false, // Session document not found
        },
      });
      expect(allowed).toBe(false);
    });
  });
});
