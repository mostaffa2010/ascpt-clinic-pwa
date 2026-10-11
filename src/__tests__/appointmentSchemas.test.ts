import { describe, it, expect } from 'vitest';
import {
  appointmentFormSchema,
  normalizeAppointmentDocument,
} from '@/features/appointments/schemas/appointmentSchemas';

describe('Appointment Schemas & Validation', () => {
  it('strictly rejects scheduling on Friday (clinic closed)', () => {
    // 2026-10-16 is Friday
    const fridayInput = {
      patientId: 'p-1',
      patientName: 'أحمد محمود',
      doctorId: 'doc-hosny',
      doctorName: 'د. حسني الجويلي',
      timeSlot: '15:30',
      date: '2026-10-16',
      isRecurring: false,
    };

    const result = appointmentFormSchema.safeParse(fridayInput);
    expect(result.success).toBe(false);
    if (!result.success) {
      const dateError = result.error.errors.find((e) => e.path.includes('date'));
      expect(dateError).toBeDefined();
      expect(dateError?.message).toContain('يوم الجمعة عطلة رسمية بالمركز');
    }
  });

  it('accepts valid working days (Saturday, Sunday, Monday, etc.)', () => {
    // 2026-10-17 is Saturday
    const satInput = {
      patientId: 'p-1',
      patientName: 'أحمد محمود',
      doctorId: 'doc-hosny',
      doctorName: 'د. حسني الجويلي',
      timeSlot: '15:30',
      date: '2026-10-17',
      isRecurring: false,
    };

    const result = appointmentFormSchema.safeParse(satInput);
    expect(result.success).toBe(true);
  });

  it('rejects recurring days containing Friday (Day 5)', () => {
    // 2026-10-17 is Saturday
    const inputWithFriday = {
      patientId: 'p-1',
      patientName: 'أحمد محمود',
      doctorId: 'doc-hosny',
      doctorName: 'د. حسني الجويلي',
      timeSlot: '15:30',
      date: '2026-10-17',
      isRecurring: true,
      daysOfWeek: [6, 1, 5], // 5 is Friday
    };

    const result = appointmentFormSchema.safeParse(inputWithFriday);
    expect(result.success).toBe(false);
    if (!result.success) {
      const daysError = result.error.errors.find((e) => e.path.includes('daysOfWeek'));
      expect(daysError).toBeDefined();
      expect(daysError?.message).toContain('يوم الجمعة عطلة رسمية بالمركز');
    }
  });

  it('normalizes legacy documents cleanly with doctor prefix and field mappings', () => {
    const rawLegacy = {
      id: 'legacy-appt-123',
      patientId: 'p-99',
      patientName: 'محمود عبد الرحيم',
      phone: '01012345678',
      doctorUid: 'doc-1',
      doctorName: 'حسني الجويلي', // Missing prefix
      timeSlot: '16:30',
      date: '2026-10-17',
      status: 'scheduled',
      createdAt: '2026-10-10T12:00:00.000Z',
    };

    const normalized = normalizeAppointmentDocument(rawLegacy);

    expect(normalized.id).toBe('legacy-appt-123');
    expect(normalized.doctorId).toBe('doc-1');
    expect(normalized.doctorName).toBe('د. حسني الجويلي'); // Added prefix
    expect(normalized.patientPhone).toBe('01012345678');
    expect(normalized.timeSlot).toBe('16:30');
    expect(normalized.timeSlotLabel).toBe('٤:٣٠ م');
    expect(normalized.status).toBe('scheduled');
  });

  it('strictly throws validation AppError on malformed documents missing required fields', () => {
    // Missing document id
    expect(() =>
      normalizeAppointmentDocument({
        patientId: 'p-1',
        doctorUid: 'doc-1',
        timeSlot: '15:30',
      })
    ).toThrow();

    // Missing patientId
    expect(() =>
      normalizeAppointmentDocument({
        id: 'appt-x',
        doctorUid: 'doc-1',
        timeSlot: '15:30',
      })
    ).toThrow();

    // Missing doctor identification
    expect(() =>
      normalizeAppointmentDocument({
        id: 'appt-x',
        patientId: 'p-1',
        timeSlot: '15:30',
      })
    ).toThrow();

    // Missing timeSlot
    expect(() =>
      normalizeAppointmentDocument({
        id: 'appt-x',
        patientId: 'p-1',
        doctorUid: 'doc-1',
      })
    ).toThrow();
  });
});
