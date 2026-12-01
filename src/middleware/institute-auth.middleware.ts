import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { userDb } from '../config/db.js';
import { env } from '../config/env.js';
import { JwtVerificationError, verifyHs256Jwt } from '../utils/jwt.js';
import { AppError } from './error.middleware.js';

export const INSTITUTE_JWT_ISSUER = 'studentconnect:institute-auth';
export const INSTITUTE_JWT_AUDIENCE = 'authenticated';

const uuidSchema = z.uuid();

const claimsSchema = z.object({
  sub: uuidSchema,
  role: z.literal('authenticated'),
  aud: z.union([z.literal(INSTITUTE_JWT_AUDIENCE), z.array(z.string()).refine((a) => a.includes(INSTITUTE_JWT_AUDIENCE))]),
  iss: z.literal(INSTITUTE_JWT_ISSUER),
  session_id: uuidSchema,
  exp: z.number(),
  iat: z.number().optional(),
  jti: z.string().optional(),
  app_metadata: z.object({
    actor_type: z.literal('institute'),
    institute_id: uuidSchema.optional(),
  }),
});

export type VerifiedInstituteAccessClaims = z.infer<typeof claimsSchema>;

export interface InstituteSessionCheckRecord {
  id: string;
  auth_id: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface InstituteAuthMiddlewareDeps {
  verifyToken?: (token: string) => VerifiedInstituteAccessClaims;
  findSession?: (
    accessToken: string,
    sessionId: string,
  ) => Promise<InstituteSessionCheckRecord | null>;
}

function getJwtSecret(): string {
  const secret = env.SUPABASE_JWT_SECRET;
  if (!secret) {
    throw new Error('SUPABASE_JWT_SECRET must be configured');
  }
  return secret;
}

export function verifyInstituteAccessJwt(token: string): VerifiedInstituteAccessClaims {
  let payload: Record<string, unknown>;
  try {
    payload = verifyHs256Jwt(token, getJwtSecret(), {
      audience: INSTITUTE_JWT_AUDIENCE,
      issuer: INSTITUTE_JWT_ISSUER,
    });
  } catch (err) {
    if (err instanceof JwtVerificationError) {
      if (err.code === 'EXPIRED') {
        throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired');
      }
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }
    throw err;
  }

  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token claims');
  }

  return parsed.data;
}

async function defaultFindSession(
  accessToken: string,
  sessionId: string,
): Promise<InstituteSessionCheckRecord | null> {
  const { data, error } = await userDb(accessToken)
    .from('institute_auth_sessions')
    .select('id, auth_id, expires_at, revoked_at')
    .eq('id', sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError(401, 'INVALID_TOKEN', 'Unable to validate authentication session');
  }

  return data;
}

function extractBearerToken(req: Request): string {
  const header = req.header('authorization');
  if (!header) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }

  const spaceIdx = header.indexOf(' ');
  if (spaceIdx === -1) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authorization header must use Bearer scheme');
  }

  const scheme = header.slice(0, spaceIdx);
  const token = header.slice(spaceIdx + 1).trim();
  if (scheme.toLowerCase() !== 'bearer' || !token || token.includes(' ')) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authorization header must use Bearer scheme');
  }

  return token;
}

export function createRequireInstituteAuth(deps: InstituteAuthMiddlewareDeps = {}) {
  const verifyToken = deps.verifyToken ?? verifyInstituteAccessJwt;
  const findSession = deps.findSession ?? defaultFindSession;

  return async function requireInstituteAuth(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const token = extractBearerToken(req);
    const claims = verifyToken(token);

    const session = await findSession(token, claims.session_id);
    if (!session || session.auth_id !== claims.sub) {
      throw new AppError(401, 'SESSION_INVALID', 'Authentication session is not active');
    }
    if (session.revoked_at !== null) {
      throw new AppError(401, 'SESSION_REVOKED', 'Authentication session has been revoked');
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      throw new AppError(401, 'SESSION_EXPIRED', 'Authentication session has expired');
    }

    req.instituteAuth = {
      authId: claims.sub,
      sessionId: claims.session_id,
      accessToken: token,
      ...(claims.app_metadata.institute_id
        ? { instituteId: claims.app_metadata.institute_id }
        : {}),
    };

    next();
  };
}

export const requireInstituteAuth = createRequireInstituteAuth();
