import type { Request, Response } from 'express';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  clearRefreshCookieValue,
  getClientMeta,
  setRefreshCookieValue,
} from '../../../utils/http.js';
import {
  authParamsSchema,
  createPlatformAccountSchema,
  createPlatformRoleSchema,
  platformChangePasswordSchema,
  platformLoginSchema,
  platformMfaEnrollConfirmSchema,
  platformMfaVerifySchema,
  platformOnboardingCompleteSchema,
  platformRefreshSchema,
  platformRevokeSessionsQuerySchema,
  platformSessionParamsSchema,
  roleParamsSchema,
  setAuthRolesSchema,
  setRolePermissionsSchema,
  updatePlatformRoleSchema,
} from './platform-auth.schema.js';
import { type PlatformAuthService, platformAuthService } from './platform-auth.service.js';

const COOKIE_PATH = '/v1/auth/platform';

const setPlatformRefreshCookie = (res: Response, token: string): void => {
  setRefreshCookieValue(
    res,
    env.PLATFORM_REFRESH_COOKIE_NAME,
    token,
    COOKIE_PATH,
    env.PLATFORM_REFRESH_TOKEN_TTL_SECONDS,
  );
};

const clearPlatformRefreshCookie = (res: Response): void => {
  clearRefreshCookieValue(res, env.PLATFORM_REFRESH_COOKIE_NAME, COOKIE_PATH);
};

const getPlatformAuth = (req: Request) => {
  if (!req.platformAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.platformAuth;
};

export const createPlatformAuthController = (
  service: PlatformAuthService = platformAuthService,
) => ({
  completeOnboarding: async (req: Request, res: Response): Promise<void> => {
    const input = platformOnboardingCompleteSchema.parse(req.body ?? {});
    const data = await service.completeOnboarding(input);
    res.status(200).json({ data });
  },

  confirmMfaEnrollment: async (req: Request, res: Response): Promise<void> => {
    const input = platformMfaEnrollConfirmSchema.parse(req.body ?? {});
    const data = await service.confirmMfaEnrollment(input, getClientMeta(req));
    setPlatformRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  login: async (req: Request, res: Response): Promise<void> => {
    const input = platformLoginSchema.parse(req.body ?? {});
    const data = await service.login(input);
    res.status(200).json({ data });
  },

  verifyMfa: async (req: Request, res: Response): Promise<void> => {
    const input = platformMfaVerifySchema.parse(req.body ?? {});
    const data = await service.verifyMfaChallenge(input, getClientMeta(req));
    setPlatformRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  refresh: async (req: Request, res: Response): Promise<void> => {
    const body = platformRefreshSchema.parse(req.body ?? {});
    const rawCookie = req.cookies?.[env.PLATFORM_REFRESH_COOKIE_NAME];
    const cookieToken = typeof rawCookie === 'string' ? rawCookie.trim() : undefined;
    const refreshToken = body.refresh_token || cookieToken;

    if (!refreshToken) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is required');
    }

    const data = await service.refresh(refreshToken, getClientMeta(req));
    setPlatformRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  logout: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    await service.logout(auth.authId, auth.sessionId);
    clearPlatformRefreshCookie(res);
    res.status(204).send();
  },

  me: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const data = await service.getCurrentAccount(auth.accessToken, auth.authId);
    res.status(200).json({ data });
  },

  listSessions: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const sessions = await service.listSessions(auth.accessToken, auth.sessionId);
    res.status(200).json({ data: { sessions } });
  },

  revokeSession: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { sessionId } = platformSessionParamsSchema.parse(req.params);
    await service.revokeSessionById(auth.authId, sessionId);
    if (sessionId === auth.sessionId) clearPlatformRefreshCookie(res);
    res.status(204).send();
  },

  revokeSessions: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { include_current } = platformRevokeSessionsQuerySchema.parse(req.query);
    await service.revokeOtherSessions(auth.authId, auth.sessionId, include_current);
    if (include_current) clearPlatformRefreshCookie(res);
    res.status(204).send();
  },

  changePassword: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const input = platformChangePasswordSchema.parse(req.body ?? {});
    await service.changePassword(auth.authId, auth.sessionId, input);
    res.status(204).send();
  },

  // RBAC & Controlled Provisioning
  listPermissions: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const permissions = await service.listPermissions(auth.accessToken);
    res.status(200).json({ data: { permissions } });
  },

  listRoles: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const roles = await service.listRoles(auth.accessToken);
    res.status(200).json({ data: { roles } });
  },

  createRole: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const input = createPlatformRoleSchema.parse(req.body ?? {});
    const role = await service.createRole(auth.accessToken, input, auth.authId);
    res.status(201).json({ data: { role } });
  },

  updateRole: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { roleId } = roleParamsSchema.parse(req.params);
    const input = updatePlatformRoleSchema.parse(req.body ?? {});
    const role = await service.updateRole(auth.accessToken, roleId, input, auth.authId);
    res.status(200).json({ data: { role } });
  },

  setRolePermissions: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { roleId } = roleParamsSchema.parse(req.params);
    const { permission_ids } = setRolePermissionsSchema.parse(req.body ?? {});
    const role = await service.setRolePermissions(
      auth.accessToken,
      roleId,
      permission_ids,
      auth.authId,
    );
    res.status(200).json({ data: { role } });
  },

  provisionAccount: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const input = createPlatformAccountSchema.parse(req.body ?? {});
    const data = await service.provisionAccount(input, {
      authId: auth.authId,
      accessToken: auth.accessToken,
    });
    res.status(201).json({ data });
  },

  getAccountRoles: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { authId } = authParamsSchema.parse(req.params);
    const roles = await service.getAccountRoles(auth.accessToken, authId);
    res.status(200).json({ data: { roles } });
  },

  setAccountRoles: async (req: Request, res: Response): Promise<void> => {
    const auth = getPlatformAuth(req);
    const { authId } = authParamsSchema.parse(req.params);
    const { role_ids } = setAuthRolesSchema.parse(req.body ?? {});
    const roles = await service.setAccountRoles(auth.accessToken, authId, role_ids, auth.authId);
    res.status(200).json({ data: { roles } });
  },
});
