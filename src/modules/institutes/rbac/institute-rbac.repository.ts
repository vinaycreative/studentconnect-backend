import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { BranchSummary } from '../../../shared/express.d.js';
import type { Database } from '../../../types/supabase.js';
import type { BranchAccessType, MemberStatus, RoleStatus } from '../institutes.types.js';
import type {
  InstitutePermission,
  InstituteRoleWithPermissions,
  MemberAuthorizationResult,
  MemberBranchAccessResult,
} from './institute-rbac.types.js';

type PermissionRow = Database['public']['Tables']['institute_permissions']['Row'];
type RoleRow = Database['public']['Tables']['institute_roles']['Row'];

const PERMISSION_FIELDS = 'id, key, module, description';
const ROLE_FIELDS = 'id, institute_id, name, description, system_key, status, created_at, updated_at';

const mapRbacPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  if (error.code === '23505') {
    throw new AppError(409, 'ROLE_ALREADY_EXISTS', 'A role with this name already exists in the institute');
  }

  if (error.code === 'P0002') {
    if (msg.includes('MEMBER_NOT_FOUND')) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
    }
    if (msg.includes('ROLE_ASSIGNMENT_NOT_FOUND')) {
      throw new AppError(404, 'ROLE_ASSIGNMENT_NOT_FOUND', 'Member does not hold the specified role');
    }
    throw new AppError(404, 'ROLE_NOT_FOUND', 'Institute role not found');
  }

  if (error.code === '42501') {
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active owner subscription is required to perform this business operation',
      );
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_DISABLED',
        'Your active subscription does not include custom_roles.limit',
      );
    }
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        'Purchased custom role limit reached for this institute',
      );
    }
    if (msg.includes('INSTITUTE_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to manage RBAC configuration',
      );
    }
    if (msg.includes('SYSTEM_ROLE_PROTECTED')) {
      throw new AppError(
        403,
        'SYSTEM_ROLE_PROTECTED',
        'Predefined system roles cannot be deactivated, archived, or deleted, and Administrator permissions cannot be removed',
      );
    }
    if (msg.includes('OWNER_BRANCH_ACCESS_PROTECTED')) {
      throw new AppError(403, 'OWNER_BRANCH_ACCESS_PROTECTED', 'Institute owner must retain all-branch access');
    }
    if (msg.includes('OWNER_PROTECTED')) {
      throw new AppError(403, 'OWNER_PROTECTED', 'Only the institute owner can manage owner role or branch assignments');
    }
    if (msg.includes('BRANCH_ACCESS_ESCALATION') || msg.includes('BRANCH_ACCESS_DENIED')) {
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Cannot delegate branch access beyond your authorized scope');
    }
    if (msg.includes('PRIVILEGE_ESCALATION')) {
      throw new AppError(403, 'PRIVILEGE_ESCALATION', 'Cannot manage roles or permissions beyond your own authority');
    }
    throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to perform this operation');
  }

  if (error.code === '23503') {
    if (msg.includes('INVALID_PERMISSION_ID')) {
      throw new AppError(400, 'INVALID_PERMISSION', 'One or more permission IDs do not exist');
    }
    if (msg.includes('INVALID_BRANCH')) {
      throw new AppError(
        400,
        'INVALID_BRANCH',
        'One or more branch IDs do not belong to this institute or are archived',
      );
    }
    throw new AppError(
      400,
      'INVALID_ROLE',
      'One or more roles do not belong to this institute or are not active',
    );
  }

  if (error.code === '23514') {
    if (msg.includes('ROLE_IN_USE')) {
      throw new AppError(409, 'ROLE_IN_USE', 'Cannot archive a role that is currently assigned to active members');
    }
    if (msg.includes('ROLE_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'ROLE_ALREADY_ARCHIVED', 'Role is already archived');
    }
    if (msg.includes('ROLE_ARCHIVED')) {
      throw new AppError(409, 'ROLE_ARCHIVED', 'Archived roles cannot be modified');
    }
    if (msg.includes('INACTIVE_MEMBER')) {
      throw new AppError(409, 'INACTIVE_MEMBER', 'Only active members can be assigned roles');
    }
    if (msg.includes('INACTIVE_ROLE')) {
      throw new AppError(400, 'INACTIVE_ROLE', 'Only active roles can be assigned');
    }
    if (msg.includes('ARCHIVED_BRANCH')) {
      throw new AppError(400, 'ARCHIVED_BRANCH', 'Archived branches cannot be assigned');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid RBAC operation');
  }

  if (error.code === '22023' || error.code === '22P02') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid RBAC input');
  }

  throw error;
};

const toPermission = (row: PermissionRow): InstitutePermission => ({
  id: row.id,
  key: row.key,
  module: row.module,
  description: row.description,
});

const toRoleWithPermissions = (
  row: RoleRow,
  permissions: InstitutePermission[],
): InstituteRoleWithPermissions => ({
  id: row.id,
  institute_id: row.institute_id,
  name: row.name,
  description: row.description,
  system_key: row.system_key,
  status: row.status as RoleStatus,
  created_at: row.created_at,
  updated_at: row.updated_at,
  permissions,
});

export const listPermissions = async (accessToken: string): Promise<InstitutePermission[]> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_permissions')
    .select(PERMISSION_FIELDS)
    .order('module', { ascending: true })
    .order('key', { ascending: true });

  if (error) throw error;
  return (data ?? []).map(toPermission);
};

export const listInstituteRoles = async (
  accessToken: string,
  instituteId: string,
  status?: RoleStatus,
): Promise<InstituteRoleWithPermissions[]> => {
  const db = userDb(accessToken);

  let roleQuery = db
    .from('institute_roles')
    .select(ROLE_FIELDS)
    .eq('institute_id', instituteId)
    .order('name', { ascending: true });

  if (status) {
    roleQuery = roleQuery.eq('status', status);
  }

  const [{ data: roles, error: rolesErr }, { data: rolePerms, error: rpErr }] = await Promise.all([
    roleQuery,
    db
      .from('institute_role_permissions')
      .select('role_id, institute_permissions (id, key, module, description)')
      .eq('institute_id', instituteId),
  ]);

  if (rolesErr) throw rolesErr;
  if (rpErr) throw rpErr;

  const permsByRole = new Map<string, InstitutePermission[]>();
  for (const row of (rolePerms ?? []) as unknown as Array<{
    role_id: string;
    institute_permissions: PermissionRow | null;
  }>) {
    if (!row.institute_permissions) continue;
    const list = permsByRole.get(row.role_id) ?? [];
    list.push(toPermission(row.institute_permissions));
    permsByRole.set(row.role_id, list);
  }

  return (roles ?? []).map((r) =>
    toRoleWithPermissions(
      r,
      (permsByRole.get(r.id) ?? []).sort(
        (a, b) => a.module.localeCompare(b.module) || a.key.localeCompare(b.key),
      ),
    ),
  );
};

export const findInstituteRoleById = async (
  accessToken: string,
  instituteId: string,
  roleId: string,
): Promise<InstituteRoleWithPermissions | null> => {
  const db = userDb(accessToken);

  const { data: role, error: roleErr } = await db
    .from('institute_roles')
    .select(ROLE_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', roleId)
    .maybeSingle();

  if (roleErr) throw roleErr;
  if (!role) return null;

  const { data: rolePerms, error: rpErr } = await db
    .from('institute_role_permissions')
    .select('institute_permissions (id, key, module, description)')
    .eq('institute_id', instituteId)
    .eq('role_id', roleId);

  if (rpErr) throw rpErr;

  const perms = ((rolePerms ?? []) as unknown as Array<{ institute_permissions: PermissionRow | null }>)
    .map((rp) => rp.institute_permissions)
    .filter((p): p is PermissionRow => p !== null)
    .map(toPermission)
    .sort((a, b) => a.module.localeCompare(b.module) || a.key.localeCompare(b.key));

  return toRoleWithPermissions(role, perms);
};

export const createInstituteRoleRpc = async (
  accessToken: string,
  input: {
    instituteId: string;
    name: string;
    description: string | null;
    permissionIds: string[];
  },
): Promise<InstituteRoleWithPermissions> => {
  const { data, error } = await userDb(accessToken).rpc('create_institute_role', {
    p_institute_id: input.instituteId,
    p_name: input.name,
    p_description: input.description ?? undefined,
    p_permission_ids: input.permissionIds,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as InstituteRoleWithPermissions;
};

export const updateInstituteRoleRpc = async (
  accessToken: string,
  input: {
    instituteId: string;
    roleId: string;
    name?: string;
    description?: string | null;
    setDescription: boolean;
    status?: RoleStatus;
    permissionIds?: string[];
  },
): Promise<InstituteRoleWithPermissions> => {
  const { data, error } = await userDb(accessToken).rpc('update_institute_role', {
    p_institute_id: input.instituteId,
    p_role_id: input.roleId,
    p_name: input.name ?? undefined,
    p_description: input.description ?? undefined,
    p_set_description: input.setDescription,
    p_status: input.status ?? undefined,
    p_permission_ids: input.permissionIds ?? undefined,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as InstituteRoleWithPermissions;
};

export const archiveInstituteRoleRpc = async (
  accessToken: string,
  instituteId: string,
  roleId: string,
): Promise<InstituteRoleWithPermissions> => {
  const { data, error } = await userDb(accessToken).rpc('archive_institute_role', {
    p_institute_id: instituteId,
    p_role_id: roleId,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as InstituteRoleWithPermissions;
};

export const setMemberRolesRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
  roleIds: string[],
): Promise<MemberAuthorizationResult> => {
  const { data, error } = await userDb(accessToken).rpc('set_institute_member_roles', {
    p_institute_id: instituteId,
    p_member_id: memberId,
    p_role_ids: roleIds,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as MemberAuthorizationResult;
};

export const assignMemberRoleRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
  roleId: string,
): Promise<MemberAuthorizationResult> => {
  const { data, error } = await userDb(accessToken).rpc('assign_institute_member_role', {
    p_institute_id: instituteId,
    p_member_id: memberId,
    p_role_id: roleId,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as MemberAuthorizationResult;
};

export const revokeMemberRoleRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
  roleId: string,
): Promise<MemberAuthorizationResult> => {
  const { data, error } = await userDb(accessToken).rpc('revoke_institute_member_role', {
    p_institute_id: instituteId,
    p_member_id: memberId,
    p_role_id: roleId,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as MemberAuthorizationResult;
};

export const getMemberAuthorization = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<MemberAuthorizationResult | null> => {
  const db = userDb(accessToken);

  const [{ data: institute, error: instErr }, { data: member, error: memberErr }] =
    await Promise.all([
      db.from('institutes').select('id, owner_member_id').eq('id', instituteId).maybeSingle(),
      db
        .from('institute_members')
        .select('id, branch_access_type, status')
        .eq('institute_id', instituteId)
        .eq('id', memberId)
        .maybeSingle(),
    ]);

  if (instErr) throw instErr;
  if (memberErr) throw memberErr;
  if (!institute || !member) return null;

  const isOwner = institute.owner_member_id === member.id;

  const { data: memberRoleRows, error: mrErr } = await db
    .from('institute_member_roles')
    .select('role_id')
    .eq('institute_id', instituteId)
    .eq('member_id', memberId);

  if (mrErr) throw mrErr;

  const assignedRoleIds = new Set((memberRoleRows ?? []).map((r) => r.role_id));
  const allRoles = await listInstituteRoles(accessToken, instituteId);
  const assignedRoles = allRoles.filter((r) => assignedRoleIds.has(r.id));

  let permissions: InstitutePermission[] = [];
  if (member.status === 'active') {
    if (isOwner) {
      permissions = await listPermissions(accessToken);
    } else {
      const permMap = new Map<string, InstitutePermission>();
      for (const role of assignedRoles) {
        if (role.status !== 'active') continue;
        for (const perm of role.permissions) {
          permMap.set(perm.key, perm);
        }
      }
      permissions = [...permMap.values()].sort(
        (a, b) => a.module.localeCompare(b.module) || a.key.localeCompare(b.key),
      );
    }
  }

  return {
    institute_id: instituteId,
    member_id: member.id,
    member_status: member.status as MemberStatus,
    is_owner: isOwner,
    branch_access_type: isOwner ? 'all' : (member.branch_access_type as BranchAccessType),
    roles: assignedRoles,
    effective_permissions: permissions.map((p) => p.key).sort(),
    permissions,
  };
};

export const getMemberBranchAccess = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<MemberBranchAccessResult | null> => {
  const db = userDb(accessToken);

  const [{ data: institute, error: instErr }, { data: member, error: memberErr }] =
    await Promise.all([
      db.from('institutes').select('id, owner_member_id').eq('id', instituteId).maybeSingle(),
      db
        .from('institute_members')
        .select('id, branch_access_type, status')
        .eq('institute_id', instituteId)
        .eq('id', memberId)
        .maybeSingle(),
    ]);

  if (instErr) throw instErr;
  if (memberErr) throw memberErr;
  if (!institute || !member) return null;

  const isOwner = institute.owner_member_id === member.id;
  const effectiveType: BranchAccessType = isOwner
    ? 'all'
    : (member.branch_access_type as BranchAccessType);

  const [{ data: assignedRows, error: assignErr }, { data: allBranchRows, error: branchesErr }] =
    await Promise.all([
      db
        .from('institute_member_branches')
        .select('branch_id, institute_branches (id, code, name, is_default, status)')
        .eq('institute_id', instituteId)
        .eq('member_id', memberId),
      db
        .from('institute_branches')
        .select('id, code, name, is_default, status')
        .eq('institute_id', instituteId)
        .neq('status', 'archived')
        .order('is_default', { ascending: false })
        .order('name', { ascending: true }),
    ]);

  if (assignErr) throw assignErr;
  if (branchesErr) throw branchesErr;

  const assignedBranchIds = (assignedRows ?? []).map((r) => r.branch_id).sort();
  let authorizedBranches: BranchSummary[] = [];

  if (member.status === 'active') {
    if (effectiveType === 'all') {
      authorizedBranches = (allBranchRows ?? []).map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        is_default: b.is_default,
        status: b.status as BranchSummary['status'],
      }));
    } else {
      authorizedBranches = ((assignedRows ?? []) as unknown as Array<{
        institute_branches: {
          id: string;
          code: string;
          name: string;
          is_default: boolean;
          status: string;
        } | null;
      }>)
        .map((r) => r.institute_branches)
        .filter((b): b is NonNullable<typeof b> => b !== null && b.status !== 'archived')
        .map((b) => ({
          id: b.id,
          code: b.code,
          name: b.name,
          is_default: b.is_default,
          status: b.status as BranchSummary['status'],
        }))
        .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
    }
  }

  return {
    institute_id: instituteId,
    member_id: member.id,
    is_owner: isOwner,
    branch_access_type: member.branch_access_type as BranchAccessType,
    effective_branch_access_type: effectiveType,
    assigned_branch_ids: assignedBranchIds,
    authorized_branches: authorizedBranches,
  };
};

export const setMemberBranchAccessRpc = async (
  accessToken: string,
  input: {
    instituteId: string;
    memberId: string;
    branchAccessType: BranchAccessType;
    branchIds: string[];
  },
): Promise<{
  institute_id: string;
  member_id: string;
  is_owner: boolean;
  branch_access_type: BranchAccessType;
  assigned_branch_ids: string[];
}> => {
  const { data, error } = await userDb(accessToken).rpc('set_institute_member_branch_access', {
    p_institute_id: input.instituteId,
    p_member_id: input.memberId,
    p_branch_access_type: input.branchAccessType,
    p_branch_ids: input.branchIds,
  });

  if (error) mapRbacPgError(error);
  return data as unknown as {
    institute_id: string;
    member_id: string;
    is_owner: boolean;
    branch_access_type: BranchAccessType;
    assigned_branch_ids: string[];
  };
};
