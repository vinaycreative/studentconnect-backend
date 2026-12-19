import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { adminDb } from '../config/db.js';
import { AppError } from './error.middleware.js';
import { assertSessionActive, extractBearerToken, verifyScopedAccessJwt } from './auth-helpers.js';

const STUDENT_JWT_ISSUER = 'studentconnect:student-auth';
const claimsSchema = z.object({
  sub: z.uuid(), role: z.literal('authenticated'), aud: z.union([z.literal('authenticated'), z.array(z.string()).refine((items) => items.includes('authenticated'))]),
  iss: z.literal(STUDENT_JWT_ISSUER), session_id: z.uuid(), exp: z.number(),
  app_metadata: z.object({ actor_type: z.literal('student') }),
});

export const createStudentAuthMiddleware = () => async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const token = extractBearerToken(req);
  const claims = verifyScopedAccessJwt(token, { audience: 'authenticated', issuer: STUDENT_JWT_ISSUER, schema: claimsSchema });
  const { data: session, error } = await adminDb().from('student_auth_sessions').select('id,auth_id,expires_at,revoked_at').eq('id', claims.session_id).maybeSingle();
  if (error) throw new AppError(401, 'INVALID_TOKEN', 'Unable to validate student session');
  assertSessionActive(session, claims.sub);
  req.studentAuth = { authId: claims.sub, sessionId: claims.session_id, accessToken: token };
  next();
};

export const requireStudentAuth = createStudentAuthMiddleware();
