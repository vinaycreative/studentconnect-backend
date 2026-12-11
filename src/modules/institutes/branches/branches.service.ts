import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import type { InstituteBranch } from '../institutes.types.js';
import * as repo from './branches.repository.js';
import type {
  BranchDefaultReplacementInput,
  CreateBranchInput,
  ListBranchesQuery,
  UpdateBranchInput,
} from './branches.schema.js';
import type { PaginatedBranches } from './branches.types.js';

export const createBranchesService = () => {
  const listBranches = async (
    accessToken: string,
    context: InstituteContext,
    query: ListBranchesQuery,
  ): Promise<PaginatedBranches> => {
    const { branches, total } = await repo.listBranches(accessToken, context.instituteId, query);
    return {
      branches,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
  ): Promise<InstituteBranch> => {
    const branch = await repo.findBranchById(accessToken, context.instituteId, branchId);
    if (!branch) {
      if (context.isOwner || context.branchAccessType === 'all') {
        throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
      }
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
    }
    return branch;
  };

  const createBranch = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateBranchInput,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active before creating additional branches',
      );
    }
    if (!context.isOwner && context.branchAccessType !== 'all') {
      throw new AppError(
        403,
        'BRANCH_ACCESS_DENIED',
        'All-branch access is required to create new branches',
      );
    }
    return repo.createBranchRpc(accessToken, context.instituteId, input);
  };

  const updateBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
    input: UpdateBranchInput,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(409, 'INSTITUTE_NOT_ACTIVE', 'Institute must be active to update branches');
    }
    return repo.updateBranchRpc(accessToken, context.instituteId, branchId, input);
  };

  const deactivateBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
    input: BranchDefaultReplacementInput,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to deactivate branches',
      );
    }
    return repo.deactivateBranchRpc(
      accessToken,
      context.instituteId,
      branchId,
      input.replacement_branch_id,
    );
  };

  const activateBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to activate branches',
      );
    }
    return repo.activateBranchRpc(accessToken, context.instituteId, branchId);
  };

  const archiveBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
    input: BranchDefaultReplacementInput,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(409, 'INSTITUTE_NOT_ACTIVE', 'Institute must be active to archive branches');
    }
    return repo.archiveBranchRpc(
      accessToken,
      context.instituteId,
      branchId,
      input.replacement_branch_id,
    );
  };

  const setDefaultBranch = async (
    accessToken: string,
    context: InstituteContext,
    branchId: string,
  ): Promise<InstituteBranch> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to change the default branch',
      );
    }
    if (!context.isOwner && context.branchAccessType !== 'all') {
      throw new AppError(
        403,
        'BRANCH_ACCESS_DENIED',
        'All-branch access is required to change the default branch',
      );
    }
    return repo.setDefaultBranchRpc(accessToken, context.instituteId, branchId);
  };

  return {
    listBranches,
    getBranch,
    createBranch,
    updateBranch,
    deactivateBranch,
    activateBranch,
    archiveBranch,
    setDefaultBranch,
  };
};

export type BranchesService = ReturnType<typeof createBranchesService>;
export const branchesService = createBranchesService();
