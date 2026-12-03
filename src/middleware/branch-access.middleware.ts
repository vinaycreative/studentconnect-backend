import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { userDb } from '../config/db.js';
import type {
  BranchAccessContext,
  BranchSummary,
  InstituteContext,
} from '../shared/express.d.js';
import { AppError } from './error.middleware.js';

const uuidSchema = z.uuid('Invalid branch ID');

export type ResolveBranchAccessFn = (
  accessToken: string,
  context: Pick<InstituteContext, 'instituteId' | 'memberId' | 'branchAccessType' | 'isOwner'>,
) => Promise<BranchAccessContext>;

interface BranchRow {
  id: string;
  code: string;
  name: string;
  is_default: boolean;
  status: string;
}

interface JoinedMemberBranchRow {
  branch_id: string;
  institute_branches: BranchRow | null;
}

const toBranchSummary = (row: BranchRow): BranchSummary => ({
  id: row.id,
  code: row.code,
  name: row.name,
  is_default: row.is_default,
  status: row.status as BranchSummary['status'],
});

/**
 * Resolves the active member's authorized non-archived branches within the active institute.
 * Owners and members with `branch_access_type = 'all'` receive access to all institute branches
 * (including newly created ones). Members with `branch_access_type = 'selected'` receive access
 * exclusively to explicitly assigned branches in `institute_member_branches`.
 */
export const resolveBranchAccess: ResolveBranchAccessFn = async (accessToken, context) => {
  const db = userDb(accessToken);
  const isAllBranches = context.isOwner || context.branchAccessType === 'all';

  if (isAllBranches) {
    const { data, error } = await db
      .from('institute_branches')
      .select('id, code, name, is_default, status')
      .eq('institute_id', context.instituteId)
      .neq('status', 'archived')
      .order('is_default', { ascending: false })
      .order('name', { ascending: true });

    if (error) {
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unable to resolve branch authorization');
    }

    const branches = (data ?? []).map(toBranchSummary);
    return {
      instituteId: context.instituteId,
      memberId: context.memberId,
      branchAccessType: 'all',
      isAllBranches: true,
      branches,
      allowedBranchIds: branches.map((b) => b.id),
      activeBranchIds: branches.filter((b) => b.status === 'active').map((b) => b.id),
    };
  }

  const { data, error } = await db
    .from('institute_member_branches')
    .select('branch_id, institute_branches (id, code, name, is_default, status)')
    .eq('institute_id', context.instituteId)
    .eq('member_id', context.memberId);

  if (error) {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unable to resolve branch authorization');
  }

  const branches = ((data ?? []) as unknown as JoinedMemberBranchRow[])
    .map((row) => row.institute_branches)
    .filter((b): b is BranchRow => b !== null && b.status !== 'archived')
    .map(toBranchSummary)
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));

  return {
    instituteId: context.instituteId,
    memberId: context.memberId,
    branchAccessType: 'selected',
    isAllBranches: false,
    branches,
    allowedBranchIds: branches.map((b) => b.id),
    activeBranchIds: branches.filter((b) => b.status === 'active').map((b) => b.id),
  };
};

export const resolveRequestBranchAccess = async (
  req: Request,
  resolveFn: ResolveBranchAccessFn = resolveBranchAccess,
): Promise<BranchAccessContext> => {
  const auth = req.instituteAuth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }

  const ctx = req.instituteContext;
  if (!ctx) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }

  if (
    !req.branchAccess ||
    req.branchAccess.instituteId !== ctx.instituteId ||
    req.branchAccess.memberId !== ctx.memberId
  ) {
    req.branchAccess = await resolveFn(auth.accessToken, ctx);
  }

  return req.branchAccess;
};

export interface RequireBranchAccessOptions {
  /** Require an explicit branch ID in the request (default: true). */
  required?: boolean;
  /** Require the target branch to have status = 'active' (default: true). */
  requireActiveBranch?: boolean;
  /** Route parameter name to read branch ID from (default: 'branchId'). */
  paramName?: string;
  /** Header name to read branch ID from (default: 'x-branch-id'). */
  headerName?: string;
  /** Optional query parameter name to read branch ID from (default: 'branch_id'). */
  queryName?: string;
  /** Optional JSON body field name to read branch ID from (e.g. 'branch_id'). */
  bodyField?: string;
  /** Optional dependency override for unit testing. */
  resolveBranchAccess?: ResolveBranchAccessFn;
}

const extractRequestedBranchId = (
  req: Request,
  opts: Required<Pick<RequireBranchAccessOptions, 'paramName' | 'headerName' | 'queryName'>> & {
    bodyField?: string;
  },
): string | undefined => {
  const candidates: string[] = [];

  const rawParam = req.params?.[opts.paramName];
  const fromParam =
    typeof rawParam === 'string' && rawParam.trim() ? rawParam.trim() : undefined;
  if (fromParam) candidates.push(fromParam);

  const fromHeader = req.header(opts.headerName)?.trim() || undefined;
  if (fromHeader) candidates.push(fromHeader);

  const rawQuery = req.query?.[opts.queryName];
  const fromQuery = typeof rawQuery === 'string' && rawQuery.trim() ? rawQuery.trim() : undefined;
  if (fromQuery) candidates.push(fromQuery);

  let fromBody: string | undefined;
  if (opts.bodyField && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    const raw = (req.body as Record<string, unknown>)[opts.bodyField];
    if (typeof raw === 'string' && raw.trim()) {
      fromBody = raw.trim();
      candidates.push(fromBody);
    }
  }

  const distinct = new Set(candidates);
  if (distinct.size > 1) {
    throw new AppError(
      400,
      'CONFLICTING_BRANCH_CONTEXT',
      'Provided branch identifiers do not match',
    );
  }

  return candidates[0];
};

export const createRequireBranchAccess = (options: RequireBranchAccessOptions = {}) => {
  const required = options.required ?? true;
  const requireActiveBranch = options.requireActiveBranch ?? true;
  const paramName = options.paramName ?? 'branchId';
  const headerName = options.headerName ?? 'x-branch-id';
  const queryName = options.queryName ?? 'branch_id';
  const resolveFn = options.resolveBranchAccess ?? resolveBranchAccess;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const branchAccess = await resolveRequestBranchAccess(req, resolveFn);
    const rawBranchId = extractRequestedBranchId(req, {
      paramName,
      headerName,
      queryName,
      bodyField: options.bodyField,
    });

    if (!rawBranchId) {
      if (required) {
        throw new AppError(400, 'BRANCH_CONTEXT_REQUIRED', 'Branch context is required');
      }
      next();
      return;
    }

    const parsed = uuidSchema.safeParse(rawBranchId);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid branch ID');
    }

    const branchId = parsed.data;
    const matched = branchAccess.branches.find((b) => b.id === branchId);

    if (!matched) {
      if (branchAccess.isAllBranches) {
        throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
      }
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
    }

    if (requireActiveBranch && matched.status !== 'active') {
      throw new AppError(403, 'BRANCH_INACTIVE', 'Branch is not active for this operation');
    }

    req.branchContext = {
      branchId: matched.id,
      branch: matched,
    };

    next();
  };
};

export const requireBranchAccess = (options: RequireBranchAccessOptions = {}) =>
  createRequireBranchAccess(options);
