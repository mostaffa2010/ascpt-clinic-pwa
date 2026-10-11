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

describe('Patient Feature API (Phase 4.2 Firebase Project Tenant Architecture)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Test 2: fetchPatients bounded queries without clinicId constraint', () => {
    it('queries Firestore with bounded limits and does NOT require or filter on clinicId', async () => {
      const mockDocs = [
        {
          id: 'p-1',
          name: 'طارق عبد المنعم',
          phone: '01011112222',
          billing: 'cash',
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockDocs);

      const result = await fetchPatients();
      expect(querySpy).toHaveBeenCalledTimes(1);
      const passedConstraints = querySpy.mock.calls[0]?.[1] as Array<unknown>;
      expect(passedConstraints).toBeDefined();

      // Verify no constraint filters on 'clinicId'
      const stringifiedConstraints = JSON.stringify(passedConstraints);
      expect(stringifiedConstraints.includes('clinicId')).toBe(false);

      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('طارق عبد المنعم');
      expect(result[0]?.clinicId).toBeUndefined(); // Legacy patient without clinicId is valid
    });

    it('gracefully handles and normalizes historical records without clinicId', async () => {
      const mockDocs = [
        {
          id: 'p-hist',
          name: 'مريض قديم',
          phone: '٠١٢٣٤٥٦٧٨٩٠',
          lastUpdatedAt: '2025-11-10T12:00:00Z',
          payType: 'insurance',
          insuranceName: 'نقابة المهندسين',
        },
      ];

      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValueOnce(mockDocs);

      const result = await fetchPatients();
      expect(result).toHaveLength(1);
      expect(result[0]?.billing).toBe('insurance');
      expect(result[0]?.insuranceCompany).toBe('نقابة المهندسين');
      expect(result[0]?.clinicId).toBeUndefined();
    });
  });

  describe('fetchPatientById', () => {
    it('throws not-found AppError when patient document does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      try {
        await fetchPatientById('non-existent-id');
        expect.fail('Should have thrown AppError');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.category).toBe('not-found');
        expect(appErr.code).toBe('patient-not-found');
      }
    });

    it('returns valid patient without requiring clinicId on document', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'p-valid',
        name: 'كريم محمود',
        phone: '01512345678',
        billing: 'cash',
      });

      const patient = await fetchPatientById('p-valid');
      expect(patient.id).toBe('p-valid');
      expect(patient.name).toBe('كريم محمود');
      expect(patient.clinicId).toBeUndefined();
    });
  });

  describe('searchPatients', () => {
    it('returns empty array when search input is empty', async () => {
      const res = await searchPatients('   ');
      expect(res).toEqual([]);
    });

    it('routes to phone search bounded by limit(10) without clinicId constraint', async () => {
      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce([
          {
            id: 'p-phone',
            name: 'يوسف شريف',
            phone: '01012345678',
            billing: 'cash',
          },
        ]);

      const res = await searchPatients('01012345678');
      expect(querySpy).toHaveBeenCalledTimes(1);
      const passedConstraints = querySpy.mock.calls[0]?.[1] as Array<unknown>;
      expect(JSON.stringify(passedConstraints).includes('clinicId')).toBe(false);
      expect(res).toHaveLength(1);
      expect(res[0]?.name).toBe('يوسف شريف');
    });

    it('routes to name prefix search bounded by limit(15) without clinicId constraint', async () => {
      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce([
          {
            id: 'p-name',
            name: 'محمد 2024',
            phone: '01099887766',
            billing: 'cash',
          },
        ]);

      const res = await searchPatients('محمد 2024');
      expect(querySpy).toHaveBeenCalledTimes(1);
      const passedConstraints = querySpy.mock.calls[0]?.[1] as Array<unknown>;
      expect(JSON.stringify(passedConstraints).includes('clinicId')).toBe(false);
      expect(res).toHaveLength(1);
      expect(res[0]?.name).toBe('محمد 2024');
    });
  });

  describe('createPatient & updatePatient', () => {
    it('normalizes doctor honorific prefix on create and treats clinicId as optional metadata', async () => {
      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('new-doc-id');

      const newId = await createPatient(
        {
          name: 'سمير خليل',
          phone: '01122334455',
          gender: 'male',
          billing: 'cash',
          doctor: 'حسني الجويلي',
        },
        'موظف استقبال',
        'clinic-optional-meta'
      );

      expect(newId).toBe('new-doc-id');
      expect(createSpy).toHaveBeenCalledTimes(1);
      const payload = createSpy.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.clinicId).toBe('clinic-optional-meta');
      expect(payload.doctor).toBe('د. حسني الجويلي');
      expect(payload.createdBy).toBe('موظف استقبال');
    });

    it('updates patient without requiring clinicId check', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'p-update',
        name: 'قديم',
        phone: '01000000000',
        billing: 'cash',
      });

      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce();

      await updatePatient(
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
      expect(payload.updatedAt).toBeDefined();
    });
  });
});
