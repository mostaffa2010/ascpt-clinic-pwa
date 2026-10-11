import type {
  AppointmentMaster,
  AppointmentOccurrence,
  AppointmentStatus,
  ConflictEvaluation,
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

const ENGLISH_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

/**
 * Converts English digits to Arabic-Indic digits for display
 */
export function toArabicDigits(val: string | number): string {
  return String(val)
    .split('')
    .map((c) => ARABIC_DIGITS[c] || c)
    .join('');
}

/**
 * Converts Arabic-Indic digits to English ASCII digits
 */
export function toEnglishDigits(text: string): string {
  if (!text) return '';
  return text
    .split('')
    .map((c) => ENGLISH_DIGITS_MAP[c] || c)
    .join('');
}

/**
 * Normalizes date strings (handling Arabic numerals, full ISO timestamps) into canonical YYYY-MM-DD
 */
export function normalizeDateStringToIso(rawDate: string): string {
  if (!rawDate) return '';
  const clean = toEnglishDigits(rawDate).trim();
  // If string contains full ISO with 'T', extract the date portion
  if (clean.includes('T')) {
    return clean.split('T')[0] || '';
  }
  // If standard YYYY-MM-DD
  const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match && match[1] && match[2] && match[3]) {
    const y = match[1];
    const m = match[2].padStart(2, '0');
    const d = match[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return clean;
}

/**
 * Normalizes time slots to canonical HH:mm (e.g. "15:30")
 */
export function normalizeTimeSlotKey(rawSlot: string): string {
  if (!rawSlot) return '15:30';
  const clean = toEnglishDigits(rawSlot).trim();
  const parts = clean.split(':');
  if (parts.length >= 2 && parts[0] !== undefined && parts[1] !== undefined) {
    const h = parseInt(parts[0], 10);
    const m = parts[1].slice(0, 2).padStart(2, '0');
    if (!isNaN(h)) {
      return `${String(h).padStart(2, '0')}:${m}`;
    }
  }
  return clean;
}

/**
 * Returns whether a given ISO date string (YYYY-MM-DD) or Date falls on a Friday (Day 5).
 * The Alexandria physical therapy clinic is strictly closed on Fridays.
 */
export function isFriday(dateInput: string | Date): boolean {
  if (!dateInput) return false;
  const isoStr = typeof dateInput === 'string' ? normalizeDateStringToIso(dateInput) : '';
  const d = typeof dateInput === 'string' ? new Date(`${isoStr}T00:00:00`) : dateInput;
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
  const normalized = normalizeTimeSlotKey(key);
  const matched = DEFAULT_APPT_SLOTS.find((s) => s.key === normalized);
  if (matched) return matched.label;

  const [hourStr = '15', minuteStr = '00'] = normalized.split(':');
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
  const iso = normalizeDateStringToIso(dateStr);
  const d = new Date(`${iso}T00:00:00`);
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
    case 'discharged':
      return { label: 'مكتمل', variant: 'success' };
    case 'cancelled':
      return { label: 'ملغي / معتذر', variant: 'danger' };
    case 'no-show':
      return { label: 'لم يحضر', variant: 'neutral' };
    default:
      return { label: 'غير محدد', variant: 'neutral' };
  }
}

/**
 * Pure domain resolver that derives daily AppointmentOccurrence list for a specific date
 * from candidate recurring masters and one-off date appointments.
 */
export function resolveDailyOccurrences(
  appointments: AppointmentMaster[],
  targetDate: string
): AppointmentOccurrence[] {
  const normDate = normalizeDateStringToIso(targetDate);
  if (!normDate || isFriday(normDate)) {
    return []; // Friday closure yields zero operational occurrences
  }

  const d = new Date(`${normDate}T00:00:00`);
  const dayOfWeek = d.getDay(); // 0..6

  const resolvedMap = new Map<string, AppointmentOccurrence>();

  for (const appt of appointments) {
    if (appt.status === 'cancelled') {
      continue; // Cancelled at master level
    }

    let matchesDate = false;
    let isRecurring = false;

    // 1. One-off / Single date match
    if (appt.date && normalizeDateStringToIso(appt.date) === normDate) {
      matchesDate = true;
    }

    // 2. Weekly Recurring Master Match
    if (Array.isArray(appt.daysOfWeek) && appt.daysOfWeek.includes(dayOfWeek)) {
      const startOk = !appt.startDate || normDate >= normalizeDateStringToIso(appt.startDate);
      const endOk = !appt.endDate || normDate <= normalizeDateStringToIso(appt.endDate);
      if (startOk && endOk) {
        matchesDate = true;
        isRecurring = true;
      }
    }

    if (!matchesDate) {
      continue;
    }

    // Determine Effective Status for Date D
    const isCancelledForDate = Array.isArray(appt.cancelledDates) && appt.cancelledDates.includes(normDate);
    let effectiveStatus: AppointmentStatus = isRecurring ? 'scheduled' : appt.status;

    if (isCancelledForDate) {
      effectiveStatus = 'cancelled';
    } else if (appt.dailyStatuses && appt.dailyStatuses[normDate]) {
      effectiveStatus = appt.dailyStatuses[normDate];
    } else if (appt.status === 'attended' || appt.status === 'waiting') {
      effectiveStatus = appt.status;
    }

    const occurrence: AppointmentOccurrence = {
      occurrenceId: `${appt.id}_${normDate}`,
      masterId: appt.id,
      date: normDate,
      timeSlot: appt.timeSlot,
      timeSlotLabel: appt.timeSlotLabel || formatArabicSlotLabel(appt.timeSlot),
      patientId: appt.patientId,
      patientName: appt.patientName,
      patientPhone: appt.patientPhone,
      doctorId: appt.doctorId,
      doctorName: appt.doctorName,
      bodyPart: appt.bodyPart,
      notes: appt.notes,
      isWalkIn: appt.isWalkIn,
      status: effectiveStatus,
      isRecurring,
      isCancelledForDate,
      isAttendedForDate: effectiveStatus === 'attended' || effectiveStatus === 'completed',
      cancellationReason: isCancelledForDate ? 'اعتذار عن جلسة اليوم' : appt.cancellationReason,
      sourceMaster: appt,
    };

    resolvedMap.set(appt.id, occurrence);
  }

  // Sort by timeSlot ascending deterministically
  return Array.from(resolvedMap.values()).sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
}

/**
 * Calculates slot occupancy and bed capacity from occurrences or master appointments
 */
export function calculateSlotOccupancy(
  items: Array<AppointmentOccurrence | AppointmentMaster>,
  slotKey: string,
  date?: string
): SlotOccupancy {
  const normSlot = normalizeTimeSlotKey(slotKey);
  const normDate = date ? normalizeDateStringToIso(date) : undefined;

  const activeCount = items.filter((item) => {
    // Occurrence check
    if ('occurrenceId' in item) {
      if (item.timeSlot !== normSlot) return false;
      if (normDate && item.date !== normDate) return false;
      return item.status !== 'cancelled';
    }

    // Master check
    if (item.timeSlot !== normSlot) return false;
    if (normDate && item.date && normalizeDateStringToIso(item.date) !== normDate) return false;
    if (normDate && Array.isArray(item.cancelledDates) && item.cancelledDates.includes(normDate)) {
      return false;
    }
    return item.status !== 'cancelled';
  }).length;

  const isFull = activeCount >= MAX_BEDS_PER_SLOT;
  const isOverCapacity = activeCount > MAX_BEDS_PER_SLOT;

  return {
    slotKey: normSlot,
    slotLabel: formatArabicSlotLabel(normSlot),
    totalAppointments: activeCount,
    maxBeds: MAX_BEDS_PER_SLOT,
    isFull,
    isOverCapacity,
  };
}

/**
 * Evaluates candidate appointment booking against domain conflict and capacity rules
 */
export function evaluateAppointmentConflict(
  existingOccurrences: AppointmentOccurrence[],
  candidate: {
    patientId: string;
    doctorId: string;
    date: string;
    timeSlot: string;
    excludeMasterId?: string;
  }
): ConflictEvaluation {
  const normDate = normalizeDateStringToIso(candidate.date);
  const normSlot = normalizeTimeSlotKey(candidate.timeSlot);

  // 1. Friday Rule Check
  if (isFriday(normDate)) {
    return {
      status: 'invalid-date',
      isAllowed: false,
      reason: 'يوم الجمعة عطلة رسمية بالمركز، لا يمكن حجز مواعيد في هذا اليوم',
      slotOccupancy: { totalAppointments: 0, maxBeds: MAX_BEDS_PER_SLOT, isFull: false, isOverCapacity: false },
    };
  }

  // 2. Doctor Assignment Check
  if (!candidate.doctorId?.trim()) {
    return {
      status: 'invalid-doctor',
      isAllowed: false,
      reason: 'من فضلك اختر الطبيب المعالج المسؤول عن الحالة',
      slotOccupancy: { totalAppointments: 0, maxBeds: MAX_BEDS_PER_SLOT, isFull: false, isOverCapacity: false },
    };
  }

  // 3. Time Slot Check
  const validSlot = DEFAULT_APPT_SLOTS.some((s) => s.key === normSlot);
  if (!validSlot) {
    return {
      status: 'invalid-time',
      isAllowed: false,
      reason: `توقيت الموعد (${normSlot}) غير مدرج ضمن ورديات العمل بالمركز`,
      slotOccupancy: { totalAppointments: 0, maxBeds: MAX_BEDS_PER_SLOT, isFull: false, isOverCapacity: false },
    };
  }

  // 4. Calculate slot occupancy on date
  const slotOccurrences = existingOccurrences.filter(
    (occ) =>
      occ.timeSlot === normSlot &&
      occ.date === normDate &&
      occ.status !== 'cancelled' &&
      (!candidate.excludeMasterId || occ.masterId !== candidate.excludeMasterId)
  );

  const occupancy = {
    totalAppointments: slotOccurrences.length,
    maxBeds: MAX_BEDS_PER_SLOT,
    isFull: slotOccurrences.length >= MAX_BEDS_PER_SLOT,
    isOverCapacity: slotOccurrences.length > MAX_BEDS_PER_SLOT,
  };

  // 5. Duplicate Check: Patient already in this slot on this date
  const duplicate = slotOccurrences.find((occ) => occ.patientId === candidate.patientId);
  if (duplicate) {
    return {
      status: 'duplicate',
      isAllowed: false,
      reason: `المريض مسجل بالفعل في نفس الموعد (${duplicate.timeSlotLabel}) مع ${duplicate.doctorName}`,
      slotOccupancy: occupancy,
      conflictingAppointmentId: duplicate.masterId,
    };
  }

  // 6. Capacity Check: Bed capacity limit (MAX_BEDS_PER_SLOT = 6)
  if (occupancy.isFull) {
    return {
      status: 'capacity-exceeded',
      isAllowed: false,
      reason: `اكتملت سعة الأسرة للوردية (${toArabicDigits(MAX_BEDS_PER_SLOT)}/${toArabicDigits(MAX_BEDS_PER_SLOT)} أسرة شاغلة)`,
      slotOccupancy: occupancy,
    };
  }

  return {
    status: 'available',
    isAllowed: true,
    slotOccupancy: occupancy,
  };
}

/**
 * Backward-compatible helper for simple conflict checks
 */
export function checkAppointmentConflict(
  existingAppointments: AppointmentMaster[],
  candidate: {
    patientId: string;
    date: string;
    timeSlot: string;
    excludeAppointmentId?: string;
  }
): { hasConflict: boolean; reason?: string } {
  const normDate = normalizeDateStringToIso(candidate.date);
  const normSlot = normalizeTimeSlotKey(candidate.timeSlot);
  const d = new Date(`${normDate}T00:00:00`);
  const dow = d.getDay();

  const duplicate = existingAppointments.find(
    (a) =>
      a.id !== candidate.excludeAppointmentId &&
      a.status !== 'cancelled' &&
      a.patientId === candidate.patientId &&
      ((a.date && normalizeDateStringToIso(a.date) === normDate) ||
        (a.daysOfWeek && a.daysOfWeek.includes(dow))) &&
      normalizeTimeSlotKey(a.timeSlot) === normSlot
  );

  if (duplicate) {
    return {
      hasConflict: true,
      reason: `المريض لديه حجز آخر مؤكد في نفس التوقيت (${formatArabicSlotLabel(normSlot)})`,
    };
  }

  return { hasConflict: false };
}

