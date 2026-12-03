import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { userDb } from '../config/db.js';
import {
  assertSessionActive,
  extractBearerToken,
  type SessionCheckRecord,
  verifyScopedAccessJwt,
} from './auth-helpers.js';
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
export type SessionCheck = SessionCheckRecord;

export interface AuthMiddlewareDeps {
  verifyToken?: (token: string) => InstituteJwtClaims;
  getSession?: (accessToken: string, sessionId: string) => Promise<SessionCheck | null>;
}

export const verifyInstituteJwt = (token: string): InstituteJwtClaims =>
  verifyScopedAccessJwt(token, {
    audience: INSTITUTE_JWT_AUDIENCE,
    issuer: INSTITUTE_JWT_ISSUER,
    schema: claimsSchema,
  });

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

export const createInstituteAuthMiddleware = (deps: AuthMiddlewareDeps = {}) => {
  const verifyToken = deps.verifyToken ?? verifyInstituteJwt;
  const getSession = deps.getSession ?? fetchSession;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    const claims = verifyToken(token);
    const session = await getSession(token, claims.session_id);
    assertSessionActive(session, claims.sub);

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
