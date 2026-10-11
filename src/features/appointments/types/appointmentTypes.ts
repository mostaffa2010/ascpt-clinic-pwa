/**
 * ASCPT 2.0 Appointment Domain Types
 *
 * Defines the canonical data structures for Appointments and Scheduling.
 * Enforces isolation from Firestore storage details and provides strict typing
 * for operational daily schedules and recurring timetable slots.
 */

export type AppointmentStatus =
  | 'scheduled' // مجدول
  | 'attended' // حضر
  | 'waiting' // في الانتظار / حضور مباشر
  | 'completed' // تم إنهاء الجلسة
  | 'cancelled' // ملغي
  | 'no-show'; // لم يحضر

export type AppointmentDaysPattern =
  | 'sat_mon_wed'
  | 'sun_tue_thu'
  | 'daily'
  | 'custom';

export interface TimeSlot {
  key: string; // e.g. "15:30"
  label: string; // e.g. "٣:٣٠ م"
}

/**
 * Canonical Domain Appointment Model
 */
export interface Appointment {
  id: string;
  clinicId?: string; // Optional deployment/business metadata (not a security boundary)

  // Patient Association
  patientId: string;
  patientName: string;
  patientPhone?: string;

  // Doctor Association
  doctorId: string; // Maps to/from doctorUid
  doctorName: string; // Standardized with "د." prefix

  // Timing & Schedule
  timeSlot: string; // e.g. "15:30"
  timeSlotLabel?: string; // e.g. "٣:٣٠ م"
  date?: string; // ISO YYYY-MM-DD for single date appointments
  startDate?: string; // ISO YYYY-MM-DD for recurring template start
  daysOfWeek?: number[]; // [6, 1, 3] where 6=Sat, 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu
  daysPattern?: AppointmentDaysPattern;

  // Clinical & Administrative Info
  bodyPart?: string;
  status: AppointmentStatus;
  cancelledDates?: string[]; // Cancelled exception dates for recurring series
  cancellationReason?: string;
  isWalkIn?: boolean;
  notes?: string;
  attendedAt?: string; // Time of arrival/attendance
  statusUpdatedAt?: string;

  // Audit Metadata (Canonical ISO-8601 strings)
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface AppointmentFilterState {
  date?: string; // YYYY-MM-DD
  doctorId?: string;
  status?: AppointmentStatus | 'all';
  search?: string;
}

export interface SlotOccupancy {
  slotKey: string;
  slotLabel: string;
  totalAppointments: number;
  maxBeds: number;
  isFull: boolean;
  isOverCapacity: boolean;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  reason?: string;
  conflictingAppointment?: Appointment;
}
