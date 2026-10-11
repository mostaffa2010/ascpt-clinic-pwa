import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchStaffList,
  fetchStaffPage,
  fetchDoctorProfile,
  updateDoctorConfig,
  updateStaffStatus,
  deleteStaffUser,
  createStaffUser,
} from '@/features/administration/api/staffApi';
import {
  fetchClinicSettings,
  updateClinicSettings,
  DEFAULT_CLINIC_SETTINGS,
} from '@/features/administration/api/clinicSettingsApi';
import {
  fetchAuditLogs,
  recordAuditLog,
} from '@/features/administration/api/auditLogApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';

describe('Administration Feature APIs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Staff & Doctor API', () => {
    it('fetches staff list with bounded query and extracts doctor schedule/rates', async () => {
      const mockRawUsers = [
        {
          uid: 'user-admin',
          name: 'مدير المركز',
          email: 'admin@clinic.com',
          role: 'admin',
          active: true,
        },
        {
          uid: 'user-doctor',
          name: 'د. حسني الجويلي',
          email: 'doc@clinic.com',
          role: 'doctor',
          active: true,
          shift: 'sat_mon_wed',
          seniorityLevel: 'senior',
          canExamine: true,
          examinationRate: 100,
          regularSessionRate: 50,
          scoliosisRate: 90,
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockRawUsers);

      const staff = await fetchStaffList();

      expect(querySpy).toHaveBeenCalledWith('users', expect.any(Array));
      expect(staff).toHaveLength(2);

      const doc = staff.find((s) => s.role === 'doctor');
      expect(doc).toBeDefined();
      expect(doc?.doctorSchedule?.shiftLegacy).toBe('sat_mon_wed');
      expect(doc?.doctorSchedule?.workingDays).not.toContain(5); // Friday excluded
      expect(doc?.doctorRateConfig?.seniorityLevel).toBe('senior');
      expect(doc?.doctorRateConfig?.canExamine).toBe(true);
      expect(doc?.doctorRateConfig?.examinationRate).toBe(100);
      expect(doc?.doctorRateConfig?.legacyRates.regularSessionRate).toBe(50);
    });

    it('fetches single doctor profile and throws not-found for nonexistent doctor', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      await expect(fetchDoctorProfile('nonexistent')).rejects.toThrow();
    });

    it('updates doctor configuration and writes audit log', async () => {
      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('log-1');

      await updateDoctorConfig(
        {
          targetUid: 'doc-1',
          name: 'د. حسني الجويلي',
          rateConfig: {
            seniorityLevel: 'senior',
            examinationRate: 150,
            legacyRates: {
              regularSessionRate: 70,
            },
          },
        },
        'admin-1',
        'مدير النظام'
      );

      expect(updateSpy).toHaveBeenCalledWith(
        'users',
        'doc-1',
        expect.objectContaining({
          name: 'د. حسني الجويلي',
          seniorityLevel: 'senior',
          examinationRate: 150,
          regularSessionRate: 70,
        })
      );
      expect(createSpy).toHaveBeenCalledWith('audit_logs', expect.any(Object), expect.any(String));
    });

    it('fetches staff page with cursor and handles hasNextPage and nextCursor accurately', async () => {
      const mockUsers = [
        { uid: 'u-1', name: 'User 1', email: 'a@clinic.com', role: 'receptionist', active: true },
        { uid: 'u-2', name: 'User 2', email: 'b@clinic.com', role: 'doctor', active: true },
        { uid: 'u-3', name: 'User 3', email: 'c@clinic.com', role: 'admin', active: true },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockUsers);

      const page = await fetchStaffPage({ pageSize: 2, cursor: 'a@clinic.com' });

      expect(querySpy).toHaveBeenCalledWith('users', expect.any(Array));
      expect(page.items).toHaveLength(2);
      expect(page.hasNextPage).toBe(true);
      expect(page.nextCursor).toBe('b@clinic.com');
      expect(page.totalFetched).toBe(2);
    });

    it('updates staff active status via server endpoint and records audit log', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      });
      global.fetch = mockFetch;

      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('log-2');

      await updateStaffStatus(
        { targetUid: 'user-rec', active: false },
        'admin-1',
        'مدير النظام',
        'mock-token'
      );

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/admin/users',
        expect.objectContaining({
          method: 'PATCH',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-token',
          }),
          body: JSON.stringify({ targetUid: 'user-rec', active: false }),
        })
      );
      expect(createSpy).toHaveBeenCalledWith('audit_logs', expect.any(Object), expect.any(String));
    });

    it('fails closed when updateStaffStatus server call fails with zero Firestore fallback', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Internal server error' }),
      });
      global.fetch = mockFetch;

      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument');

      await expect(
        updateStaffStatus(
          { targetUid: 'user-rec', active: false },
          'admin-1',
          'مدير النظام',
          'mock-token'
        )
      ).rejects.toThrow();

      // Zero direct Firestore fallback allowed
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('creates staff user via server endpoint', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ user: { uid: 'new-uid' } }),
      });
      global.fetch = mockFetch;

      const res = await createStaffUser(
        {
          name: 'موظف تجريبي',
          email: 'test@clinic.com',
          password: 'password123',
          role: 'receptionist',
        },
        'mock-token'
      );

      expect(res.uid).toBe('new-uid');
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/admin/users',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-token',
          }),
        })
      );
    });

    it('deletes staff user via server endpoint and records audit log', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      });
      global.fetch = mockFetch;

      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('log-del');

      await deleteStaffUser('del-uid', 'admin-1', 'المدير', 'mock-token');

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/admin/users',
        expect.objectContaining({
          method: 'DELETE',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-token',
          }),
        })
      );
      expect(createSpy).toHaveBeenCalledWith('audit_logs', expect.any(Object), expect.any(String));
    });

    it('fails closed when deleteStaffUser server call fails with zero Firestore fallback', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Internal server error' }),
      });
      global.fetch = mockFetch;

      const deleteSpy = vi.spyOn(firestoreAdapter, 'deleteDocument');

      await expect(
        deleteStaffUser('del-uid', 'admin-1', 'المدير', 'mock-token')
      ).rejects.toThrow();

      // Zero direct Firestore fallback allowed
      expect(deleteSpy).not.toHaveBeenCalled();
    });
  });

  describe('Clinic Settings API', () => {
    it('returns default clinic settings if document is not found', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      const settings = await fetchClinicSettings();
      expect(settings.brandName).toBe(DEFAULT_CLINIC_SETTINGS.brandName);
      expect(settings.director.name).toBe(DEFAULT_CLINIC_SETTINGS.director.name);
    });

    it('updates clinic settings, validates schema, and writes audit log', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);
      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce(undefined);
      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValue('log-settings');

      const updated = await updateClinicSettings(
        {
          brandName: 'مركز الإسكندرية الدولي',
          shortName: 'المركز الدولي',
        },
        'admin-1',
        'المدير العام'
      );

      expect(updated.brandName).toBe('مركز الإسكندرية الدولي');
      expect(updateSpy).toHaveBeenCalledWith(
        'clinic_settings',
        'general',
        expect.objectContaining({ brandName: 'مركز الإسكندرية الدولي' })
      );
      expect(createSpy).toHaveBeenCalledWith('audit_logs', expect.any(Object), expect.any(String));
    });
  });

  describe('Audit Log API', () => {
    it('fetches audit logs with bounded ordering', async () => {
      const mockLogs = [
        {
          id: 'log-1',
          actionType: 'إنشاء حساب موظف',
          description: 'تم إنشاء حساب موظف جديد',
          userId: 'admin-1',
          userName: 'المدير العام',
          userRole: 'admin',
          timestamp: '2026-10-11',
          timestampRaw: 1791730000000,
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockLogs);

      const logs = await fetchAuditLogs({ limitCount: 20 });
      expect(querySpy).toHaveBeenCalledWith('audit_logs', expect.any(Array));
      expect(logs).toHaveLength(1);
      expect(logs[0]?.id).toBe('log-1');
    });

    it('propagates error when recording audit log encounters underlying failure', async () => {
      vi.spyOn(firestoreAdapter, 'createDocument').mockRejectedValueOnce(new Error('Network error'));

      await expect(
        recordAuditLog({
          actionType: 'تجربة',
          description: 'وصف التجربة',
          userId: 'admin-1',
          userName: 'المدير',
        })
      ).rejects.toThrow();
    });
  });
});
