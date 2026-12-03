import { isIP } from 'node:net';
import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  changePasswordSchema,
  loginSchema,
  refreshSchema,
  resendSchema,
  revokeSessionsQuerySchema,
  sessionParamsSchema,
  switchWorkspaceSchema,
  verifySchema,
} from './institute-auth.schema.js';
import { type AuthService, authService } from './institute-auth.service.js';
import type { ClientMeta } from './institute-auth.types.js';

const COOKIE_PATH = '/v1/auth/institute';

const cleanIp = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return isIP(ip) !== 0 ? ip : null;
};

export const getClientMeta = (req: Request): ClientMeta => {
  const ua = req.get('user-agent')?.trim();
  return {
    ipAddress: cleanIp(req.ip),
    userAgent: ua ? ua.slice(0, 512) : null,
  };
};

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: COOKIE_PATH,
  maxAge: env.INSTITUTE_REFRESH_TOKEN_TTL_SECONDS * 1000,
});

export const setRefreshCookie = (res: Response, token: string): void => {
  res.cookie(env.INSTITUTE_REFRESH_COOKIE_NAME, token, cookieOptions());
};

const clearRefreshCookie = (res: Response): void => {
  const { maxAge: _maxAge, ...base } = cookieOptions();
  res.clearCookie(env.INSTITUTE_REFRESH_COOKIE_NAME, base);
};

const getAuth = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.instituteAuth;
};

export const createAuthController = (service: AuthService = authService) => ({
  verify: async (req: Request, res: Response): Promise<void> => {
    const { token } = verifySchema.parse(req.body ?? {});
    const account = await service.verifyIdentifier(token);
    res.status(200).json({ data: { account } });
  },

  resendVerification: async (req: Request, res: Response): Promise<void> => {
    const input = resendSchema.parse(req.body ?? {});
    await service.resendVerification(input);
    res.status(200).json({ data: { sent: true } });
  },

  login: async (req: Request, res: Response): Promise<void> => {
    const input = loginSchema.parse(req.body ?? {});
    const data = await service.login(input, getClientMeta(req));
    setRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  refresh: async (req: Request, res: Response): Promise<void> => {
    const body = refreshSchema.parse(req.body ?? {});
    const rawCookie = req.cookies?.[env.INSTITUTE_REFRESH_COOKIE_NAME];
    const cookieToken = typeof rawCookie === 'string' ? rawCookie.trim() : undefined;
    const refreshToken = body.refresh_token || cookieToken;

    if (!refreshToken) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is required');
    }

    const data = await service.refresh(refreshToken, getClientMeta(req), body.institute_id);
    setRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  switchWorkspace: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { institute_id } = switchWorkspaceSchema.parse(req.body ?? {});
    const data = await service.switchWorkspace(auth.authId, auth.sessionId, institute_id);
    res.status(200).json({ data });
  },

  logout: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    await service.logout(auth.authId, auth.sessionId);
    clearRefreshCookie(res);
    res.status(204).send();
  },

  me: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const account = await service.getCurrentAccount(auth.accessToken);
    res.status(200).json({ data: { account } });
  },

  listSessions: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const sessions = await service.listSessions(auth.accessToken, auth.sessionId);
    res.status(200).json({ data: { sessions } });
  },

  revokeSession: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    await service.revokeSessionById(auth.authId, sessionId);
    if (sessionId === auth.sessionId) clearRefreshCookie(res);
    res.status(204).send();
  },

  revokeSessions: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { include_current } = revokeSessionsQuerySchema.parse(req.query);
    await service.revokeOtherSessions(auth.authId, auth.sessionId, include_current);
    if (include_current) clearRefreshCookie(res);
    res.status(204).send();
  },

  changePassword: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const input = changePasswordSchema.parse(req.body ?? {});
    await service.changePassword(auth.authId, auth.sessionId, input);
    res.status(204).send();
  },
});
