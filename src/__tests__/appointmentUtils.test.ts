import { describe, it, expect } from 'vitest';
import {
  isFriday,
  calculateSlotOccupancy,
  checkAppointmentConflict,
  formatRecurringDays,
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
});
