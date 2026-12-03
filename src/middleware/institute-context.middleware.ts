import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { userDb } from '../config/db.js';
import type { InstituteContext } from '../shared/express.d.js';
import { AppError } from './error.middleware.js';

const uuidSchema = z.uuid('Invalid institute ID');

export interface InstituteContextLoaderResult {
  institute: {
    id: string;
    owner_member_id: string;
    status: string;
  };
  member: {
    id: string;
    branch_access_type: string;
    status: string;
  };
}

export interface InstituteContextMiddlewareDeps {
  loadContext?: (
    accessToken: string,
    authId: string,
    instituteId: string,
  ) => Promise<InstituteContextLoaderResult | null>;
}

const defaultLoadContext = async (
  accessToken: string,
  authId: string,
  instituteId: string,
): Promise<InstituteContextLoaderResult | null> => {
  const db = userDb(accessToken);

  const [{ data: institute, error: instErr }, { data: member, error: memberErr }] =
    await Promise.all([
      db
        .from('institutes')
        .select('id, owner_member_id, status')
        .eq('id', instituteId)
        .maybeSingle(),
      db
        .from('institute_members')
        .select('id, branch_access_type, status')
        .eq('institute_id', instituteId)
        .eq('auth_id', authId)
        .eq('status', 'active')
        .maybeSingle(),
    ]);

  if (instErr || memberErr) {
    throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Unable to verify institute membership');
  }

  if (!institute || !member) return null;
  return { institute, member };
};

const resolveRequestedInstituteId = (req: Request): string => {
  const fromParam =
    typeof req.params.instituteId === 'string' && req.params.instituteId.trim()
      ? req.params.instituteId.trim()
      : undefined;
  const fromHeader = req.header('x-institute-id')?.trim() || undefined;

  if (fromParam && fromHeader && fromParam !== fromHeader) {
    throw new AppError(
      400,
      'CONFLICTING_INSTITUTE_CONTEXT',
      'Route instituteId and X-Institute-Id header do not match',
    );
  }

  const candidate = fromParam ?? fromHeader ?? req.instituteAuth?.instituteId;
  if (!candidate) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }

  const parsed = uuidSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute ID');
  }
  return parsed.data;
};

export const createInstituteContextMiddleware = (deps: InstituteContextMiddlewareDeps = {}) => {
  const loadContext = deps.loadContext ?? defaultLoadContext;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const auth = req.instituteAuth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }

    const instituteId = resolveRequestedInstituteId(req);

    if (auth.instituteId && auth.instituteId !== instituteId) {
      throw new AppError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'Access token is scoped to a different institute',
      );
    }

    const loaded = await loadContext(auth.accessToken, auth.authId, instituteId);
    if (
      !loaded ||
      loaded.institute.status === 'deactivated' ||
      loaded.member.status !== 'active'
    ) {
      throw new AppError(
        403,
        'INSTITUTE_ACCESS_DENIED',
        'Active membership in this institute is required',
      );
    }

    req.instituteContext = {
      instituteId: loaded.institute.id,
      memberId: loaded.member.id,
      branchAccessType: loaded.member.branch_access_type as InstituteContext['branchAccessType'],
      isOwner: loaded.institute.owner_member_id === loaded.member.id,
      instituteStatus: loaded.institute.status as InstituteContext['instituteStatus'],
    };

    next();
  };
};

export const requireInstituteContext = createInstituteContextMiddleware();
