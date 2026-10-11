/**
 * ASCPT 2.0 Appointment Domain Types (Phase 5.1 Hardened)
 *
 * Defines the canonical data structures for Appointments and Scheduling.
 * Enforces strict distinction between:
 * 1. AppointmentMaster: The recurring weekly template or single-date booking stored in Firestore.
 * 2. AppointmentOccurrence: A resolved clinical slot on a specific operational date.
 */

export type AppointmentStatus =
  | 'scheduled' // مجدول
  | 'attended' // حضر
  | 'waiting' // في الانتظار / حضور مباشر
  | 'completed' // مكتمل / تم إنهاء الكورس
  | 'discharged' // تم تخريج المريض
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
 * Appointment Master (Canonical stored entity in Firestore /appointments/{id})
 */
export interface AppointmentMaster {
  id: string;
  clinicId?: string; // Optional deployment/business metadata (not a security boundary)

  // Canonical Relational Identifiers (Source of Truth)
  patientId: string;
  doctorId: string; // Maps to/from doctorUid

  // Denormalized Display Snapshots (Read-optimization only, not identity)
  patientName: string;
  patientPhone?: string;
  doctorName: string; // Standardized with "د." prefix

  // Timing & Recurrence Rules
  timeSlot: string; // e.g. "15:30"
  timeSlotLabel?: string; // e.g. "٣:٣٠ م"
  date?: string; // ISO YYYY-MM-DD for single-date appointments
  startDate?: string; // ISO YYYY-MM-DD when recurring timetable becomes active
  endDate?: string; // ISO YYYY-MM-DD when course finishes or discharges
  daysOfWeek?: number[]; // [6, 1, 3] where 6=Sat, 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu
  daysPattern?: AppointmentDaysPattern;

  // Occurrence Overrides & Single-Day Apologies
  cancelledDates?: string[]; // ISO YYYY-MM-DD dates where patient apologized for that day only
  dailyStatuses?: Record<string, AppointmentStatus>; // Per-date status overrides
  copiedFromId?: string; // Reference to original appointment if cloned

  // Clinical & Operational Metadata
  bodyPart?: string;
  status: AppointmentStatus;
  cancellationReason?: string;
  isWalkIn?: boolean;
  notes?: string;
  attendedAt?: string;
  statusUpdatedAt?: string;

  // Audit Metadata (Canonical ISO-8601 strings)
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
}

/**
 * Type alias for backward compatibility across components
 */
export type Appointment = AppointmentMaster;

/**
 * Appointment Occurrence (Domain model for a specific clinical day)
 *
 * Resolved dynamically for date D from masters + single-date records + overrides.
 */
export interface AppointmentOccurrence {
  occurrenceId: string; // Composite key: `${masterId}_${date}`
  masterId: string;
  date: string; // ISO YYYY-MM-DD of this specific occurrence
  timeSlot: string;
  timeSlotLabel: string;

  // Identity & Snapshots
  patientId: string;
  patientName: string;
  patientPhone?: string;
  doctorId: string;
  doctorName: string;

  // Clinical Details
  bodyPart?: string;
  notes?: string;
  isWalkIn?: boolean;

  // Effective Status for Date D
  status: AppointmentStatus;
  isRecurring: boolean; // True if generated from a recurring master schedule
  isCancelledForDate: boolean; // True if date is in master's cancelledDates or master is cancelled
  isAttendedForDate: boolean; // True if marked attended for date D
  cancellationReason?: string;

  // Link to source master
  sourceMaster: AppointmentMaster;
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

/**
 * Domain-level Conflict Status
 */
export type ConflictStatus =
  | 'available' // Slot is free and compliant
  | 'capacity-exceeded' // Bed capacity (6) exceeded for this slot
  | 'duplicate' // Patient is already booked in this slot on this date
  | 'invalid-date' // Friday or invalid date
  | 'invalid-doctor' // Doctor missing or unassigned
  | 'invalid-time'; // Time slot invalid

export interface ConflictEvaluation {
  status: ConflictStatus;
  isAllowed: boolean;
  reason?: string;
  slotOccupancy: {
    totalAppointments: number;
    maxBeds: number;
    isFull: boolean;
    isOverCapacity: boolean;
  };
  conflictingAppointmentId?: string;
}

export interface MoveAppointmentInput {
  masterId: string;
  targetDoctorId: string;
  targetDoctorName?: string;
  targetTimeSlot: string;
  targetDaysOfWeek?: number[];
  targetDate?: string;
}

export interface CopyAppointmentInput {
  sourceMasterId: string;
  targetDates: string[]; // YYYY-MM-DD list
  targetDoctorId?: string;
  targetDoctorName?: string;
  targetTimeSlot?: string;
}
