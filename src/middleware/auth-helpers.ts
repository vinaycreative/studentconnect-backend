import type { Request } from 'express';
import type { z } from 'zod';
import { env } from '../config/env.js';
import { JwtError, verifyJwt } from '../utils/jwt.js';
import { AppError } from './error.middleware.js';

export interface SessionCheckRecord {
  id: string;
  auth_id: string;
  expires_at: string;
  revoked_at: string | null;
}

export const getJwtSecret = (): string => {
  if (!env.SUPABASE_JWT_SECRET) {
    throw new Error('SUPABASE_JWT_SECRET must be configured');
  }
  return env.SUPABASE_JWT_SECRET;
};

export const extractBearerToken = (req: Request): string => {
  const header = req.header('authorization');
  if (!header) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }

  const space = header.indexOf(' ');
  const scheme = space === -1 ? '' : header.slice(0, space).toLowerCase();
  const token = space === -1 ? '' : header.slice(space + 1).trim();

  if (scheme !== 'bearer' || !token || token.includes(' ')) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authorization header must use Bearer scheme');
  }
  return token;
};

export const verifyScopedAccessJwt = <T extends Record<string, unknown>>(
  token: string,
  options: {
    audience: string;
    issuer: string;
    schema: z.ZodType<T>;
  },
): T => {
  let payload: Record<string, unknown>;
  try {
    payload = verifyJwt(token, getJwtSecret(), {
      audience: options.audience,
      issuer: options.issuer,
    });
  } catch (err) {
    if (err instanceof JwtError) {
      throw err.code === 'EXPIRED'
        ? new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired')
        : new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }
    throw err;
  }

  const parsed = options.schema.safeParse(payload);
  if (!parsed.success) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token claims');
  }
  return parsed.data;
};

export const assertSessionActive = (
  session: SessionCheckRecord | null,
  expectedAuthId: string,
): SessionCheckRecord => {
  if (!session || session.auth_id !== expectedAuthId) {
    throw new AppError(401, 'SESSION_INVALID', 'Authentication session is not active');
  }
  if (session.revoked_at !== null) {
    throw new AppError(401, 'SESSION_REVOKED', 'Authentication session has been revoked');
  }
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    throw new AppError(401, 'SESSION_EXPIRED', 'Authentication session has expired');
  }
  return session;
};
