import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export type JwtVerificationErrorCode =
  | 'MALFORMED'
  | 'INVALID_SIGNATURE'
  | 'EXPIRED'
  | 'INVALID_CLAIMS';

export class JwtVerificationError extends Error {
  constructor(
    public readonly code: JwtVerificationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'JwtVerificationError';
  }
}

function encodeBase64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new JwtVerificationError('MALFORMED', 'JWT segment is not a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof JwtVerificationError) throw err;
    throw new JwtVerificationError('MALFORMED', 'Invalid JWT encoding');
  }
}

export function signHs256Jwt(
  payload: Record<string, unknown>,
  secret: string | Buffer,
): string {
  const header = encodeBase64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const body = encodeBase64UrlJson(payload);
  const signingInput = `${header}.${body}`;
  const signature = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

export interface VerifyJwtOptions {
  audience?: string;
  issuer?: string;
  nowSeconds?: number;
}

export function verifyHs256Jwt<T extends Record<string, unknown>>(
  token: string,
  secret: string | Buffer,
  options: VerifyJwtOptions = {},
): T {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new JwtVerificationError('MALFORMED', 'JWT must consist of three segments');
  }

  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  if (!headerPart || !payloadPart || !signaturePart) {
    throw new JwtVerificationError('MALFORMED', 'JWT contains empty segments');
  }

  const header = decodeBase64UrlJson(headerPart);
  if (header.alg !== 'HS256') {
    throw new JwtVerificationError('INVALID_CLAIMS', 'Unsupported JWT algorithm');
  }
  if (header.typ !== undefined && header.typ !== 'JWT') {
    throw new JwtVerificationError('INVALID_CLAIMS', 'Invalid JWT type');
  }

  const expectedSig = createHmac('sha256', secret)
    .update(`${headerPart}.${payloadPart}`)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signaturePart, 'base64url');
  } catch {
    throw new JwtVerificationError('MALFORMED', 'Invalid JWT signature encoding');
  }

  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    throw new JwtVerificationError('INVALID_SIGNATURE', 'JWT signature verification failed');
  }

  const payload = decodeBase64UrlJson(payloadPart);
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new JwtVerificationError('INVALID_CLAIMS', 'JWT missing valid exp claim');
  }
  if (now >= payload.exp) {
    throw new JwtVerificationError('EXPIRED', 'JWT has expired');
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || now < payload.nbf) {
      throw new JwtVerificationError('INVALID_CLAIMS', 'JWT is not yet active');
    }
  }

  if (options.issuer !== undefined && payload.iss !== options.issuer) {
    throw new JwtVerificationError('INVALID_CLAIMS', 'JWT issuer mismatch');
  }

  if (options.audience !== undefined) {
    const aud = payload.aud;
    const matches =
      typeof aud === 'string'
        ? aud === options.audience
        : Array.isArray(aud) && aud.includes(options.audience);
    if (!matches) {
      throw new JwtVerificationError('INVALID_CLAIMS', 'JWT audience mismatch');
    }
  }

  return payload as T;
}

/**
 * Derives a domain-separated 256-bit key for non-Supabase tokens (such as verification tokens)
 * so they cannot be used as Supabase access JWTs or vice versa.
 */
export function derivePurposeKey(baseSecret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', baseSecret, '', purpose, 32));
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(prefix: string, byteLength = 48): string {
  return `${prefix}${randomBytes(byteLength).toString('base64url')}`;
}
