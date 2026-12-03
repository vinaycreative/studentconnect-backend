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

export const PLATFORM_JWT_ISSUER = 'studentconnect:platform-auth';
export const PLATFORM_JWT_AUDIENCE = 'authenticated';

const uuid = z.uuid();

const platformClaimsSchema = z.object({
  sub: uuid,
  role: z.literal('authenticated'),
  aud: z.union([
    z.literal(PLATFORM_JWT_AUDIENCE),
    z.array(z.string()).refine((a) => a.includes(PLATFORM_JWT_AUDIENCE)),
  ]),
  iss: z.literal(PLATFORM_JWT_ISSUER),
  session_id: uuid,
  exp: z.number(),
  iat: z.number().optional(),
  jti: z.string().optional(),
  app_metadata: z.object({
    actor_type: z.literal('platform'),
  }),
});

export type PlatformJwtClaims = z.infer<typeof platformClaimsSchema>;

export interface PlatformAuthMiddlewareDeps {
  verifyToken?: (token: string) => PlatformJwtClaims;
  getSession?: (accessToken: string, sessionId: string) => Promise<SessionCheckRecord | null>;
}

export const verifyPlatformJwt = (token: string): PlatformJwtClaims =>
  verifyScopedAccessJwt(token, {
    audience: PLATFORM_JWT_AUDIENCE,
    issuer: PLATFORM_JWT_ISSUER,
    schema: platformClaimsSchema,
  });

const fetchPlatformSession = async (
  accessToken: string,
  sessionId: string,
): Promise<SessionCheckRecord | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_auth_sessions')
    .select('id, auth_id, expires_at, revoked_at')
    .eq('id', sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError(401, 'INVALID_TOKEN', 'Unable to validate authentication session');
  }
  return data;
};

export const createPlatformAuthMiddleware = (deps: PlatformAuthMiddlewareDeps = {}) => {
  const verifyToken = deps.verifyToken ?? verifyPlatformJwt;
  const getSession = deps.getSession ?? fetchPlatformSession;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    const claims = verifyToken(token);
    const session = await getSession(token, claims.session_id);
    assertSessionActive(session, claims.sub);

    req.platformAuth = {
      authId: claims.sub,
      sessionId: claims.session_id,
      accessToken: token,
    };

    next();
  };
};

export const requirePlatformAuth = createPlatformAuthMiddleware();
