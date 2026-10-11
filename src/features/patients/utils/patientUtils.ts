/**
 * Patient data normalization and utility functions
 */

/**
 * Normalizes Egyptian phone numbers:
 * 1. Converts Arabic-Indic digits (٠-٩) and Eastern Arabic/Persian digits (۰-۹) to English numerals (0-9).
 * 2. Handles Egyptian international prefixes (+20, 0020, 20) -> 0.
 * 3. Restores missing leading 0 for 10-digit Egyptian mobile numbers (10..., 11..., 12..., 15...).
 * 4. Strips non-numeric characters.
 */
export function normalizePhone(rawPhone: string): string {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  let str = rawPhone.trim();

  // Convert Arabic-Indic digits (٠-٩)
  str = str.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());

  // Convert Eastern Arabic / Persian digits (۰-۹)
  str = str.replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());

  // Replace +20 or 0020 at the beginning with 0
  str = str.replace(/^(\+20|0020)/, '0');

  // Strip all non-numeric characters
  let digits = str.replace(/[^0-9]/g, '');

  // Handle remaining 20 prefix on 12-digit numbers
  if (digits.startsWith('20') && digits.length === 12) {
    digits = '0' + digits.slice(2);
  } else if (digits.length === 10 && /^(10|11|12|15)/.test(digits)) {
    // Missing leading zero on 10-digit Egyptian mobile
    digits = '0' + digits;
  }

  return digits;
}

/**
 * Determines whether a user's search input represents a phone query or a name query.
 *
 * Rules:
 * - If the query contains any letters (Arabic or Latin), it MUST be treated as a NAME query
 *   (e.g., "أحمد 2024", "Room 101" are names, not phone numbers).
 * - If the query contains NO letters and has at least 6 digits, it is treated as a PHONE query.
 */
export function isPhoneSearchQuery(queryText: string): boolean {
  if (!queryText || typeof queryText !== 'string') return false;
  const trimmed = queryText.trim();
  if (!trimmed) return false;

  // If query contains any letter characters (Arabic, Latin, etc.), it's a name search
  if (/[\p{L}]/u.test(trimmed)) {
    return false;
  }

  // Extract clean digits
  const digits = normalizePhone(trimmed);
  return digits.length >= 6;
}

/**
 * Standardizes Egyptian mobile phone formats to standard 11-digit representation
 * for clean display (e.g. "010 1234 5678").
 */
export function formatDisplayPhone(phone: string): string {
  const normalized = normalizePhone(phone);
  if (normalized.length === 11) {
    // Format as 01X XXXX XXXX
    return `${normalized.slice(0, 3)} ${normalized.slice(3, 7)} ${normalized.slice(7)}`;
  }
  return phone;
}

/**
 * Enforces clinic-wide doctor prefix formatting:
 * Strips duplicate or foreign prefixes and guarantees standard "د. " prefix.
 */
export function formatDoctorHonorific(doctorName?: string | null): string {
  if (!doctorName || typeof doctorName !== 'string') return '';
  const trimmed = doctorName.trim();
  if (!trimmed) return '';

  const cleaned = trimmed.replace(/^(دكتورة|دكتور|د\.|د\/|د\s|Dr\.|Dr|dr\.|dr)\s*/u, '').trim();
  return `د. ${cleaned}`;
}
