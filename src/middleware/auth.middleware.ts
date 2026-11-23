import type { Request, RequestHandler } from 'express';
import { AppError } from './error.middleware.js';
import { env } from '../config/env.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { authClient, userClient } from '../shared/supabase.js';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Extracts session token from either:
 * 1. HttpOnly Cookie (e.g. `sc_session`)
 * 2. Authorization: Bearer <token>
 */
export function extractSessionToken(req: Request): string | null {
  if (req.cookies && req.cookies[env.SESSION_COOKIE_NAME]) {
    return req.cookies[env.SESSION_COOKIE_NAME];
  }

  const authHeader = req.header('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  return null;
}

/**
 * Session verification middleware:
 * Validates opaque session token from cookie or Bearer header against server-side session store.
 * Attaches user, active institute, membership, role, and permissions to `req.auth`.
 */
export function createRequireSession(getAuthService: () => AuthService): RequestHandler {
  return async (req, _res, next) => {
    const token = extractSessionToken(req);
    if (!token) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    }

    try {
      const authService = getAuthService();
      const validation = await authService.validateSession(token);

      if (!validation) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired session'));
      }

      let dbClient: SupabaseClient;
      try {
        dbClient = userClient(token);
      } catch {
        dbClient = {} as SupabaseClient;
      }

      req.auth = {
        userId: validation.user.id,
        email: validation.user.email,
        db: dbClient,
        sessionId: validation.session.id,
        instituteId: validation.session.active_institute_id ?? undefined,
        branchId: validation.membership?.branch_id ?? null,
        role: validation.membership?.role,
        membershipId: validation.membership?.id,
        loginId: validation.membership?.login_id ?? undefined,
        isSuperAdmin: validation.user.is_super_admin,
        permissions: validation.permissions,
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Legacy/Starter token verification middleware (via Supabase Auth JWT).
 * Retained for backward compatibility with external integrations & existing unit test mocks.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  // If already authenticated by session middleware or test mock
  if (req.auth?.userId) {
    return next();
  }

  const header = req.header('authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));

  try {
    const { data, error } = await authClient().auth.getUser(token);
    if (error || !data.user) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid authentication'));
    }

    req.auth = { userId: data.user.id, email: data.user.email ?? null, db: userClient(token) };
    next();
  } catch (err) {
    next(err);
  }
};
