import { describe, it, expect } from 'vitest';
import {
  isFriday,
  calculateSlotOccupancy,
  checkAppointmentConflict,
  formatRecurringDays,
  resolveDailyOccurrences,
  evaluateAppointmentConflict,
  MAX_BEDS_PER_SLOT,
} from '@/features/appointments/utils/appointmentUtils';
import type { Appointment } from '@/features/appointments/types/appointmentTypes';

describe('Appointment Utilities', () => {
  it('correctly identifies Fridays and non-Fridays', () => {
    // 2026-10-16 is Friday
    expect(isFriday('2026-10-16')).toBe(true);
    // 2026-10-17 is Saturday
    expect(isFriday('2026-10-17')).toBe(false);
    // 2026-10-18 is Sunday
    expect(isFriday('2026-10-18')).toBe(false);
    // 2026-10-23 is Friday
    expect(isFriday('2026-10-23')).toBe(true);
  });

  it('calculates slot occupancy and bed capacity accurately', () => {
    const mockAppts: Appointment[] = Array.from({ length: 6 }).map((_, i) => ({
      id: `a-${i}`,
      patientId: `p-${i}`,
      patientName: `مريض ${i}`,
      doctorId: 'doc-1',
      doctorName: 'د. حسني',
      timeSlot: '15:30',
      date: '2026-10-17',
      status: 'scheduled',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));

    const occupancy = calculateSlotOccupancy(mockAppts, '15:30', '2026-10-17');
    expect(occupancy.totalAppointments).toBe(6);
    expect(occupancy.maxBeds).toBe(MAX_BEDS_PER_SLOT);
    expect(occupancy.isFull).toBe(true);
    expect(occupancy.isOverCapacity).toBe(false);

    // Add 1 more to test over capacity
    const overAppts = [
      ...mockAppts,
      {
        id: 'a-over',
        patientId: 'p-over',
        patientName: 'مريض إضافي',
        doctorId: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '15:30',
        date: '2026-10-17',
        status: 'scheduled' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const overOccupancy = calculateSlotOccupancy(overAppts, '15:30', '2026-10-17');
    expect(overOccupancy.totalAppointments).toBe(7);
    expect(overOccupancy.isOverCapacity).toBe(true);
  });

  it('detects scheduling conflict for the same patient on the same slot', () => {
    const existing: Appointment[] = [
      {
        id: 'existing-1',
        patientId: 'patient-abc',
        patientName: 'فاطمة إبراهيم',
        doctorId: 'doc-1',
        doctorName: 'د. حسني',
        timeSlot: '16:30',
        date: '2026-10-17',
        status: 'scheduled',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const conflict = checkAppointmentConflict(existing, {
      patientId: 'patient-abc',
      date: '2026-10-17',
      timeSlot: '16:30',
    });

    expect(conflict.hasConflict).toBe(true);
    expect(conflict.reason).toContain('المريض لديه حجز آخر مؤكد');

    // Different date -> No conflict
    const noConflictDate = checkAppointmentConflict(existing, {
      patientId: 'patient-abc',
      date: '2026-10-18',
      timeSlot: '16:30',
    });
    expect(noConflictDate.hasConflict).toBe(false);

    // Cancelled appointment -> No conflict
    const cancelledExisting: Appointment[] = [
      {
        ...existing[0]!,
        status: 'cancelled',
      },
    ];
    const noConflictCancelled = checkAppointmentConflict(cancelledExisting, {
      patientId: 'patient-abc',
      date: '2026-10-17',
      timeSlot: '16:30',
    });
    expect(noConflictCancelled.hasConflict).toBe(false);
  });

  it('formats recurring days correctly', () => {
    expect(formatRecurringDays([6, 1, 3])).toBe('سبت - إثنين - أربع');
    expect(formatRecurringDays([0, 2, 4])).toBe('أحد - ثلاثاء - خميس');
    expect(formatRecurringDays([6, 0, 1, 2, 3, 4])).toBe('يومياً (عدا الجمعة)');
  });

  describe('resolveDailyOccurrences', () => {
    const recurringMaster: Appointment = {
      id: 'master-rec',
      patientId: 'p-rec',
      patientName: 'أحمد علي',
      doctorId: 'doc-1',
      doctorName: 'د. حسني',
      timeSlot: '15:30',
      daysOfWeek: [6, 1, 3], // Sat, Mon, Wed
      startDate: '2026-10-01',
      cancelledDates: ['2026-10-19'], // Apology on Mon Oct 19
      status: 'scheduled',
      createdAt: '2026-10-01T10:00:00Z',
      updatedAt: '2026-10-01T10:00:00Z',
    };

    const oneOffMaster: Appointment = {
      id: 'master-oneoff',
      patientId: 'p-one',
      patientName: 'مريم شريف',
      doctorId: 'doc-2',
      doctorName: 'د. سارة',
      timeSlot: '16:30',
      date: '2026-10-17', // Saturday
      status: 'scheduled',
      createdAt: '2026-10-10T10:00:00Z',
      updatedAt: '2026-10-10T10:00:00Z',
    };

    it('resolves occurrences for matching Saturday (2026-10-17)', () => {
      const occurrences = resolveDailyOccurrences(
        [recurringMaster, oneOffMaster],
        '2026-10-17'
      );

      expect(occurrences).toHaveLength(2);
      expect(occurrences.map((o) => o.patientName)).toContain('أحمد علي');
      expect(occurrences.map((o) => o.patientName)).toContain('مريم شريف');

      const recOcc = occurrences.find((o) => o.patientId === 'p-rec')!;
      expect(recOcc.isRecurring).toBe(true);
      expect(recOcc.isCancelledForDate).toBe(false);
      expect(recOcc.date).toBe('2026-10-17');
    });

    it('honors single-day apology in cancelledDates without cancelling entire schedule', () => {
      // 2026-10-19 is Monday (matching daysOfWeek=[6, 1, 3]), but in cancelledDates
      const occurrences = resolveDailyOccurrences([recurringMaster], '2026-10-19');

      expect(occurrences).toHaveLength(1);
      const occ = occurrences[0]!;
      expect(occ.patientName).toBe('أحمد علي');
      expect(occ.isCancelledForDate).toBe(true);
      expect(occ.status).toBe('cancelled');
    });

    it('strictly returns empty array on Fridays (clinic closure)', () => {
      // 2026-10-16 is Friday
      const occurrences = resolveDailyOccurrences(
        [recurringMaster, oneOffMaster],
        '2026-10-16'
      );
      expect(occurrences).toEqual([]);
    });

    it('excludes masters whose course ended before target date', () => {
      const expiredMaster: Appointment = {
        ...recurringMaster,
        id: 'master-expired',
        endDate: '2026-10-10', // Course finished earlier
      };

      const occurrences = resolveDailyOccurrences([expiredMaster], '2026-10-17');
      expect(occurrences).toHaveLength(0);
    });
  });

  describe('evaluateAppointmentConflict', () => {
    it('detects over-capacity when slot reaches MAX_BEDS_PER_SLOT (6)', () => {
      const existingOccurrences = Array.from({ length: 6 }).map((_, i) => ({
        occurrenceId: `occ-${i}`,
        masterId: `m-${i}`,
        date: '2026-10-17',
        timeSlot: '15:30',
        timeSlotLabel: '٣:٣٠ م',
        patientId: `p-${i}`,
        patientName: `مريض ${i}`,
        doctorId: 'doc-1',
        doctorName: 'د. حسني',
        status: 'scheduled' as const,
        isRecurring: false,
        isCancelledForDate: false,
        isAttendedForDate: false,
        sourceMaster: {} as Appointment,
      }));

      const evaluation = evaluateAppointmentConflict(existingOccurrences, {
        patientId: 'new-patient',
        doctorId: 'doc-1',
        date: '2026-10-17',
        timeSlot: '15:30',
      });

      expect(evaluation.status).toBe('capacity-exceeded');
      expect(evaluation.isAllowed).toBe(false);
      expect(evaluation.slotOccupancy.isFull).toBe(true);
    });

    it('rejects duplicate patient booking in the same slot on the same day', () => {
      const existingOccurrences = [
        {
          occurrenceId: 'occ-dup',
          masterId: 'm-dup',
          date: '2026-10-17',
          timeSlot: '15:30',
          timeSlotLabel: '٣:٣٠ م',
          patientId: 'patient-target',
          patientName: 'سامي عبد الله',
          doctorId: 'doc-1',
          doctorName: 'د. حسني',
          status: 'scheduled' as const,
          isRecurring: false,
          isCancelledForDate: false,
          isAttendedForDate: false,
          sourceMaster: {} as Appointment,
        },
      ];

      const evaluation = evaluateAppointmentConflict(existingOccurrences, {
        patientId: 'patient-target',
        doctorId: 'doc-2', // Different doctor, but same patient & time slot
        date: '2026-10-17',
        timeSlot: '15:30',
      });

      expect(evaluation.status).toBe('duplicate');
      expect(evaluation.isAllowed).toBe(false);
    });

    it('allows booking when slot has available beds and no duplicate', () => {
      const evaluation = evaluateAppointmentConflict([], {
        patientId: 'patient-new',
        doctorId: 'doc-1',
        date: '2026-10-17',
        timeSlot: '15:30',
      });

      expect(evaluation.status).toBe('available');
      expect(evaluation.isAllowed).toBe(true);
    });
  });
});
