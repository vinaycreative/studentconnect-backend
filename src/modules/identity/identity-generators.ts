/**
 * Identity generators for StudentConnect CRM
 *
 * Rules:
 * - Institute Code: [2-letter initials][3-letter city code][city sequence] (e.g. ACPUN001)
 * - Employee Login ID: [Institute Code]E[Employee Sequence] (e.g. ACPUN001E001)
 * - Sequence: shared across city institutes, starts at 001, at least 3 digits, expands to 1000+
 * - Concurrency-safe, transactional allocation, immutable once issued, never recycled.
 */

const COMMON_STOP_WORDS = new Set([
  'the',
  'of',
  'and',
  'in',
  'for',
  'institute',
  'academy',
  'pvt',
  'ltd',
  'private',
  'limited',
  'education',
  'group',
]);

/**
 * Suggests two uppercase letters from institute name.
 * 1. For multiple significant words, prefers first letters of first two significant words.
 * 2. If filtering leaves < 2 words, falls back to first two words of raw name.
 * 3. For single significant word, uses first two letters.
 */
export function suggestInstituteInitials(instituteName: string): string {
  if (!instituteName || typeof instituteName !== 'string') {
    return 'XX';
  }

  // Split into words, strip non-alphanumeric
  const rawWords = instituteName
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);

  if (rawWords.length === 0) {
    return 'XX';
  }

  // Filter significant words
  const significant = rawWords.filter((w) => !COMMON_STOP_WORDS.has(w.toLowerCase()));

  const wordsToUse = significant.length > 0 ? significant : rawWords;

  const w0 = wordsToUse[0];
  const w1 = wordsToUse[1];
  if (w0 && w1 && wordsToUse.length >= 2) {
    const first = (w0[0] ?? '').toUpperCase();
    const second = (w1[0] ?? '').toUpperCase();
    return `${first}${second}`;
  }

  const single = wordsToUse[0];
  if (single && single.length >= 2) {
    return single.slice(0, 2).toUpperCase();
  }

  if (single && single.length === 1) {
    return (single[0] + 'X').toUpperCase();
  }

  return 'XX';
}

/**
 * Formats a numeric sequence to at least 3 digits without truncation.
 * e.g. 1 -> '001', 99 -> '099', 999 -> '999', 1000 -> '1000', 1001 -> '1001'
 */
export function formatSequence(seq: number): string {
  if (seq < 1000) {
    return String(seq).padStart(3, '0');
  }
  return String(seq);
}

/**
 * Builds the immutable human-readable institute code.
 * e.g. initials='AC', cityCode='PUN', sequence=1 -> 'ACPUN001'
 */
export function formatInstituteCode(initials: string, cityCode: string, sequence: number): string {
  const normInitials = initials.trim().toUpperCase().slice(0, 2);
  const normCity = cityCode.trim().toUpperCase().slice(0, 3);
  return `${normInitials}${normCity}${formatSequence(sequence)}`;
}

/**
 * Builds the immutable human-readable employee login ID.
 * e.g. instituteCode='ACPUN001', sequence=1 -> 'ACPUN001E001'
 */
export function formatEmployeeLoginId(instituteCode: string, sequence: number): string {
  const normCode = instituteCode.trim().toUpperCase();
  return `${normCode}E${formatSequence(sequence)}`;
}

/**
 * Regex for employee login ID format:
 * [2-letter initials][3-letter city code][3+ digits]E[3+ digits]
 * e.g. ACPUN001E001, TAPUN1004E012
 */
export const EMPLOYEE_LOGIN_ID_REGEX = /^[A-Z]{2}[A-Z]{3}\d{3,}E\d{3,}$/i;

/**
 * Determines whether a given login identifier is an employee login ID.
 */
export function isEmployeeLoginId(identifier: string): boolean {
  return EMPLOYEE_LOGIN_ID_REGEX.test(identifier.trim());
}

/**
 * Determines whether a given login identifier is an email address.
 */
export function isEmailIdentifier(identifier: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim());
}
