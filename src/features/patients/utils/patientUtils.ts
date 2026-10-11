/**
 * Patient data normalization and utility functions
 */

/**
 * Converts Arabic-Indic digits (٠-٩) to English numerals (0-9)
 * and strips non-numeric characters.
 */
export function normalizePhone(rawPhone: string): string {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  return rawPhone
    .trim()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[^0-9]/g, '');
}

/**
 * Standardizes Egyptian mobile phone formats to standard 11-digit representation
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
 * Strips duplicate prefixes and ensures standard "د. " prefix.
 */
export function formatDoctorHonorific(doctorName?: string | null): string {
  if (!doctorName || typeof doctorName !== 'string') return '';
  const trimmed = doctorName.trim();
  if (!trimmed) return '';

  const cleaned = trimmed.replace(/^(دكتورة|دكتور|د\.|د\/|د\s)\s*/u, '').trim();
  return `د. ${cleaned}`;
}
