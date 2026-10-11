import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchProgramCatalog,
  createProgram,
  updateProgram,
  toggleProgramActive,
  deleteProgram,
} from '@/features/programs/api/programsApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import * as auditLogApi from '@/features/administration/api/auditLogApi';
import { BUILT_IN_REGULAR_PROGRAM } from '@/features/programs/services/fallbackRates';
import { AppError } from '@/shared/lib/errors';

describe('Therapeutic Programs API & Invariant Protection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchProgramCatalog', () => {
    it('returns built-in regular program when document does not exist in Firestore', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      const catalog = await fetchProgramCatalog();
      expect(catalog).toHaveLength(1);
      expect(catalog[0]?.id).toBe('regular');
      expect(catalog[0]?.isBuiltIn).toBe(true);
      expect(catalog[0]?.isActive).toBe(true);
    });

    it('always preserves and enforces regular program as builtIn and active even if missing or mutated in Firestore', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          {
            id: 'regular',
            name: 'جلسة عادية',
            defaultPatientPrice: 0,
            juniorDoctorRate: 40,
            seniorDoctorRate: 50,
            isActive: false, // Attempted deactivation in Firestore
            isBuiltIn: false,
          },
          {
            id: 'scoliosis',
            name: 'برنامج الجنف',
            defaultPatientPrice: 200,
            juniorDoctorRate: 60,
            seniorDoctorRate: 80,
            isActive: true,
          },
        ],
      });

      const catalog = await fetchProgramCatalog();
      expect(catalog).toHaveLength(2);

      const regular = catalog.find((p) => p.id === 'regular');
      expect(regular).toBeDefined();
      expect(regular?.isBuiltIn).toBe(true);
      expect(regular?.isActive).toBe(true); // Forced active

      const scoliosis = catalog.find((p) => p.id === 'scoliosis');
      expect(scoliosis).toBeDefined();
    });

    it('prepends regular program if missing entirely from the Firestore doc', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          {
            id: 'scoliosis',
            name: 'برنامج الجنف',
            defaultPatientPrice: 200,
            juniorDoctorRate: 60,
            seniorDoctorRate: 80,
            isActive: true,
          },
        ],
      });

      const catalog = await fetchProgramCatalog();
      expect(catalog).toHaveLength(2);
      expect(catalog.some((p) => p.id === 'regular')).toBe(true);
    });

    it('throws AppError when Firestore document exists but items is not an array', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: 'corrupted-not-an-array',
      });

      await expect(fetchProgramCatalog()).rejects.toThrow(AppError);
    });

    it('throws AppError when Firestore document exists but lacks items field', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        corruptedField: true,
      });

      await expect(fetchProgramCatalog()).rejects.toThrow(AppError);
    });

    it('throws AppError when a program in catalog has invalid negative rate or price', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          {
            ...BUILT_IN_REGULAR_PROGRAM,
            juniorDoctorRate: -50,
          },
        ],
      });

      await expect(fetchProgramCatalog()).rejects.toThrow(AppError);
    });

    it('throws AppError when a program in catalog has invalid ID format', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          {
            ...BUILT_IN_REGULAR_PROGRAM,
            id: 'invalid id with spaces!',
          },
        ],
      });

      await expect(fetchProgramCatalog()).rejects.toThrow(AppError);
    });
  });

  describe('createProgram', () => {
    it('creates a new custom program, updates Firestore, and writes audit log', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });

      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-test-1');

      const created = await createProgram(
        {
          id: 'cardio',
          name: 'برنامج تأهيل القلب',
          defaultPatientPrice: 180,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
        },
        'admin-uid',
        'مدير المركز'
      );

      expect(created.id).toBe('cardio');
      expect(created.name).toBe('برنامج تأهيل القلب');
      expect(created.isActive).toBe(true);
      expect(updateSpy).toHaveBeenCalledWith(
        'clinical_options',
        'programs',
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ id: 'regular' }),
            expect.objectContaining({ id: 'cardio' }),
          ]),
        })
      );
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'إنشاء برنامج علاجي',
          userId: 'admin-uid',
        })
      );
    });

    it('rejects creating a program with id "regular"', async () => {
      await expect(
        createProgram(
          {
            id: 'regular',
            name: 'برنامج عادي جديد',
            defaultPatientPrice: 100,
            juniorDoctorRate: 40,
            seniorDoctorRate: 50,
          },
          'admin-uid',
          'مدير المركز'
        )
      ).rejects.toThrow(AppError);
    });

    it('rejects creating a program with existing id conflict', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          BUILT_IN_REGULAR_PROGRAM,
          {
            id: 'scoliosis',
            name: 'برنامج الجنف',
            defaultPatientPrice: 200,
            juniorDoctorRate: 60,
            seniorDoctorRate: 80,
            isActive: true,
          },
        ],
      });

      await expect(
        createProgram(
          {
            id: 'scoliosis',
            name: 'برنامج جنف مكرر',
            defaultPatientPrice: 200,
            juniorDoctorRate: 60,
            seniorDoctorRate: 80,
          },
          'admin-uid',
          'مدير المركز'
        )
      ).rejects.toThrow(AppError);
    });
  });

  describe('updateProgram', () => {
    it('updates a custom program and records audit log', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          BUILT_IN_REGULAR_PROGRAM,
          {
            id: 'scoliosis',
            name: 'برنامج الجنف',
            defaultPatientPrice: 200,
            juniorDoctorRate: 60,
            seniorDoctorRate: 80,
            isActive: true,
          },
        ],
      });

      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-test-2');

      const updated = await updateProgram(
        'scoliosis',
        {
          defaultPatientPrice: 220,
          seniorDoctorRate: 85,
        },
        'admin-uid',
        'مدير المركز'
      );

      expect(updated.defaultPatientPrice).toBe(220);
      expect(updated.seniorDoctorRate).toBe(85);
      expect(updateSpy).toHaveBeenCalled();
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'تعديل برنامج علاجي',
        })
      );
    });

    it('allows updating rates of regular program while preserving id and active status', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });

      vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-test-3');

      const updated = await updateProgram(
        'regular',
        {
          seniorDoctorRate: 55,
        },
        'admin-uid',
        'مدير المركز'
      );

      expect(updated.id).toBe('regular');
      expect(updated.seniorDoctorRate).toBe(55);
      expect(updated.isActive).toBe(true);
      expect(updated.isBuiltIn).toBe(true);
    });

    it('rejects deactivating regular program via updateProgram', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });

      await expect(
        updateProgram(
          'regular',
          {
            isActive: false,
          },
          'admin-uid',
          'مدير المركز'
        )
      ).rejects.toThrow(AppError);
    });

    it('throws AppError if program to update does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });

      await expect(
        updateProgram(
          'non-existent',
          { name: 'غير موجود' },
          'admin-uid',
          'مدير المركز'
        )
      ).rejects.toThrow(AppError);
    });
  });

  describe('toggleProgramActive', () => {
    it('toggles custom program status', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          BUILT_IN_REGULAR_PROGRAM,
          {
            id: 'neuro',
            name: 'تأهيل عصبي',
            defaultPatientPrice: 200,
            juniorDoctorRate: 50,
            seniorDoctorRate: 70,
            isActive: true,
          },
        ],
      });

      vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-test-4');

      const res = await toggleProgramActive('neuro', false, 'admin-uid', 'مدير المركز');
      expect(res.isActive).toBe(false);
    });

    it('rejects deactivating regular program', async () => {
      await expect(
        toggleProgramActive('regular', false, 'admin-uid', 'مدير المركز')
      ).rejects.toThrow(AppError);
    });
  });

  describe('deleteProgram', () => {
    it('deletes a custom program and records audit log', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [
          BUILT_IN_REGULAR_PROGRAM,
          {
            id: 'neuro',
            name: 'تأهيل عصبي',
            defaultPatientPrice: 200,
            juniorDoctorRate: 50,
            seniorDoctorRate: 70,
            isActive: true,
          },
        ],
      });

      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-test-5');

      await deleteProgram('neuro', 'admin-uid', 'مدير المركز');

      expect(updateSpy).toHaveBeenCalledWith(
        'clinical_options',
        'programs',
        expect.objectContaining({
          items: [BUILT_IN_REGULAR_PROGRAM],
        })
      );
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'حذف برنامج علاجي',
        })
      );
    });

    it('strictly forbids deleting the built-in regular program', async () => {
      await expect(
        deleteProgram('regular', 'admin-uid', 'مدير المركز')
      ).rejects.toThrow(AppError);
    });

    it('throws AppError if program to delete does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });

      await expect(
        deleteProgram('ghost-program', 'admin-uid', 'مدير المركز')
      ).rejects.toThrow(AppError);
    });
  });

  describe('Catalog Integrity & Write Safety (Fail Closed)', () => {
    it('prevents createProgram from executing a destructive write when catalog is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: 'malformed_items_string',
      });
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');
      const createDocSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      await expect(
        createProgram(
          {
            id: 'sports',
            name: 'تأهيل رياضي',
            defaultPatientPrice: 150,
            juniorDoctorRate: 40,
            seniorDoctorRate: 60,
          },
          'usr-123',
          'د. مصطفى'
        )
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
      expect(createDocSpy).not.toHaveBeenCalled();
    });

    it('prevents updateProgram from executing a write when catalog is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [{ id: 'corrupted', defaultPatientPrice: -99 }],
      });
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');

      await expect(
        updateProgram(
          'regular',
          { seniorDoctorRate: 55 },
          'usr-123',
          'د. مصطفى'
        )
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('prevents deleteProgram from executing a write when catalog is malformed', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        invalidCatalogData: 12345,
      });
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');

      await expect(
        deleteProgram('any-program', 'usr-123', 'د. مصطفى')
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
    });
  });

  describe('Authentication Identity & Actor Verification', () => {
    it('rejects createProgram when actorUid is empty or unauthenticated without writing or logging', async () => {
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        createProgram(
          {
            id: 'sports',
            name: 'تأهيل رياضي',
            defaultPatientPrice: 150,
            juniorDoctorRate: 40,
            seniorDoctorRate: 60,
          },
          '',
          ''
        )
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('rejects updateProgram when actorUid is missing or whitespace', async () => {
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        updateProgram('regular', { seniorDoctorRate: 55 }, '   ', '')
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('rejects deleteProgram when actorUid is missing', async () => {
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog');

      await expect(
        deleteProgram('scoliosis', '')
      ).rejects.toThrow(AppError);

      expect(updateSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('records real authenticated actor UID, name, and role in audit log and payload without fake admin identity', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-actor-1');

      await createProgram(
        {
          id: 'cardio',
          name: 'تأهيل قلبي',
          defaultPatientPrice: 180,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
        },
        'usr-real-99',
        'د. حسني الجويلي',
        'doctor'
      );

      expect(updateSpy).toHaveBeenCalledWith(
        'clinical_options',
        'programs',
        expect.objectContaining({
          updatedBy: 'د. حسني الجويلي',
        })
      );

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'usr-real-99',
          userName: 'د. حسني الجويلي',
          userRole: 'doctor',
        })
      );
    });

    it('uses real actor UID as name if actorName is empty, never fabricating a fake identity', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        items: [BUILT_IN_REGULAR_PROGRAM],
      });
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValueOnce();
      const auditSpy = vi.spyOn(auditLogApi, 'recordAuditLog').mockResolvedValueOnce('log-actor-2');

      await createProgram(
        {
          id: 'neuro',
          name: 'تأهيل عصبي',
          defaultPatientPrice: 200,
          juniorDoctorRate: 50,
          seniorDoctorRate: 70,
        },
        'usr-actor-no-name',
        ''
      );

      expect(updateSpy).toHaveBeenCalledWith(
        'clinical_options',
        'programs',
        expect.objectContaining({
          updatedBy: 'usr-actor-no-name',
        })
      );

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'usr-actor-no-name',
          userName: 'usr-actor-no-name',
        })
      );
    });
  });
});
