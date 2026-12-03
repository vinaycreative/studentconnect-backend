import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type { BranchStatus, InstituteBranch } from '../institutes.types.js';
import type {
  CreateBranchInput,
  ListBranchesQuery,
  UpdateBranchInput,
} from './branches.schema.js';

type BranchRow = Database['public']['Tables']['institute_branches']['Row'];

const BRANCH_FIELDS =
  'id, institute_id, code, name, email, phone, address, city, state, postal_code, is_default, status, created_at, updated_at';

const toBranch = (row: BranchRow): InstituteBranch => ({
  ...row,
  status: row.status as BranchStatus,
});

const mapBranchPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  if (error.code === 'P0002') {
    throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
  }

  if (error.code === '42501') {
    if (msg.includes('BRANCH_ACCESS_DENIED')) {
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_DISABLED',
        'Your active subscription does not include branches.limit',
      );
    }
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        'Purchased branch limit reached for this institute',
      );
    }
    if (msg.includes('INSTITUTE_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to manage branches',
      );
    }
    throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to perform this operation');
  }

  if (error.code === '23514') {
    if (msg.includes('DEFAULT_BRANCH_REPLACEMENT_REQUIRED')) {
      throw new AppError(
        409,
        'DEFAULT_BRANCH_REPLACEMENT_REQUIRED',
        'Cannot deactivate or archive the default branch without an eligible active replacement branch',
      );
    }
    if (msg.includes('INVALID_REPLACEMENT_BRANCH')) {
      throw new AppError(
        409,
        'INVALID_REPLACEMENT_BRANCH',
        'Replacement branch must be an active branch in the same institute',
      );
    }
    if (msg.includes('BRANCH_ARCHIVED')) {
      throw new AppError(409, 'BRANCH_ARCHIVED', 'Archived branches cannot be modified or reactivated');
    }
    if (msg.includes('BRANCH_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'BRANCH_ALREADY_ARCHIVED', 'Branch is already archived');
    }
    if (msg.includes('BRANCH_ALREADY_INACTIVE')) {
      throw new AppError(409, 'BRANCH_ALREADY_INACTIVE', 'Branch is already inactive');
    }
    if (msg.includes('BRANCH_ALREADY_ACTIVE')) {
      throw new AppError(409, 'BRANCH_ALREADY_ACTIVE', 'Branch is already active');
    }
    if (msg.includes('INACTIVE_DEFAULT_BRANCH')) {
      throw new AppError(409, 'INACTIVE_DEFAULT_BRANCH', 'Only active branches can be set as default');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid branch operation');
  }

  if (error.code === '23505') {
    throw new AppError(409, 'BRANCH_CONFLICT', 'Branch code already exists in this institute');
  }

  if (error.code === '22023' || error.code === '22P02') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid branch input');
  }

  throw error;
};

export const listBranches = async (
  accessToken: string,
  instituteId: string,
  filters: ListBranchesQuery,
): Promise<{ branches: InstituteBranch[]; total: number }> => {
  let query = userDb(accessToken)
    .from('institute_branches')
    .select(BRANCH_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })
    .order('name', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = data ?? [];
  return {
    branches: rows.map(toBranch),
    total: count ?? rows.length,
  };
};

export const findBranchById = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<InstituteBranch | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_branches')
    .select(BRANCH_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', branchId)
    .maybeSingle();

  if (error) throw error;
  return data ? toBranch(data) : null;
};

export const createBranchRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateBranchInput,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('create_institute_branch', {
    p_institute_id: instituteId,
    p_name: input.name,
    p_email: input.email ?? undefined,
    p_phone: input.phone ?? undefined,
    p_address: input.address ?? undefined,
    p_city: input.city ?? undefined,
    p_state: input.state ?? undefined,
    p_postal_code: input.postal_code ?? undefined,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};

export const updateBranchRpc = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
  input: UpdateBranchInput,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('update_institute_branch', {
    p_institute_id: instituteId,
    p_branch_id: branchId,
    p_name: input.name ?? undefined,
    p_email: input.email ?? undefined,
    p_set_email: input.email !== undefined,
    p_phone: input.phone ?? undefined,
    p_set_phone: input.phone !== undefined,
    p_address: input.address ?? undefined,
    p_set_address: input.address !== undefined,
    p_city: input.city ?? undefined,
    p_set_city: input.city !== undefined,
    p_state: input.state ?? undefined,
    p_set_state: input.state !== undefined,
    p_postal_code: input.postal_code ?? undefined,
    p_set_postal_code: input.postal_code !== undefined,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};

export const deactivateBranchRpc = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
  replacementBranchId?: string,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_institute_branch', {
    p_institute_id: instituteId,
    p_branch_id: branchId,
    p_replacement_branch_id: replacementBranchId ?? undefined,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};

export const activateBranchRpc = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('activate_institute_branch', {
    p_institute_id: instituteId,
    p_branch_id: branchId,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};

export const archiveBranchRpc = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
  replacementBranchId?: string,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('archive_institute_branch', {
    p_institute_id: instituteId,
    p_branch_id: branchId,
    p_replacement_branch_id: replacementBranchId ?? undefined,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};

export const setDefaultBranchRpc = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<InstituteBranch> => {
  const { data, error } = await userDb(accessToken).rpc('set_default_institute_branch', {
    p_institute_id: instituteId,
    p_branch_id: branchId,
  });

  if (error) mapBranchPgError(error);
  return data as unknown as InstituteBranch;
};
