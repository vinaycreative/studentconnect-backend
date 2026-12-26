import { maskPhone } from '../../requests/contracts.js';

export type NormalizedSmsPhoneResult =
  | {
      ok: true;
      e164: string;
      /** Digits only with country code and no leading '+', as required by MSG91 Flow API v5 (`mobiles`). */
      providerNumber: string;
      countryCode: string;
      isIndian: boolean;
      masked: string;
    }
  | {
      ok: false;
      code:
        | 'PHONE_MISSING'
        | 'INVALID_PHONE_NUMBER'
        | 'AMBIGUOUS_COUNTRY_CODE'
        | 'INTERNATIONAL_ROUTE_NOT_APPROVED';
      message: string;
    };

const INDIAN_MOBILE_10 = /^[6-9]\d{9}$/;
const E164_REGEX = /^\+([1-9]\d{6,14})$/;

/**
 * India-first SMS destination normalizer.
 * - Accepts Indian 10-digit mobiles (`9876543210`), `91`-prefixed 12-digit Indian mobiles, or explicit E.164 (`+91...`).
 * - Rejects ambiguous non-`+` numbers instead of silently prepending `+91`.
 * - Blocks non-Indian international routes unless explicitly approved (`allowInternational: true`).
 */
export function normalizeSmsPhone(
  raw: string | null | undefined,
  options: { defaultCountryCode?: string; allowInternational?: boolean } = {},
): NormalizedSmsPhoneResult {
  if (raw === null || raw === undefined || raw.trim().length === 0) {
    return { ok: false, code: 'PHONE_MISSING', message: 'SMS destination phone number is missing' };
  }

  const defaultCc = options.defaultCountryCode ?? '91';
  const allowIntl = options.allowInternational === true;
  const cleaned = raw.trim().replace(/[\s().-]+/g, '');

  if (cleaned.startsWith('+')) {
    const match = E164_REGEX.exec(cleaned);
    if (!match) {
      return { ok: false, code: 'INVALID_PHONE_NUMBER', message: 'Invalid E.164 phone number' };
    }
    const digits = match[1]!;
    if (digits.startsWith('91')) {
      const local = digits.slice(2);
      if (!INDIAN_MOBILE_10.test(local)) {
        return { ok: false, code: 'INVALID_PHONE_NUMBER', message: 'Invalid Indian mobile number' };
      }
      const e164 = `+91${local}`;
      return { ok: true, e164, providerNumber: `91${local}`, countryCode: '91', isIndian: true, masked: maskPhone(e164) ?? '***' };
    }
    if (!allowIntl) {
      return { ok: false, code: 'INTERNATIONAL_ROUTE_NOT_APPROVED', message: 'International SMS routes are not enabled' };
    }
    return {
      ok: true,
      e164: `+${digits}`,
      providerNumber: digits,
      countryCode: digits.slice(0, Math.min(3, digits.length - 6)),
      isIndian: false,
      masked: maskPhone(`+${digits}`) ?? '***',
    };
  }

  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, code: 'INVALID_PHONE_NUMBER', message: 'Phone number contains invalid characters' };
  }

  if (defaultCc === '91' && cleaned.length === 10 && INDIAN_MOBILE_10.test(cleaned)) {
    const e164 = `+91${cleaned}`;
    return { ok: true, e164, providerNumber: `91${cleaned}`, countryCode: '91', isIndian: true, masked: maskPhone(e164) ?? '***' };
  }

  if (cleaned.length === 12 && cleaned.startsWith('91') && INDIAN_MOBILE_10.test(cleaned.slice(2))) {
    const e164 = `+${cleaned}`;
    return { ok: true, e164, providerNumber: cleaned, countryCode: '91', isIndian: true, masked: maskPhone(e164) ?? '***' };
  }

  if (cleaned.length >= 11 && cleaned.length <= 15) {
    return {
      ok: false,
      code: 'AMBIGUOUS_COUNTRY_CODE',
      message: 'Non-Indian phone numbers must include an explicit + country code',
    };
  }

  return { ok: false, code: 'INVALID_PHONE_NUMBER', message: 'Invalid SMS phone number format' };
}

export { maskPhone as maskSmsPhone };
