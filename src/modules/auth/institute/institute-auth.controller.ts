import { isIP } from 'node:net';
import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  changePasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resendVerificationSchema,
  revokeSessionsQuerySchema,
  sessionIdParamsSchema,
  verifyIdentifierSchema,
} from './institute-auth.schema.js';
import { InstituteAuthService } from './institute-auth.service.js';
import type { RequestMetadata } from './institute-auth.types.js';

const REFRESH_COOKIE_PATH = '/v1/auth/institute';

function sanitizeIp(rawIp: string | undefined): string | null {
  if (!rawIp) return null;
  const candidate = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
  return isIP(candidate) !== 0 ? candidate : null;
}

function extractRequestMetadata(req: Request): RequestMetadata {
  const userAgent = req.get('user-agent')?.trim();
  return {
    ipAddress: sanitizeIp(req.ip),
    userAgent: userAgent ? userAgent.slice(0, 512) : null,
  };
}

function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: env.INSTITUTE_REFRESH_TOKEN_TTL_SECONDS * 1000,
  };
}

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(env.INSTITUTE_REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
}

function clearRefreshCookie(res: Response): void {
  const { maxAge: _maxAge, ...baseOptions } = getRefreshCookieOptions();
  res.clearCookie(env.INSTITUTE_REFRESH_COOKIE_NAME, baseOptions);
}

function requireAuthContext(req: Request) {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.instituteAuth;
}

export class InstituteAuthController {
  constructor(private readonly service: InstituteAuthService = new InstituteAuthService()) {}

  register = async (req: Request, res: Response): Promise<void> => {
    const input = registerSchema.parse(req.body ?? {});
    const result = await this.service.register(input);
    res.status(201).json({ data: result });
  };

  verify = async (req: Request, res: Response): Promise<void> => {
    const input = verifyIdentifierSchema.parse(req.body ?? {});
    const account = await this.service.verifyIdentifier(input.token);
    res.status(200).json({ data: { account } });
  };

  resendVerification = async (req: Request, res: Response): Promise<void> => {
    const input = resendVerificationSchema.parse(req.body ?? {});
    await this.service.resendVerification(input);
    res.status(200).json({ data: { sent: true } });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const input = loginSchema.parse(req.body ?? {});
    const result = await this.service.login(input, extractRequestMetadata(req));
    setRefreshCookie(res, result.refresh_token);
    res.status(200).json({ data: result });
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const parsedBody = refreshSchema.parse(req.body ?? {});
    const cookieToken =
      typeof req.cookies?.[env.INSTITUTE_REFRESH_COOKIE_NAME] === 'string'
        ? (req.cookies[env.INSTITUTE_REFRESH_COOKIE_NAME] as string).trim()
        : undefined;
    const refreshToken = parsedBody.refresh_token || cookieToken;
    if (!refreshToken) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is required');
    }

    const result = await this.service.refresh(refreshToken, extractRequestMetadata(req));
    setRefreshCookie(res, result.refresh_token);
    res.status(200).json({ data: result });
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    await this.service.logout(auth.authId, auth.sessionId);
    clearRefreshCookie(res);
    res.status(204).send();
  };

  me = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    const account = await this.service.getCurrentAccount(auth.accessToken);
    res.status(200).json({ data: { account } });
  };

  listSessions = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    const sessions = await this.service.listSessions(auth.accessToken, auth.sessionId);
    res.status(200).json({ data: { sessions } });
  };

  revokeSession = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    const params = sessionIdParamsSchema.parse(req.params);
    await this.service.revokeSession(auth.authId, params.sessionId);
    if (params.sessionId === auth.sessionId) {
      clearRefreshCookie(res);
    }
    res.status(204).send();
  };

  revokeSessions = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    const query = revokeSessionsQuerySchema.parse(req.query);
    await this.service.revokeSessions(auth.authId, auth.sessionId, query.include_current);
    if (query.include_current) {
      clearRefreshCookie(res);
    }
    res.status(204).send();
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const auth = requireAuthContext(req);
    const input = changePasswordSchema.parse(req.body ?? {});
    await this.service.changePassword(auth.authId, auth.sessionId, input);
    res.status(204).send();
  };
}
