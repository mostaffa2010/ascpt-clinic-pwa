import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchPatients,
  fetchPatientById,
  searchPatients,
  createPatient,
  updatePatient,
} from '@/features/patients/api/patientApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import { AppError } from '@/shared/lib/errors';

describe('Patient Feature API', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchPatients', () => {
    it('throws validation error if clinicId is empty', async () => {
      await expect(fetchPatients('')).rejects.toThrow(AppError);
      await expect(fetchPatients('   ')).rejects.toThrow(AppError);
    });

    it('queries Firestore with clinicId boundary and parses valid patients', async () => {
      const mockDocs = [
        {
          id: 'p-1',
          clinicId: 'clinic-ascpt',
          name: 'طارق عبد المنعم',
          phone: '01011112222',
          billing: 'cash',
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockDocs);

      const result = await fetchPatients('clinic-ascpt');
      expect(querySpy).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('طارق عبد المنعم');
    });
  });

  describe('fetchPatientById', () => {
    it('throws not-found AppError when patient document does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      try {
        await fetchPatientById('clinic-ascpt', 'non-existent-id');
        expect.fail('Should have thrown AppError');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.category).toBe('not-found');
        expect(appErr.code).toBe('patient-not-found');
      }
    });

    it('throws permission AppError if patient clinicId does not match current tenant', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'p-alien',
        clinicId: 'different-clinic-id', // Mismatch!
        name: 'مريض من عيادة أخرى',
        phone: '01200000000',
        billing: 'cash',
      });

      try {
        await fetchPatientById('clinic-ascpt', 'p-alien');
        expect.fail('Should have blocked cross-tenant access');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.category).toBe('permission');
        expect(appErr.code).toBe('tenant-mismatch');
      }
    });

    it('returns valid patient when clinicId matches tenant', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'p-valid',
        clinicId: 'clinic-ascpt',
        name: 'كريم محمود',
        phone: '01512345678',
        billing: 'cash',
      });

      const patient = await fetchPatientById('clinic-ascpt', 'p-valid');
      expect(patient.id).toBe('p-valid');
      expect(patient.name).toBe('كريم محمود');
    });
  });

  describe('searchPatients', () => {
    it('returns empty array when search input is empty', async () => {
      const res = await searchPatients('clinic-ascpt', '   ');
      expect(res).toEqual([]);
    });

    it('routes to phone search when input contains 6 or more digits', async () => {
      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce([
          {
            id: 'p-phone',
            clinicId: 'clinic-ascpt',
            name: 'يوسف شريف',
            phone: '01012345678',
            billing: 'cash',
          },
        ]);

      const res = await searchPatients('clinic-ascpt', '01012345678');
      expect(querySpy).toHaveBeenCalledTimes(1);
      expect(res).toHaveLength(1);
      expect(res[0]?.name).toBe('يوسف شريف');
    });
  });

  describe('createPatient & updatePatient', () => {
    it('attaches clinicId and normalizes doctor honorific prefix on create', async () => {
      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('new-doc-id');

      const newId = await createPatient(
        'clinic-ascpt',
        {
          name: 'سمير خليل',
          phone: '01122334455',
          gender: 'male',
          billing: 'cash',
          doctor: 'حسني الجويلي', // Without prefix
        },
        'موظف استقبال'
      );

      expect(newId).toBe('new-doc-id');
      expect(createSpy).toHaveBeenCalledTimes(1);
      const payload = createSpy.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.clinicId).toBe('clinic-ascpt');
      expect(payload.doctor).toBe('د. حسني الجويلي');
      expect(payload.createdBy).toBe('موظف استقبال');
    });

    it('updates patient only after confirming tenant ownership', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'p-update',
        clinicId: 'clinic-ascpt',
        name: 'قديم',
        phone: '01000000000',
        billing: 'cash',
      });

      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce();

      await updatePatient(
        'clinic-ascpt',
        'p-update',
        {
          name: 'اسم جديد',
        },
        'مشرف النظام'
      );

      expect(updateSpy).toHaveBeenCalledTimes(1);
      const payload = updateSpy.mock.calls[0]?.[2] as Record<string, unknown>;
      expect(payload.name).toBe('اسم جديد');
      expect(payload.lastUpdatedBy).toBe('مشرف النظام');
    });
  });
});
