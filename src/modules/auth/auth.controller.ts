import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  invitationAcceptSchema,
  loginSchema,
  resetPasswordSchema,
  switchInstituteSchema,
} from './auth.schema.js';
import type { AuthService } from './auth.service.js';
import { AppError } from '../../shared/errors.js';

export function createAuthController(getService: () => AuthService) {
  const getRequestMeta = (req: Request) => ({
    ipAddress: req.ip ?? req.socket.remoteAddress,
    userAgent: req.header('user-agent'),
    requestId: req.header('x-request-id'),
    hostname: req.header('x-forwarded-host') || req.hostname,
  });

  const setSessionCookie = (res: Response, token: string) => {
    res.cookie(env.SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: env.SESSION_ABSOLUTE_HOURS * 3600 * 1000,
    });
  };

  const clearSessionCookie = (res: Response) => {
    res.clearCookie(env.SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
  };

  return {
    async login(req: Request, res: Response) {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.login(parsed.data, getRequestMeta(req));

      if (result.requiresInstituteSelection) {
        return res.status(200).json({
          data: {
            user: result.user,
            requiresInstituteSelection: true,
            institutes: result.institutes,
          },
        });
      }

      if (result.rawSessionToken) {
        setSessionCookie(res, result.rawSessionToken);
      }

      return res.status(200).json({
        data: {
          user: result.user,
          institute: result.institute,
          membership: result.membership,
          requiresInstituteSelection: false,
        },
      });
    },

    async acceptInvitation(req: Request, res: Response) {
      const parsed = invitationAcceptSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.acceptInvitation(parsed.data, getRequestMeta(req));
      res.status(200).json({ data: result });
    },

    async forgotPassword(req: Request, res: Response) {
      const parsed = forgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.requestPasswordReset(parsed.data.identifier, getRequestMeta(req));
      res.status(200).json({ data: result });
    },

    async resetPassword(req: Request, res: Response) {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.resetPassword(parsed.data, getRequestMeta(req));
      res.status(200).json({ data: result });
    },

    async changePassword(req: Request, res: Response) {
      if (!req.auth?.userId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.changePassword(
        req.auth.userId,
        parsed.data,
        req.auth.sessionId,
        getRequestMeta(req),
      );
      res.status(200).json({ data: result });
    },

    async switchInstitute(req: Request, res: Response) {
      if (!req.auth?.userId || !req.auth.sessionId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      const parsed = switchInstituteSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }

      const service = getService();
      const result = await service.switchInstitute(
        req.auth.userId,
        req.auth.sessionId,
        parsed.data.instituteId,
        getRequestMeta(req),
      );
      res.status(200).json({ data: result });
    },

    async me(req: Request, res: Response) {
      if (!req.auth?.userId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      res.status(200).json({
        data: {
          user: {
            id: req.auth.userId,
            email: req.auth.email,
            isSuperAdmin: req.auth.isSuperAdmin ?? false,
          },
          activeInstituteId: req.auth.instituteId ?? null,
          role: req.auth.role ?? null,
          loginId: req.auth.loginId ?? null,
          branchId: req.auth.branchId ?? null,
          permissions: req.auth.permissions ?? [],
        },
      });
    },

    async listSessions(req: Request, res: Response) {
      if (!req.auth?.userId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      const service = getService();
      const sessions = await service.listSessions(req.auth.userId);
      res.status(200).json({
        data: sessions.map((s) => ({
          id: s.id,
          activeInstituteId: s.active_institute_id,
          createdAt: s.created_at,
          lastActivityAt: s.last_activity_at,
          expiresAt: s.expires_at,
          isCurrent: s.id === req.auth?.sessionId,
        })),
      });
    },

    async revokeSession(req: Request, res: Response) {
      if (!req.auth?.userId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      const id = String(req.params.id);
      const service = getService();
      await service.revokeSessionById(req.auth.userId, id);
      res.status(200).json({ data: { success: true } });
    },

    async listInstitutes(req: Request, res: Response) {
      if (!req.auth?.userId) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      }

      const service = getService();
      const institutes = await service.getUserInstitutes(req.auth.userId);
      res.status(200).json({ data: institutes });
    },

    async logout(req: Request, res: Response) {
      if (req.auth?.sessionId) {
        const service = getService();
        await service.logout(req.auth.sessionId, req.auth.userId, getRequestMeta(req));
      }
      clearSessionCookie(res);
      res.status(200).json({ data: { success: true } });
    },

    async logoutAll(req: Request, res: Response) {
      if (req.auth?.userId) {
        const service = getService();
        await service.logoutAll(req.auth.userId, getRequestMeta(req));
      }
      clearSessionCookie(res);
      res.status(200).json({ data: { success: true } });
    },
  };
}

export type AuthController = ReturnType<typeof createAuthController>;
