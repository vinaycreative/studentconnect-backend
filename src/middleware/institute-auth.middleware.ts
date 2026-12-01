import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { userDb } from '../config/db.js';
import { env } from '../config/env.js';
import { JwtError, verifyJwt } from '../utils/jwt.js';
import { AppError } from './error.middleware.js';

export const INSTITUTE_JWT_ISSUER = 'studentconnect:institute-auth';
export const INSTITUTE_JWT_AUDIENCE = 'authenticated';

const uuid = z.uuid();

const claimsSchema = z.object({
  sub: uuid,
  role: z.literal('authenticated'),
  aud: z.union([
    z.literal(INSTITUTE_JWT_AUDIENCE),
    z.array(z.string()).refine((a) => a.includes(INSTITUTE_JWT_AUDIENCE)),
  ]),
  iss: z.literal(INSTITUTE_JWT_ISSUER),
  session_id: uuid,
  exp: z.number(),
  iat: z.number().optional(),
  jti: z.string().optional(),
  app_metadata: z.object({
    actor_type: z.literal('institute'),
    institute_id: uuid.optional(),
  }),
});

export type InstituteJwtClaims = z.infer<typeof claimsSchema>;

export interface SessionCheck {
  id: string;
  auth_id: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface AuthMiddlewareDeps {
  verifyToken?: (token: string) => InstituteJwtClaims;
  getSession?: (accessToken: string, sessionId: string) => Promise<SessionCheck | null>;
}

const getJwtSecret = (): string => {
  if (!env.SUPABASE_JWT_SECRET) {
    throw new Error('SUPABASE_JWT_SECRET must be configured');
  }
  return env.SUPABASE_JWT_SECRET;
};

export const verifyInstituteJwt = (token: string): InstituteJwtClaims => {
  let payload: Record<string, unknown>;
  try {
    payload = verifyJwt(token, getJwtSecret(), {
      audience: INSTITUTE_JWT_AUDIENCE,
      issuer: INSTITUTE_JWT_ISSUER,
    });
  } catch (err) {
    if (err instanceof JwtError) {
      throw err.code === 'EXPIRED'
        ? new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired')
        : new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }
    throw err;
  }

  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token claims');
  }
  return parsed.data;
};

const fetchSession = async (
  accessToken: string,
  sessionId: string,
): Promise<SessionCheck | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_auth_sessions')
    .select('id, auth_id, expires_at, revoked_at')
    .eq('id', sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError(401, 'INVALID_TOKEN', 'Unable to validate authentication session');
  }
  return data;
};

const getBearerToken = (req: Request): string => {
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

export const createInstituteAuthMiddleware = (deps: AuthMiddlewareDeps = {}) => {
  const verifyToken = deps.verifyToken ?? verifyInstituteJwt;
  const getSession = deps.getSession ?? fetchSession;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = getBearerToken(req);
    const claims = verifyToken(token);
    const session = await getSession(token, claims.session_id);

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
};

export const requireInstituteAuth = createInstituteAuthMiddleware();
