/**
 * Firestore Data Normalization Utilities
 *
 * Provides resilient boundary normalization for Firestore representations
 * across timestamps, dates, numbers, and legacy formats.
 */

/**
 * Normalizes Firestore date representations (Timestamp, Date, ISO string, epoch number)
 * into a canonical ISO-8601 string or undefined.
 */
export function normalizeFirestoreDate(val: unknown): string | undefined {
  if (val === null || val === undefined || val === '') {
    return undefined;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
    return trimmed;
  }

  if (val instanceof Date) {
    return !isNaN(val.getTime()) ? val.toISOString() : undefined;
  }

  // Firestore Timestamp instance with toDate() method
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => unknown }).toDate === 'function'
  ) {
    try {
      const d = (val as { toDate: () => Date }).toDate();
      return d instanceof Date && !isNaN(d.getTime()) ? d.toISOString() : undefined;
    } catch {
      return undefined;
    }
  }

  // Plain object timestamp: { seconds: number, nanoseconds?: number }
  if (
    typeof val === 'object' &&
    val !== null &&
    'seconds' in val &&
    typeof (val as { seconds: unknown }).seconds === 'number'
  ) {
    const s = (val as { seconds: number }).seconds;
    const d = new Date(s * 1000);
    return !isNaN(d.getTime()) ? d.toISOString() : undefined;
  }

  // Epoch number (milliseconds or seconds)
  if (typeof val === 'number' && !isNaN(val)) {
    const ms = val < 10000000000 ? val * 1000 : val;
    const d = new Date(ms);
    return !isNaN(d.getTime()) ? d.toISOString() : undefined;
  }

  return undefined;
}
