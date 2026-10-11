import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchAppointments,
  fetchAppointmentById,
  createAppointment,
  updateAppointment,
  cancelAppointment,
} from '@/features/appointments/api/appointmentApi';
import * as firestoreAdapter from '@/shared/lib/firebase/firestoreAdapter';
import { AppError } from '@/shared/lib/errors';

describe('Appointment API Service Layer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchAppointments', () => {
    it('executes bounded query without clinicId equality filter', async () => {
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

      const querySpy = vi
        .spyOn(firestoreAdapter, 'queryDocuments')
        .mockResolvedValueOnce(mockDocs);

      const result = await fetchAppointments({ filters: { date: '2026-10-17' } });

      expect(querySpy).toHaveBeenCalledTimes(1);
      const constraints = querySpy.mock.calls[0]?.[1] as Array<unknown>;
      const stringified = JSON.stringify(constraints);

      // Verify NO clinicId equality filter
      expect(stringified.includes('clinicId')).toBe(false);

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
      // Mock no existing conflict
      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValueOnce([]);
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

      vi.spyOn(firestoreAdapter, 'queryDocuments').mockResolvedValueOnce([existingDoc]);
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
    it('updates appointment and rejects Friday changes', async () => {
      // 2026-10-16 is Friday
      await expect(
        updateAppointment('appt-1', { date: '2026-10-16' })
      ).rejects.toThrow(AppError);

      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce();

      vi.spyOn(firestoreAdapter, 'getDocument').mockResolvedValueOnce({
        id: 'appt-1',
        patientId: 'p-1',
        patientName: 'مريض',
        doctorUid: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '18:30',
        date: '2026-10-17',
        status: 'scheduled',
      });

      const updated = await updateAppointment('appt-1', { timeSlot: '18:30' });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(updated.timeSlot).toBe('18:30');
    });
  });

  describe('cancelAppointment', () => {
    it('updates status to cancelled and preserves audit metadata', async () => {
      const updateSpy = vi
        .spyOn(firestoreAdapter, 'updateDocument')
        .mockResolvedValueOnce();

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
});
