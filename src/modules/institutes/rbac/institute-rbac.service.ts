import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import type { RoleStatus } from '../institutes.types.js';
import * as repo from './institute-rbac.repository.js';
import type {
  AssignMemberRoleInput,
  CreateInstituteRoleInput,
  SetMemberBranchAccessInput,
  SetMemberRolesInput,
  SetRolePermissionsInput,
  UpdateInstituteRoleInput,
} from './institute-rbac.schema.js';
import type {
  GroupedPermissionModule,
  InstituteRoleWithPermissions,
  MemberAuthorizationResult,
  MemberBranchAccessResult,
  PermissionsCatalogResult,
  SelfAuthorizationResult,
} from './institute-rbac.types.js';

export const PREDEFINED_ROLE_KEYS = [
  'administrator',
  'receptionist',
  'accountant',
  'counselor',
  'professor',
] as const;

export const createInstituteRbacService = () => {
  const listPermissionsCatalog = async (
    accessToken: string,
  ): Promise<PermissionsCatalogResult> => {
    const permissions = await repo.listPermissions(accessToken);
    const byModule = new Map<string, typeof permissions>();

    for (const perm of permissions) {
      const list = byModule.get(perm.module) ?? [];
      list.push(perm);
      byModule.set(perm.module, list);
    }

    const modules: GroupedPermissionModule[] = [...byModule.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([module, perms]) => ({
        module,
        permissions: perms,
      }));

    return { modules, permissions };
  };

  const listRoles = (
    accessToken: string,
    instituteId: string,
    status?: RoleStatus,
  ): Promise<InstituteRoleWithPermissions[]> =>
    repo.listInstituteRoles(accessToken, instituteId, status);

  const getRoleById = async (
    accessToken: string,
    instituteId: string,
    roleId: string,
  ): Promise<InstituteRoleWithPermissions> => {
    const role = await repo.findInstituteRoleById(accessToken, instituteId, roleId);
    if (!role) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Institute role not found');
    }
    return role;
  };

  const createCustomRole = (
    accessToken: string,
    instituteId: string,
    input: CreateInstituteRoleInput,
  ): Promise<InstituteRoleWithPermissions> =>
    repo.createInstituteRoleRpc(accessToken, {
      instituteId,
      name: input.name,
      description: input.description ?? null,
      permissionIds: input.permission_ids,
    });

  const updateRole = (
    accessToken: string,
    instituteId: string,
    roleId: string,
    input: UpdateInstituteRoleInput,
  ): Promise<InstituteRoleWithPermissions> =>
    repo.updateInstituteRoleRpc(accessToken, {
      instituteId,
      roleId,
      name: input.name,
      description: input.description,
      setDescription: input.description !== undefined,
      status: input.status,
      permissionIds: input.permission_ids,
    });

  const setRolePermissions = (
    accessToken: string,
    instituteId: string,
    roleId: string,
    input: SetRolePermissionsInput,
  ): Promise<InstituteRoleWithPermissions> =>
    repo.updateInstituteRoleRpc(accessToken, {
      instituteId,
      roleId,
      setDescription: false,
      permissionIds: input.permission_ids,
    });

  const archiveRole = (
    accessToken: string,
    instituteId: string,
    roleId: string,
  ): Promise<InstituteRoleWithPermissions> =>
    repo.archiveInstituteRoleRpc(accessToken, instituteId, roleId);

  const getMemberAuthorization = async (
    accessToken: string,
    instituteId: string,
    memberId: string,
  ): Promise<MemberAuthorizationResult> => {
    const result = await repo.getMemberAuthorization(accessToken, instituteId, memberId);
    if (!result) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
    }
    return result;
  };

  const setMemberRoles = (
    accessToken: string,
    instituteId: string,
    memberId: string,
    input: SetMemberRolesInput,
  ): Promise<MemberAuthorizationResult> =>
    repo.setMemberRolesRpc(accessToken, instituteId, memberId, input.role_ids);

  const assignMemberRole = (
    accessToken: string,
    instituteId: string,
    memberId: string,
    input: AssignMemberRoleInput,
  ): Promise<MemberAuthorizationResult> =>
    repo.assignMemberRoleRpc(accessToken, instituteId, memberId, input.role_id);

  const revokeMemberRole = (
    accessToken: string,
    instituteId: string,
    memberId: string,
    roleId: string,
  ): Promise<MemberAuthorizationResult> =>
    repo.revokeMemberRoleRpc(accessToken, instituteId, memberId, roleId);

  const getMemberBranchAccess = async (
    accessToken: string,
    instituteId: string,
    memberId: string,
  ): Promise<MemberBranchAccessResult> => {
    const result = await repo.getMemberBranchAccess(accessToken, instituteId, memberId);
    if (!result) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
    }
    return result;
  };

  const setMemberBranchAccess = async (
    accessToken: string,
    instituteId: string,
    memberId: string,
    input: SetMemberBranchAccessInput,
  ): Promise<MemberBranchAccessResult> => {
    await repo.setMemberBranchAccessRpc(accessToken, {
      instituteId,
      memberId,
      branchAccessType: input.branch_access_type,
      branchIds: input.branch_ids,
    });

    return getMemberBranchAccess(accessToken, instituteId, memberId);
  };

  const getSelfAuthorization = async (
    accessToken: string,
    context: InstituteContext,
  ): Promise<SelfAuthorizationResult> => {
    const [authz, branchAccess] = await Promise.all([
      getMemberAuthorization(accessToken, context.instituteId, context.memberId),
      getMemberBranchAccess(accessToken, context.instituteId, context.memberId),
    ]);

    return {
      institute_id: context.instituteId,
      member_id: context.memberId,
      is_owner: authz.is_owner,
      roles: authz.roles,
      effective_permissions: authz.effective_permissions,
      permissions: authz.permissions,
      branch_access: {
        branch_access_type: branchAccess.effective_branch_access_type,
        is_all_branches: branchAccess.effective_branch_access_type === 'all',
        branch_ids: branchAccess.authorized_branches.map((b) => b.id),
        branches: branchAccess.authorized_branches,
      },
    };
  };

  return {
    listPermissionsCatalog,
    listRoles,
    getRoleById,
    createCustomRole,
    updateRole,
    setRolePermissions,
    archiveRole,
    getMemberAuthorization,
    setMemberRoles,
    assignMemberRole,
    revokeMemberRole,
    getMemberBranchAccess,
    setMemberBranchAccess,
    getSelfAuthorization,
  };
};

export type InstituteRbacService = ReturnType<typeof createInstituteRbacService>;
export const instituteRbacService = createInstituteRbacService();
