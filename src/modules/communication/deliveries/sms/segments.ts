// Standard GSM 03.38 basic alphabet (1 septet per character).
const GSM7_BASIC = new Set([
  '@', '£', '$', '¥', 'è', 'é', 'ù', 'ì', 'ò', 'Ç', '\n', 'Ø', 'ø', '\r', 'Å', 'å',
  'Δ', '_', 'Φ', 'Γ', 'Λ', 'Ω', 'Π', 'Ψ', 'Σ', 'Θ', 'Ξ', 'Æ', 'æ', 'ß', 'É', ' ',
  '!', '"', '#', '¤', '%', '&', "'", '(', ')', '*', '+', ',', '-', '.', '/', '0',
  '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', ';', '<', '=', '>', '?', '¡',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P',
  'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'Ä', 'Ö', 'Ñ', 'Ü', '§', '¿',
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p',
  'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'ä', 'ö', 'ñ', 'ü', 'à',
]);

// GSM 03.38 extension table characters (2 septets each: ESC + code).
const GSM7_EXTENDED = new Set(['\f', '^', '{', '}', '\\', '[', '~', ']', '|', '€']);

export interface SmsSegmentEstimate {
  encoding: 'GSM-7' | 'UNICODE';
  /** GSM-7 septets or UTF-16 code units (Unicode/UCS-2). */
  units: number;
  segments: number;
  singleSegmentLimit: number;
  concatSegmentLimit: number;
  hasExtendedGsmChars: boolean;
  warnings: string[];
}

/**
 * Reusable SMS encoding & segment estimator (informational only; NOT authoritative billing evidence).
 * - GSM-7: 160 septets single, 153 septets per concatenated segment; extension chars count as 2 septets.
 * - Unicode (UCS-2 / UTF-16): 70 code units single, 67 code units per concatenated segment.
 *   Using JS UTF-16 `text.length` correctly counts astral/supplementary characters (e.g. emoji) as 2 code units.
 */
export function estimateSmsSegments(text: string): SmsSegmentEstimate {
  const warnings: string[] = [];
  if (text.length === 0) {
    return {
      encoding: 'GSM-7',
      units: 0,
      segments: 0,
      singleSegmentLimit: 160,
      concatSegmentLimit: 153,
      hasExtendedGsmChars: false,
      warnings: ['EMPTY_SMS_BODY'],
    };
  }

  let isGsm7 = true;
  let hasExtendedGsmChars = false;
  let septets = 0;

  for (const ch of text) {
    if (GSM7_BASIC.has(ch)) {
      septets += 1;
    } else if (GSM7_EXTENDED.has(ch)) {
      hasExtendedGsmChars = true;
      septets += 2;
    } else {
      isGsm7 = false;
      break;
    }
  }

  if (isGsm7) {
    const segments = septets <= 160 ? 1 : Math.ceil(septets / 153);
    if (segments > 1) warnings.push('MULTI_SEGMENT_SMS');
    if (segments > 6) warnings.push('LONG_SMS_CHECK_PROVIDER_LIMIT');
    return {
      encoding: 'GSM-7',
      units: septets,
      segments,
      singleSegmentLimit: 160,
      concatSegmentLimit: 153,
      hasExtendedGsmChars,
      warnings,
    };
  }

  const codeUnits = text.length; // UTF-16 code units (surrogate pairs count as 2).
  const segments = codeUnits <= 70 ? 1 : Math.ceil(codeUnits / 67);
  warnings.push('UNICODE_ENCODING_REDUCED_LIMIT');
  if (segments > 1) warnings.push('MULTI_SEGMENT_SMS');
  if (segments > 6) warnings.push('LONG_SMS_CHECK_PROVIDER_LIMIT');
  return {
    encoding: 'UNICODE',
    units: codeUnits,
    segments,
    singleSegmentLimit: 70,
    concatSegmentLimit: 67,
    hasExtendedGsmChars: false,
    warnings,
  };
}
