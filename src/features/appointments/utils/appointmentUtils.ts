import type {
  Appointment,
  AppointmentStatus,
  ConflictCheckResult,
  SlotOccupancy,
  TimeSlot,
} from '../types/appointmentTypes';

/**
 * Standard Bed Capacity per Clinic Time Slot in Physical Therapy
 */
export const MAX_BEDS_PER_SLOT = 6;

/**
 * Default Operating Slots for ASCPT Alexandria
 */
export const DEFAULT_APPT_SLOTS: TimeSlot[] = [
  { key: '15:30', label: '٣:٣٠ م' },
  { key: '16:30', label: '٤:٣٠ م' },
  { key: '17:30', label: '٥:٣٠ م' },
  { key: '18:30', label: '٦:٣٠ م' },
  { key: '19:00', label: '٧:٠٠ م' },
];

/**
 * Days of the Week Configuration (Excludes Friday)
 * 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 6: Sat
 */
export const DAYS_CONFIG = [
  { dayIndex: 6, name: 'السبت', short: 'سبت', key: 'sat' },
  { dayIndex: 0, name: 'الأحد', short: 'أحد', key: 'sun' },
  { dayIndex: 1, name: 'الاثنين', short: 'إثنين', key: 'mon' },
  { dayIndex: 2, name: 'الثلاثاء', short: 'ثلاثاء', key: 'tue' },
  { dayIndex: 3, name: 'الأربعاء', short: 'أربعاء', key: 'wed' },
  { dayIndex: 4, name: 'الخميس', short: 'خميس', key: 'thu' },
] as const;

const ARABIC_DIGITS: Record<string, string> = {
  '0': '٠',
  '1': '١',
  '2': '٢',
  '3': '٣',
  '4': '٤',
  '5': '٥',
  '6': '٦',
  '7': '٧',
  '8': '٨',
  '9': '٩',
};

/**
 * Converts English digits to Arabic-Indic digits
 */
export function toArabicDigits(val: string | number): string {
  return String(val)
    .split('')
    .map((c) => ARABIC_DIGITS[c] || c)
    .join('');
}

/**
 * Returns whether a given ISO date string (YYYY-MM-DD) or Date falls on a Friday (Day 5).
 * The clinic is strictly closed on Fridays.
 */
export function isFriday(dateInput: string | Date): boolean {
  if (!dateInput) return false;
  const d = typeof dateInput === 'string' ? new Date(`${dateInput}T00:00:00`) : dateInput;
  if (isNaN(d.getTime())) return false;
  return d.getDay() === 5;
}

/**
 * Formats a Date object into local YYYY-MM-DD string
 */
export function getLocalDateStr(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a time slot key (e.g. "15:30") to Arabic display (e.g. "٣:٣٠ م")
 */
export function formatArabicSlotLabel(key: string): string {
  const matched = DEFAULT_APPT_SLOTS.find((s) => s.key === key);
  if (matched) return matched.label;

  const [hourStr = '15', minuteStr = '00'] = (key || '15:30').split(':');
  let hour = parseInt(hourStr, 10);
  if (isNaN(hour)) hour = 15;
  const period = hour >= 12 ? 'م' : 'ص';
  if (hour > 12) hour -= 12;
  if (hour === 0) hour = 12;

  const hAr = toArabicDigits(hour);
  const mAr = toArabicDigits(minuteStr.padStart(2, '0'));
  return `${hAr}:${mAr} ${period}`;
}

/**
 * Returns Arabic day name for a YYYY-MM-DD date string
 */
export function getArabicDayName(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (isNaN(d.getTime())) return '';
  const dayIdx = d.getDay();
  const dayObj = DAYS_CONFIG.find((x) => x.dayIndex === dayIdx);
  if (dayObj) return dayObj.name;
  if (dayIdx === 5) return 'الجمعة (عطلة)';
  return '';
}

/**
 * Formats recurring days array into descriptive Arabic label
 */
export function formatRecurringDays(daysOfWeek: number[] | undefined): string {
  if (!Array.isArray(daysOfWeek) || daysOfWeek.length === 0) return '';
  const order = [6, 0, 1, 2, 3, 4];
  const sorted = [...daysOfWeek].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (sorted.length === 6) return 'يومياً (عدا الجمعة)';
  if (sorted.length === 3 && sorted.includes(6) && sorted.includes(1) && sorted.includes(3)) {
    return 'سبت - إثنين - أربع';
  }
  if (sorted.length === 3 && sorted.includes(0) && sorted.includes(2) && sorted.includes(4)) {
    return 'أحد - ثلاثاء - خميس';
  }
  const dayNames: Record<number, string> = {
    6: 'سبت',
    0: 'أحد',
    1: 'إثنين',
    2: 'ثلاثاء',
    3: 'أربعاء',
    4: 'خميس',
  };
  return sorted
    .map((d) => dayNames[d] || '')
    .filter(Boolean)
    .join(' • ');
}

/**
 * Maps AppointmentStatus to Arabic label and visual badge style
 */
export function formatAppointmentStatus(status: AppointmentStatus): {
  label: string;
  variant: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'scheduled':
      return { label: 'مجدول', variant: 'info' };
    case 'attended':
      return { label: 'حضر', variant: 'success' };
    case 'waiting':
      return { label: 'في الانتظار', variant: 'warning' };
    case 'completed':
      return { label: 'مكتمل', variant: 'success' };
    case 'cancelled':
      return { label: 'ملغي', variant: 'danger' };
    case 'no-show':
      return { label: 'لم يحضر', variant: 'neutral' };
    default:
      return { label: 'غير محدد', variant: 'neutral' };
  }
}

/**
 * Checks for scheduling conflicts:
 * 1. Double booking for the exact same patient on the same date and slot.
 */
export function checkAppointmentConflict(
  existingAppointments: Appointment[],
  candidate: {
    patientId: string;
    date: string;
    timeSlot: string;
    excludeId?: string;
  }
): ConflictCheckResult {
  const conflict = existingAppointments.find((a) => {
    if (candidate.excludeId && a.id === candidate.excludeId) return false;
    if (a.status === 'cancelled') return false;

    // Check same patient, same date, same time slot
    const matchesPatient = a.patientId === candidate.patientId;
    const matchesDate = a.date === candidate.date;
    const matchesSlot = a.timeSlot === candidate.timeSlot;

    return matchesPatient && matchesDate && matchesSlot;
  });

  if (conflict) {
    return {
      hasConflict: true,
      reason: `المريض لديه حجز آخر مؤكد في نفس الموعد (${conflict.timeSlotLabel || conflict.timeSlot})`,
      conflictingAppointment: conflict,
    };
  }

  return { hasConflict: false };
}

/**
 * Calculates slot occupancy and bed capacity
 */
export function calculateSlotOccupancy(
  appointments: Appointment[],
  slotKey: string,
  date?: string
): SlotOccupancy {
  const activeAppts = appointments.filter((a) => {
    if (a.status === 'cancelled') return false;
    if (a.timeSlot !== slotKey) return false;
    if (date && a.date && a.date !== date) return false;
    return true;
  });

  const count = activeAppts.length;
  const isFull = count >= MAX_BEDS_PER_SLOT;
  const isOverCapacity = count > MAX_BEDS_PER_SLOT;

  return {
    slotKey,
    slotLabel: formatArabicSlotLabel(slotKey),
    totalAppointments: count,
    maxBeds: MAX_BEDS_PER_SLOT,
    isFull,
    isOverCapacity,
  };
}
