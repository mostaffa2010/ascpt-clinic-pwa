import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  postPatientPayment,
  fetchTransactionsByDateRange,
  TRANSACTIONS_COLLECTION,
} from '@/features/finance/api/transactionsApi';
import {
  fetchExpensesByDateRange,
} from '@/features/finance/api/expensesApi';
import {
  recordCashHandoff,
  fetchCashHandoffForDate,
} from '@/features/finance/api/cashHandoffApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as staffApi from '@/features/administration/api/staffApi';
import * as programsApi from '@/features/programs/api/programsApi';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import type { PostPatientPaymentInput } from '@/features/finance/types/financeTypes';

describe('Phase 9.1 Finance Hardening & Data Integrity', () => {
  const receptionistActor = {
    uid: 'rec-001',
    name: 'مها الاستقبال',
    role: 'receptionist',
  };

  const samplePaymentInput: PostPatientPaymentInput = {
    patientId: 'pat-999',
    patientName: 'أحمد محمود',
    sessionId: 'sess-888',
    doctorId: 'doc-777',
    doctorName: 'د. كريم مصطفى',
    amount: 200,
    paymentMethod: 'cash',
    date: '2026-05-15',
    programId: 'regular',
    bodyPartsCount: 1,
    entryType: 'session',
    notes: 'تحصيل كاش بالعيادة',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Fail-Closed Payment Processing', () => {
    it('fails closed when doctor profile fetch fails, writing zero documents or audits', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null) // no existing transaction
        .mockResolvedValueOnce({ id: 'sess-888', patientId: 'pat-999', doctorId: 'doc-777' }); // session exists

      vi.spyOn(staffApi, 'fetchDoctorProfile').mockRejectedValueOnce(
        new Error('Network error loading doctor')
      );
      vi.spyOn(programsApi, 'fetchProgramCatalog').mockResolvedValueOnce([
        {
          id: 'regular',
          name: 'جلسة عادية',
          defaultPatientPrice: 200,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
          isActive: true,
        },
      ]);

      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow();

      expect(createSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('fails closed when therapeutic program catalog is empty or unavailable', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'sess-888', patientId: 'pat-999', doctorId: 'doc-777' });

      vi.spyOn(staffApi, 'fetchDoctorProfile').mockResolvedValueOnce({
        uid: 'doc-777',
        name: 'د. كريم مصطفى',
        email: 'karim@ascpt.com',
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

      // Catalog fails / returns empty
      vi.spyOn(programsApi, 'fetchProgramCatalog').mockResolvedValueOnce([]);

      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow('دليل البرامج العلاجية غير متوفر لحساب التسعيرة والمستحقات.');

      expect(createSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('fails closed when associated session does not exist in Firestore', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null) // no existing transaction
        .mockResolvedValueOnce(null); // session not found!

      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow('الجلسة السريرية المرتبطة بالدفعة المالية غير موجودة في النظام.');

      expect(createSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });
  });

  describe('2. Deterministic Compensation on Session Synchronization Failure', () => {
    it('compensates and deletes created transaction if session update fails', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument')
        .mockResolvedValueOnce(null) // no existing transaction
        .mockResolvedValueOnce({ id: 'sess-888', patientId: 'pat-999', doctorId: 'doc-777' }); // session exists

      vi.spyOn(staffApi, 'fetchDoctorProfile').mockResolvedValueOnce({
        uid: 'doc-777',
        name: 'د. كريم مصطفى',
        email: 'karim@ascpt.com',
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

      vi.spyOn(programsApi, 'fetchProgramCatalog').mockResolvedValueOnce([
        {
          id: 'regular',
          name: 'جلسة عادية',
          defaultPatientPrice: 200,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
          isActive: true,
        },
      ]);

      vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValueOnce('tx_session_sess-888');

      // Session update fails
      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValueOnce(
        new Error('Network disconnected during session update')
      );

      const deleteDocSpy = vi
        .spyOn(firestoreAdapter, 'deleteDocument')
        .mockResolvedValueOnce(undefined);

      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        postPatientPayment(samplePaymentInput, receptionistActor)
      ).rejects.toThrow('فشل تحديث بيانات الجلسة السريرية المرتبطة بالدفعة المالية.');

      // Verify deterministic compensation: transaction was rolled back
      expect(deleteDocSpy).toHaveBeenCalledWith(
        TRANSACTIONS_COLLECTION,
        'tx_session_sess-888'
      );

      // Audit log must NOT be written when operation failed
      expect(auditSpy).not.toHaveBeenCalled();
    });
  });

  describe('3. Strict Malformed Document Handling', () => {
    it('throws AppError and rejects processing when financial transaction is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValueOnce({
        docs: [
          {
            id: 'corrupted-tx-1',
            type: 'patient_payment',
            // Missing required fields: amount, paymentMethod, date, etc.
          },
        ],
        lastDoc: null,
      });

      await expect(
        fetchTransactionsByDateRange('2026-05-01', '2026-05-31')
      ).rejects.toThrow('تحتوي على بيانات غير صالحة ولا يمكن احتساب التقرير المالي ببيانات ناقصة.');
    });

    it('throws AppError and rejects processing when clinic expense is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValueOnce({
        docs: [
          {
            id: 'corrupted-exp-1',
            category: 'صيانة',
            // Missing amount, date, occurredAt, createdBy, etc.
          },
        ],
        lastDoc: null,
      });

      await expect(
        fetchExpensesByDateRange('2026-05-01', '2026-05-31')
      ).rejects.toThrow('يحتوي على بيانات غير صالحة ولا يمكن احتساب التقرير المالي ببيانات ناقصة.');
    });

    it('throws AppError when cash handoff document is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: '2026-05-15',
        // Missing actualCash, expectedCash, handedBy, etc.
      });

      await expect(
        fetchCashHandoffForDate('2026-05-15')
      ).rejects.toThrow('تالف أو يحتوي على بيانات غير صالحة.');
    });
  });

  describe('4. Cursor-Based Pagination & Safety Bounds', () => {
    it('paginates sequentially through cursor pages until exhaustion', async () => {
      const mockQueryCursor = vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor');

      const chunk1Docs = Array.from({ length: 100 }, (_, i) => ({
        id: `tx-chunk1-${i}`,
        type: 'patient_payment',
        amount: 150,
        paymentMethod: 'cash',
        status: 'posted',
        date: '2026-05-10',
        occurredAt: '2026-05-10T10:00:00Z',
        createdAt: '2026-05-10T10:00:00Z',
        createdBy: 'user-1',
      }));

      const chunk2Docs = [
        {
          id: 'tx-chunk2-last',
          type: 'patient_payment',
          amount: 150,
          paymentMethod: 'cash',
          status: 'posted',
          date: '2026-05-10',
          occurredAt: '2026-05-10T10:00:00Z',
          createdAt: '2026-05-10T10:00:00Z',
          createdBy: 'user-1',
        },
      ];

      mockQueryCursor
        .mockResolvedValueOnce({
          docs: chunk1Docs,
          lastDoc: { id: 'tx-chunk1-99' },
        })
        .mockResolvedValueOnce({
          docs: chunk2Docs,
          lastDoc: null,
        });

      const results = await fetchTransactionsByDateRange('2026-05-01', '2026-05-31');

      expect(results).toHaveLength(101);
      expect(mockQueryCursor).toHaveBeenCalledTimes(2);
    });

    it('throws AppError when safety ceiling (5,000 records) is exceeded', async () => {
      const mockQueryCursor = vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor');

      // Return a full chunk with lastDoc 51 times
      const fullChunk = Array.from({ length: 100 }, (_, i) => ({
        id: `tx-loop-${i}`,
        type: 'patient_payment',
        amount: 100,
        paymentMethod: 'cash',
        status: 'posted',
        date: '2026-05-10',
        occurredAt: '2026-05-10T10:00:00Z',
        createdAt: '2026-05-10T10:00:00Z',
        createdBy: 'user-1',
      }));

      mockQueryCursor.mockResolvedValue({
        docs: fullChunk,
        lastDoc: { id: 'dummy-cursor' },
      });

      await expect(
        fetchTransactionsByDateRange('2026-05-01', '2026-05-31')
      ).rejects.toThrow('تجاوزت الاستعلامات المالية السقف الأقصى للأمان (5000 سجل)');
    });
  });

  describe('5. Cash Handoff Determinism & Idempotency', () => {
    it('rejects duplicate handoff confirmation for the same date with different figures', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: '2026-05-20',
        date: '2026-05-20',
        expectedCash: 1000,
        actualCash: 1000,
        difference: 0,
        handedBy: 'مها الاستقبال',
        handedByUid: 'rec-001',
        time: '21:00',
        handedAt: '2026-05-20T21:00:00Z',
        status: 'confirmed',
      });

      await expect(
        recordCashHandoff(
          {
            date: '2026-05-20',
            actualCash: 950, // Different amount
            notes: 'محاولة تعديل',
          },
          1000,
          receptionistActor
        )
      ).rejects.toThrow('ولا يمكن تكرار التسليم أو التعديل فوقه');
    });

    it('idempotently returns existing handoff if exact duplicate is submitted', async () => {
      const existingHandoff = {
        id: '2026-05-20',
        date: '2026-05-20',
        expectedCash: 1000,
        actualCash: 1000,
        difference: 0,
        handedBy: 'مها الاستقبال',
        handedByUid: 'rec-001',
        time: '21:00',
        handedAt: '2026-05-20T21:00:00Z',
        status: 'confirmed' as const,
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(existingHandoff);

      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      const result = await recordCashHandoff(
        {
          date: '2026-05-20',
          actualCash: 1000,
        },
        1000,
        receptionistActor
      );

      expect(result.id).toBe('2026-05-20');
      expect(result.actualCash).toBe(1000);
      expect(createSpy).not.toHaveBeenCalled();
    });
  });

  describe('6. Canonical DatePicker Enforcement Audit', () => {
    it('verifies that zero native date inputs exist in finance views and components', () => {
      const financeDirs = [
        path.resolve(process.cwd(), 'src/features/finance'),
        path.resolve(process.cwd(), 'src/pages/finance'),
      ];

      const checkDirForNativeDateInputs = (dirPath: string) => {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);
          if (entry.isDirectory()) {
            checkDirForNativeDateInputs(fullPath);
          } else if (/\.(tsx|jsx|ts|js)$/.test(entry.name)) {
            const content = fs.readFileSync(fullPath, 'utf8');
            const hasNativeDate = /type=["']date["']/.test(content);
            expect(
              hasNativeDate,
              `Found native date input in: ${fullPath}. Must use canonical DatePicker.`
            ).toBe(false);
          }
        }
      };

      for (const dir of financeDirs) {
        if (fs.existsSync(dir)) {
          checkDirForNativeDateInputs(dir);
        }
      }
    });
  });
});
