import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchSessionsForPatient,
  fetchAllPatientTherapySessions,
  fetchDailySessions,
  fetchDoctorDailySessions,
  fetchSessionById,
  createClinicalSession,
  deleteClinicalSession,
  MAX_DAILY_CLINICAL_SESSIONS,
} from '@/features/clinical/api/clinicalSessionApi';
import {
  fetchClinicalProfile,
  updateClinicalProfile,
} from '@/features/clinical/api/clinicalProfileApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import type { DocumentData } from '@/shared/lib/firebase/firestoreAdapter';

describe('Clinical Session API Service Layer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchAllPatientTherapySessions', () => {
    it('fetches complete history across multiple cursor pages', async () => {
      const page1 = Array.from({ length: 100 }, (_, i) => ({
        id: `sess-${i + 1}`,
        patientId: 'pat-multi',
        doctorId: 'doc-1',
        doctorName: 'د. سمير',
        date: '2026-01-01',
        type: 'session',
      }));
      const page2 = Array.from({ length: 45 }, (_, i) => ({
        id: `sess-${i + 101}`,
        patientId: 'pat-multi',
        doctorId: 'doc-1',
        doctorName: 'د. سمير',
        date: '2026-02-01',
        type: 'session',
      }));

      const cursorSpy = vi
        .spyOn(firestoreAdapter, 'queryDocumentsWithCursor')
        .mockResolvedValueOnce({
          docs: page1 as Record<string, unknown>[],
          lastDoc: { id: 'sess-100' } as unknown as DocumentData,
        })
        .mockResolvedValueOnce({
          docs: page2 as Record<string, unknown>[],
          lastDoc: null,
        });

      const all = await fetchAllPatientTherapySessions('pat-multi');

      expect(cursorSpy).toHaveBeenCalledTimes(2);
      expect(all).toHaveLength(145);
    });
  });

  describe('fetchSessionsForPatient', () => {
    it('executes bounded query for patient sessions with limit constraint', async () => {
      const mockDocs = [
        {
          id: 'sess-1',
          patientId: 'pat-1',
          patientName: 'أحمد',
          doctorId: 'doc-1',
          doctor: 'د. سمير',
          date: '2026-05-01',
          type: 'session',
          status: 'attended',
        },
        {
          id: 'sess-2',
          patientId: 'pat-1',
          patientName: 'أحمد',
          doctorId: 'doc-1',
          doctor: 'د. سمير',
          date: '2026-05-03',
          type: 'session',
          status: 'attended',
        },
      ];

      const cursorSpy = vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: mockDocs as unknown as DocumentData[],
        lastDoc: null,
      });

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue({
        id: 'pat-1',
        approvedSessions: 12,
        approvalCycles: [],
      } as unknown as DocumentData);

      const result = await fetchSessionsForPatient('pat-1');

      expect(cursorSpy).toHaveBeenCalledTimes(1);
      const call = cursorSpy.mock.calls[0]!;
      const [collection, constraints] = call;
      expect(collection).toBe('sessions');
      // Assert constraints contain patientId
      expect(JSON.stringify(constraints)).toContain('pat-1');
      expect(result).toHaveLength(2);
      // Returned sorted descending by date (newest first for UI presentation)
      expect(result[0]!.id).toBe('sess-2');
      expect(result[0]!.sessionNumber).toBe(2);
      expect(result[1]!.id).toBe('sess-1');
      expect(result[1]!.sessionNumber).toBe(1);
    });
  });

  describe('fetchDailySessions', () => {
    it('queries sessions strictly by date filter with bounded limit', async () => {
      const mockDocs = [
        {
          id: 'sess-d1',
          patientId: 'pat-1',
          patientName: 'أحمد',
          doctorId: 'doc-1',
          doctor: 'د. سمير',
          date: '2026-05-10',
          type: 'session',
          status: 'completed',
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValue(mockDocs as unknown as DocumentData[]);

      const result = await fetchDailySessions('2026-05-10');

      expect(querySpy).toHaveBeenCalledTimes(1);
      const call = querySpy.mock.calls[0]!;
      const [collection, constraints] = call;
      expect(collection).toBe('sessions');
      expect(JSON.stringify(constraints)).toContain('2026-05-10');
      expect(JSON.stringify(constraints)).toContain(String(MAX_DAILY_CLINICAL_SESSIONS));
      expect(result).toHaveLength(1);
      expect(result[0]!.id).toBe('sess-d1');
    });
  });

  describe('fetchDoctorDailySessions', () => {
    it('queries sessions by date and doctorUid with bounded limit', async () => {
      const mockDocs = [
        {
          id: 'sess-doc1',
          patientId: 'pat-1',
          patientName: 'أحمد',
          doctorId: 'doc-123',
          doctor: 'د. سمير',
          date: '2026-05-10',
          type: 'session',
          status: 'completed',
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValue(mockDocs as unknown as DocumentData[]);

      const result = await fetchDoctorDailySessions('doc-123', '2026-05-10');

      expect(querySpy).toHaveBeenCalledTimes(1);
      const docCall = querySpy.mock.calls[0]!;
      const [collection, constraints] = docCall;
      expect(collection).toBe('sessions');
      expect(JSON.stringify(constraints)).toContain('doc-123');
      expect(JSON.stringify(constraints)).toContain('2026-05-10');
      expect(JSON.stringify(constraints)).toContain(String(MAX_DAILY_CLINICAL_SESSIONS));
      expect(result).toHaveLength(1);
    });
  });

  describe('fetchSessionById', () => {
    it('retrieves and normalizes a single session by id', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue({
        id: 'sess-single',
        patientId: 'pat-1',
        patientName: 'سارة',
        doctorId: 'doc-1',
        doctor: 'د. ياسمين',
        date: '2026-05-12',
        type: 'session',
        status: 'completed',
      } as unknown as DocumentData);

      const session = await fetchSessionById('sess-single');
      expect(session).not.toBeNull();
      expect(session?.id).toBe('sess-single');
      expect(session?.patientName).toBe('سارة');
    });
  });

  describe('createClinicalSession', () => {
    it('creates clinical session document and updates patient stats', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === 'patients') {
          return {
            id,
            name: 'أحمد علي',
            approvedSessions: 12,
            sessionCount: 2,
            approvalCycles: [],
          };
        }
        if (coll === 'users') {
          return {
            id,
            name: 'سمير صبري',
          };
        }
        return null;
      });

      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [],
        lastDoc: null,
      });
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValue('new-sess-id');
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      // 2026-05-16 is a Saturday (valid clinic working day)
      const newSession = await createClinicalSession(
        {
          patientId: 'pat-1',
          doctorId: 'doc-1',
          date: '2026-05-16',
          entryType: 'session',
          programType: 'regular',
          bodyParts: ['الركبة اليمنى'],
          visitType: 'clinic',
          notes: 'ملاحظة',
        },
        'موظف الاستقبال'
      );

      expect(createSpy).toHaveBeenCalledWith('sessions', expect.objectContaining({
        patientId: 'pat-1',
        doctorName: 'د. سمير صبري',
        date: '2026-05-16',
        entryType: 'session',
        programType: 'regular',
      }));

      expect(updateSpy).toHaveBeenCalledWith('patients', 'pat-1', expect.objectContaining({
        lastTreatingDoctor: 'د. سمير صبري',
        lastTreatingDoctorUid: 'doc-1',
      }));

      expect(newSession.id).toBe('new-sess-id');
    });
  });

  describe('deleteClinicalSession and Cycle Sanitization Rollback', () => {
    it('deletes session document and triggers cycle sanitization when multi-cycle rollback occurs', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === 'sessions') {
          return {
            id,
            patientId: 'pat-1',
            doctorId: 'doc-1',
            date: '2026-06-01',
            type: 'session',
          };
        }
        if (coll === 'patients') {
          return {
            id,
            approvedSessions: 12,
            approvalCycles: [
              { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
              { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
            ],
            lastRenewalDate: '2026-06-01',
          };
        }
        return null;
      });

      const deleteSpy = vi.spyOn(firestoreAdapter, 'deleteDocument').mockResolvedValue();
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      // Remaining sessions after deletion: 0 sessions
      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [],
        lastDoc: null,
      });
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);

      await deleteClinicalSession('sess-to-del', 'المسؤول');

      expect(deleteSpy).toHaveBeenCalledWith('sessions', 'sess-to-del');
      // Patient cycles should be sanitized (reset to empty array)
      expect(updateSpy).toHaveBeenCalledWith('patients', 'pat-1', expect.objectContaining({
        approvalCycles: [],
      }));
    });

    it('surfaces cycle sanitization update failure as AppError', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockImplementation(async (coll, id) => {
        if (coll === 'sessions') {
          return {
            id,
            patientId: 'pat-1',
            doctorId: 'doc-1',
            date: '2026-06-01',
            type: 'session',
          };
        }
        if (coll === 'patients') {
          return {
            id,
            approvedSessions: 12,
            approvalCycles: [
              { cycleNumber: 1, startDate: '2026-05-01', approvedSessions: 12 },
              { cycleNumber: 2, startDate: '2026-06-01', approvedSessions: 12 },
            ],
            lastRenewalDate: '2026-06-01',
          };
        }
        return null;
      });

      vi.spyOn(firestoreAdapter, 'deleteDocument').mockResolvedValue();
      vi.spyOn(firestoreAdapter, 'queryDocumentsWithCursor').mockResolvedValue({
        docs: [],
        lastDoc: null,
      });
      vi.spyOn(firestoreAdapter, 'updateDocument').mockRejectedValue(new Error('Firestore write quota exceeded'));

      await expect(deleteClinicalSession('sess-to-del', 'المسؤول')).rejects.toThrow(
        'تم حذف الجلسة لكن تعذر تعقيم دورات المريض تلقائياً'
      );
    });
  });
});

describe('Clinical Profile API (clinicalSheet)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches clinicalSheet from patient document', async () => {
    vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue({
      id: 'pat-1',
      clinicalSheet: {
        diagnosis: 'التهاب عصب سابع',
        programType: 'regular',
        modalities: ['Laser', 'Facial exercises'],
        procedures: [],
        exercises: [],
      },
    } as unknown as DocumentData);

    const profile = await fetchClinicalProfile('pat-1');
    expect(profile).not.toBeNull();
    expect(profile?.diagnosis).toBe('التهاب عصب سابع');
  });

  it('updates patient clinicalSheet with audit user and timestamp', async () => {
    vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue({
      id: 'pat-1',
      clinicalSheet: {},
    } as unknown as DocumentData);

    const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

    await updateClinicalProfile(
      'pat-1',
      {
        diagnosis: 'خشونة ركبة',
        programType: 'regular',
        modalities: ['US'],
        procedures: [],
        exercises: [],
      },
      'د. حسني'
    );

    expect(updateSpy).toHaveBeenCalledWith('patients', 'pat-1', expect.objectContaining({
      clinicalSheet: expect.objectContaining({
        diagnosis: 'خشونة ركبة',
        updatedBy: 'د. حسني',
      }),
      programType: 'regular',
      lastUpdatedBy: 'د. حسني',
    }));
  });
});
