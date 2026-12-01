import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export type JwtErrorCode = 'MALFORMED' | 'INVALID_SIGNATURE' | 'EXPIRED' | 'INVALID_CLAIMS';

export class JwtError extends Error {
  constructor(
    public readonly code: JwtErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'JwtError';
  }
}

const toBase64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const parseJsonSegment = (segment: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new JwtError('MALFORMED', 'JWT segment is not a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof JwtError) throw err;
    throw new JwtError('MALFORMED', 'Invalid JWT encoding');
  }
};

export const signJwt = (payload: Record<string, unknown>, secret: string | Buffer): string => {
  const header = toBase64Url({ alg: 'HS256', typ: 'JWT' });
  const body = toBase64Url(payload);
  const input = `${header}.${body}`;
  const sig = createHmac('sha256', secret).update(input).digest('base64url');
  return `${input}.${sig}`;
};

export interface VerifyJwtOptions {
  audience?: string;
  issuer?: string;
  nowSeconds?: number;
}

export const verifyJwt = <T extends Record<string, unknown>>(
  token: string,
  secret: string | Buffer,
  options: VerifyJwtOptions = {},
): T => {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new JwtError('MALFORMED', 'Invalid JWT format');
  }

  const [headerPart, payloadPart, sigPart] = parts;
  const header = parseJsonSegment(headerPart);
  if (header.alg !== 'HS256' || (header.typ !== undefined && header.typ !== 'JWT')) {
    throw new JwtError('INVALID_CLAIMS', 'Unsupported JWT header');
  }

  const expectedSig = createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
  const actualSig = Buffer.from(sigPart, 'base64url');
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    throw new JwtError('INVALID_SIGNATURE', 'JWT signature verification failed');
  }

  const payload = parseJsonSegment(payloadPart);
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new JwtError('INVALID_CLAIMS', 'JWT missing valid exp claim');
  }
  if (now >= payload.exp) {
    throw new JwtError('EXPIRED', 'JWT has expired');
  }
  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || now < payload.nbf)) {
    throw new JwtError('INVALID_CLAIMS', 'JWT is not yet active');
  }
  if (options.issuer !== undefined && payload.iss !== options.issuer) {
    throw new JwtError('INVALID_CLAIMS', 'JWT issuer mismatch');
  }
  if (options.audience !== undefined) {
    const aud = payload.aud;
    const ok = typeof aud === 'string' ? aud === options.audience : Array.isArray(aud) && aud.includes(options.audience);
    if (!ok) throw new JwtError('INVALID_CLAIMS', 'JWT audience mismatch');
  }

  return payload as T;
};

/** Derives a domain-separated key so verification tokens cannot be used as access JWTs. */
export const purposeKey = (baseSecret: string, purpose: string): Buffer =>
  Buffer.from(hkdfSync('sha256', baseSecret, '', purpose, 32));

export const sha256 = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex');

export const randomToken = (prefix: string, bytes = 48): string =>
  `${prefix}${randomBytes(bytes).toString('base64url')}`;
