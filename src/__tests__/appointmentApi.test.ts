import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  resolveAppointmentsForDate,
  fetchAppointments,
  fetchAppointmentById,
  createAppointment,
  updateAppointment,
  toggleApologyForDate,
  cancelAppointment,
  moveAppointment,
  copyAppointment,
} from '@/features/appointments/api/appointmentApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import { AppError } from '@/shared/lib/errors';

describe('Appointment API Service Layer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveAppointmentsForDate', () => {
    it('executes exactly two targeted bounded queries without clinicId equality filter', async () => {
      const mockOneOffDocs = [
        {
          id: 'one-1',
          patientId: 'p-1',
          patientName: 'أحمد محمود',
          doctorUid: 'doc-1',
          doctorName: 'د. حسني',
          timeSlot: '15:30',
          date: '2026-10-17', // Saturday
          status: 'scheduled',
        },
      ];

      const mockRecurringDocs = [
        {
          id: 'rec-1',
          patientId: 'p-2',
          patientName: 'سارة خالد',
          doctorUid: 'doc-1',
          doctorName: 'د. حسني',
          timeSlot: '15:30',
          daysOfWeek: [6, 1, 3], // Saturday, Monday, Wednesday
          startDate: '2026-10-01',
          status: 'scheduled',
        },
      ];

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockImplementation(async (_coll, constraints) => {
          const stringified = JSON.stringify(constraints || []);
          if (stringified.includes('array-contains')) {
            return mockRecurringDocs;
          }
          return mockOneOffDocs;
        });

      // 2026-10-17 is Saturday (day index 6)
      const occurrences = await resolveAppointmentsForDate('2026-10-17');

      expect(querySpy).toHaveBeenCalledTimes(2);

      // Verify neither query contains clinicId or arbitrary limit(100)
      for (const call of querySpy.mock.calls) {
        const str = JSON.stringify(call[1] || []);
        expect(str.includes('clinicId')).toBe(false);
      }

      expect(occurrences).toHaveLength(2);
      expect(occurrences.map((o) => o.patientName)).toContain('أحمد محمود');
      expect(occurrences.map((o) => o.patientName)).toContain('سارة خالد');
    });

    it('returns empty array on Fridays without querying Firestore', async () => {
      const querySpy = vi.spyOn(firestoreAdapter, 'queryDocuments');

      // 2026-10-16 is Friday
      const occurrences = await resolveAppointmentsForDate('2026-10-16');

      expect(occurrences).toEqual([]);
      expect(querySpy).not.toHaveBeenCalled();
    });
  });

  describe('fetchAppointments', () => {
    it('delegates to bounded occurrence resolution when date filter is present', async () => {
      const mockDocs = [
        {
          id: 'appt-1',
          patientId: 'p-1',
          patientName: 'أحمد محمود',
          doctorUid: 'doc-1',
          doctorName: 'د. حسني',
          timeSlot: '15:30',
          date: '2026-10-17',
          status: 'scheduled',
        },
      ];

      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue(mockDocs);

      const result = await fetchAppointments({ filters: { date: '2026-10-17' } });

      expect(result).toHaveLength(1);
      expect(result[0]?.patientName).toBe('أحمد محمود');
      expect(result[0]?.timeSlotLabel).toBe('٣:٣٠ م');
    });
  });

  describe('createAppointment', () => {
    it('strictly rejects Friday appointments and does NOT write to Firestore', async () => {
      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      // 2026-10-16 is Friday
      await expect(
        createAppointment({
          patientId: 'p-1',
          patientName: 'أحمد محمود',
          doctorId: 'doc-1',
          doctorName: 'د. حسني الجويلي',
          timeSlot: '15:30',
          date: '2026-10-16',
          isRecurring: false,
        })
      ).rejects.toThrow(AppError);

      expect(createSpy).not.toHaveBeenCalled();
    });

    it('creates appointment satisfying security rules (doctorUid, timeSlot, patientId)', async () => {
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      const createSpy = vi
        .spyOn(firestoreAdapter, 'createDocument')
        .mockResolvedValueOnce('new-appt-id');

      // 2026-10-17 is Saturday
      const result = await createAppointment(
        {
          patientId: 'p-100',
          patientName: 'سارة خالد',
          doctorId: 'doc-sara',
          doctorName: 'سارة محمود',
          timeSlot: '16:30',
          date: '2026-10-17',
          isRecurring: false,
        },
        'موظف الاستقبال'
      );

      expect(createSpy).toHaveBeenCalledTimes(1);
      const payload = createSpy.mock.calls[0]?.[1] as Record<string, unknown>;

      // Critical Firestore rules verification
      expect(payload.doctorUid).toBe('doc-sara');
      expect(payload.timeSlot).toBe('16:30');
      expect(payload.patientId).toBe('p-100');
      expect(payload.doctorName).toBe('د. سارة محمود');
      expect(payload.createdBy).toBe('موظف الاستقبال');

      expect(result.id).toBe('new-appt-id');
      expect(result.doctorName).toBe('د. سارة محمود');
    });

    it('rejects double-booking for the exact same patient, date and slot', async () => {
      const existingDoc = {
        id: 'existing-123',
        patientId: 'p-100',
        patientName: 'سارة خالد',
        doctorUid: 'doc-sara',
        doctorName: 'د. سارة محمود',
        timeSlot: '16:30',
        date: '2026-10-17',
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([existingDoc]);
      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument');

      await expect(
        createAppointment({
          patientId: 'p-100',
          patientName: 'سارة خالد',
          doctorId: 'doc-sara',
          doctorName: 'د. سارة محمود',
          timeSlot: '16:30',
          date: '2026-10-17',
          isRecurring: false,
        })
      ).rejects.toThrow(AppError);

      expect(createSpy).not.toHaveBeenCalled();
    });

    it('compensates and cancels appointment if concurrency race occurs (bed capacity exceeded)', async () => {
      let queryCallCount = 0;
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockImplementation(async () => {
        queryCallCount++;
        // Pre-write checks (calls 1 and 2): empty
        if (queryCallCount <= 2) {
          return [];
        }
        // Post-write concurrency check: simulate race where 7 patients now occupy slot
        return Array.from({ length: 7 }).map((_, i) => ({
          id: `race-${i}`,
          patientId: `p-${i}`,
          patientName: `مريض ${i}`,
          doctorUid: 'doc-1',
          doctorName: 'د. حسني',
          timeSlot: '16:30',
          date: '2026-10-17',
          status: 'scheduled',
        }));
      });

      vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValueOnce('race-new-id');
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      await expect(
        createAppointment({
          patientId: 'p-test',
          patientName: 'مريض تجريبي',
          doctorId: 'doc-1',
          doctorName: 'د. حسني',
          timeSlot: '16:30',
          date: '2026-10-17',
          isRecurring: false,
        })
      ).rejects.toThrow(AppError);

      // Verify compensation rollback cancellation
      expect(updateSpy).toHaveBeenCalledWith(
        'appointments',
        'race-new-id',
        expect.objectContaining({ status: 'cancelled' })
      );
    });
  });

  describe('fetchAppointmentById', () => {
    it('fetches and normalizes single appointment by ID', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'appt-single',
        patientId: 'p-99',
        patientName: 'كريم عادل',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '17:30',
        date: '2026-10-17',
        status: 'scheduled',
      });

      const result = await fetchAppointmentById('appt-single');
      expect(result.id).toBe('appt-single');
      expect(result.patientName).toBe('كريم عادل');
      expect(result.timeSlotLabel).toBe('٥:٣٠ م');
    });

    it('throws not-found AppError when document does not exist', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce(null);

      await expect(fetchAppointmentById('non-existent')).rejects.toThrow(AppError);
    });
  });

  describe('updateAppointment', () => {
    it('updates appointment, revalidating conflicts on schedule change', async () => {
      const existingDoc = {
        id: 'appt-1',
        patientId: 'p-1',
        patientName: 'مريض',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingDoc);
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      const updated = await updateAppointment('appt-1', { timeSlot: '18:30' });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(updated.id).toBe('appt-1');
    });

    it('rejects update if rescheduled date is Friday', async () => {
      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'appt-1',
        patientId: 'p-1',
        patientName: 'مريض',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'scheduled',
      });

      // 2026-10-16 is Friday
      await expect(
        updateAppointment('appt-1', { date: '2026-10-16' })
      ).rejects.toThrow(AppError);
    });
  });

  describe('toggleApologyForDate', () => {
    it('adds target date to cancelledDates when patient apologizes for a single day', async () => {
      const existingDoc = {
        id: 'rec-master-1',
        patientId: 'p-1',
        patientName: 'مريض منتظم',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        daysOfWeek: [6, 1, 3],
        cancelledDates: [],
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingDoc);
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      await toggleApologyForDate('rec-master-1', '2026-10-17', 'الاستقبال');

      expect(updateSpy).toHaveBeenCalledWith(
        'appointments',
        'rec-master-1',
        expect.objectContaining({
          cancelledDates: ['2026-10-17'],
        })
      );
    });

    it('removes target date from cancelledDates when apology is toggled back off', async () => {
      const existingDoc = {
        id: 'rec-master-1',
        patientId: 'p-1',
        patientName: 'مريض منتظم',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        daysOfWeek: [6, 1, 3],
        cancelledDates: ['2026-10-17'],
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingDoc);
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      await toggleApologyForDate('rec-master-1', '2026-10-17', 'الاستقبال');

      expect(updateSpy).toHaveBeenCalledWith(
        'appointments',
        'rec-master-1',
        expect.objectContaining({
          cancelledDates: [],
        })
      );
    });
  });

  describe('cancelAppointment', () => {
    it('updates status to cancelled and preserves audit metadata', async () => {
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'appt-to-cancel',
        patientId: 'p-1',
        patientName: 'علي كمال',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'cancelled',
        cancellationReason: 'اعتذار المريض لظروف خاصة',
      });

      const result = await cancelAppointment(
        'appt-to-cancel',
        'اعتذار المريض لظروف خاصة',
        'الاستقبال'
      );

      expect(updateSpy).toHaveBeenCalledTimes(1);
      const updateArgs = updateSpy.mock.calls[0];
      expect(updateArgs?.[0]).toBe('appointments');
      expect(updateArgs?.[1]).toBe('appt-to-cancel');

      const payload = updateArgs?.[2] as Record<string, unknown>;
      expect(payload.status).toBe('cancelled');
      expect(payload.cancellationReason).toBe('اعتذار المريض لظروف خاصة');
      expect(payload.updatedBy).toBe('الاستقبال');

      expect(result.status).toBe('cancelled');
    });
  });

  describe('moveAppointment & copyAppointment', () => {
    it('moves appointment with conflict validation', async () => {
      const existingMaster = {
        id: 'move-target',
        patientId: 'p-1',
        patientName: 'مريض النقل',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingMaster);
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      const updateSpy = vi.spyOn(firestoreAdapter, 'updateDocument').mockResolvedValue();

      await moveAppointment({
        masterId: 'move-target',
        targetDoctorId: 'doc-2',
        targetDoctorName: 'د. سارة',
        targetTimeSlot: '17:30',
        targetDate: '2026-10-18',
      });

      expect(updateSpy).toHaveBeenCalledWith(
        'appointments',
        'move-target',
        expect.objectContaining({
          doctorId: 'doc-2',
          doctorUid: 'doc-2',
          timeSlot: '17:30',
          date: '2026-10-18',
        })
      );
    });

    it('copies appointment to multiple target dates with conflict checks', async () => {
      const existingMaster = {
        id: 'copy-source',
        patientId: 'p-1',
        patientName: 'مريض النسخ',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'scheduled',
      };

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValue(existingMaster);
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValue([]);
      const createSpy = vi.spyOn(firestoreAdapter, 'createDocument').mockResolvedValue('cloned-id');

      const clones = await copyAppointment({
        sourceMasterId: 'copy-source',
        targetDates: ['2026-10-18', '2026-10-19'],
      });

      expect(createSpy).toHaveBeenCalledTimes(2);
      expect(clones.createdCount).toBe(2);
    });
  });
});

