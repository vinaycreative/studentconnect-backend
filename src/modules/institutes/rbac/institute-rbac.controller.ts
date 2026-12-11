import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { resolveRequestInstituteRbac } from '../../../middleware/institute-rbac.middleware.js';
import {
  assignMemberRoleSchema,
  createInstituteRoleSchema,
  listRolesQuerySchema,
  rbacInstituteParamsSchema,
  rbacMemberParamsSchema,
  rbacMemberRoleParamsSchema,
  rbacRoleParamsSchema,
  setMemberBranchAccessSchema,
  setMemberRolesSchema,
  setRolePermissionsSchema,
  updateInstituteRoleSchema,
} from './institute-rbac.schema.js';
import {
  type InstituteRbacService,
  instituteRbacService,
} from './institute-rbac.service.js';

const requireAuthAndContext = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!req.instituteContext) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }
  return {
    auth: req.instituteAuth,
    context: req.instituteContext,
  };
};

const assertSelfOrPermission = async (
  req: Request,
  targetMemberId: string,
  allowedPermissions: readonly string[],
): Promise<void> => {
  const { context } = requireAuthAndContext(req);
  if (context.isOwner || context.memberId === targetMemberId) {
    return;
  }

  const rbac = await resolveRequestInstituteRbac(req);
  const held = new Set(rbac.permissions);
  if (!allowedPermissions.some((key) => held.has(key))) {
    throw new AppError(
      403,
      'PERMISSION_DENIED',
      'You do not have permission to view this member authorization',
    );
  }
};

export const createInstituteRbacController = (
  service: InstituteRbacService = instituteRbacService,
) => ({
  listPermissions: async (req: Request, res: Response): Promise<void> => {
    const { auth } = requireAuthAndContext(req);
    rbacInstituteParamsSchema.parse(req.params);
    const data = await service.listPermissionsCatalog(auth.accessToken);
    res.status(200).json({ data });
  },

  listRoles: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    rbacInstituteParamsSchema.parse(req.params);
    const { status } = listRolesQuerySchema.parse(req.query);
    const roles = await service.listRoles(auth.accessToken, context.instituteId, status);
    res.status(200).json({ data: { roles } });
  },

  getRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { roleId } = rbacRoleParamsSchema.parse(req.params);
    const role = await service.getRoleById(auth.accessToken, context.instituteId, roleId);
    res.status(200).json({ data: { role } });
  },

  createRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    rbacInstituteParamsSchema.parse(req.params);
    const input = createInstituteRoleSchema.parse(req.body ?? {});
    const role = await service.createCustomRole(auth.accessToken, context.instituteId, input);
    res.status(201).json({ data: { role } });
  },

  updateRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { roleId } = rbacRoleParamsSchema.parse(req.params);
    const input = updateInstituteRoleSchema.parse(req.body ?? {});
    const role = await service.updateRole(auth.accessToken, context.instituteId, roleId, input);
    res.status(200).json({ data: { role } });
  },

  setRolePermissions: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { roleId } = rbacRoleParamsSchema.parse(req.params);
    const input = setRolePermissionsSchema.parse(req.body ?? {});
    const role = await service.setRolePermissions(
      auth.accessToken,
      context.instituteId,
      roleId,
      input,
    );
    res.status(200).json({ data: { role } });
  },

  archiveRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { roleId } = rbacRoleParamsSchema.parse(req.params);
    const role = await service.archiveRole(auth.accessToken, context.instituteId, roleId);
    res.status(200).json({ data: { role } });
  },

  getMyAuthorization: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    rbacInstituteParamsSchema.parse(req.params);
    const data = await service.getSelfAuthorization(auth.accessToken, context);
    res.status(200).json({ data });
  },

  getMemberRoles: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    await assertSelfOrPermission(req, memberId, ['roles.manage', 'members.manage', 'members.read']);
    const authz = await service.getMemberAuthorization(
      auth.accessToken,
      context.instituteId,
      memberId,
    );
    res.status(200).json({
      data: {
        institute_id: authz.institute_id,
        member_id: authz.member_id,
        member_status: authz.member_status,
        is_owner: authz.is_owner,
        roles: authz.roles,
      },
    });
  },

  setMemberRoles: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    const input = setMemberRolesSchema.parse(req.body ?? {});
    const data = await service.setMemberRoles(
      auth.accessToken,
      context.instituteId,
      memberId,
      input,
    );
    res.status(200).json({ data });
  },

  assignMemberRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    const input = assignMemberRoleSchema.parse(req.body ?? {});
    const data = await service.assignMemberRole(
      auth.accessToken,
      context.instituteId,
      memberId,
      input,
    );
    res.status(200).json({ data });
  },

  revokeMemberRole: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId, roleId } = rbacMemberRoleParamsSchema.parse(req.params);
    const data = await service.revokeMemberRole(
      auth.accessToken,
      context.instituteId,
      memberId,
      roleId,
    );
    res.status(200).json({ data });
  },

  getMemberEffectivePermissions: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    await assertSelfOrPermission(req, memberId, ['roles.manage', 'members.manage', 'members.read']);
    const data = await service.getMemberAuthorization(
      auth.accessToken,
      context.instituteId,
      memberId,
    );
    res.status(200).json({ data });
  },

  getMemberBranchAccess: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    await assertSelfOrPermission(req, memberId, [
      'members.read',
      'members.manage',
      'branches.manage',
      'roles.manage',
    ]);
    const data = await service.getMemberBranchAccess(
      auth.accessToken,
      context.instituteId,
      memberId,
    );
    res.status(200).json({ data });
  },

  setMemberBranchAccess: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = rbacMemberParamsSchema.parse(req.params);
    const input = setMemberBranchAccessSchema.parse(req.body ?? {});
    const data = await service.setMemberBranchAccess(
      auth.accessToken,
      context.instituteId,
      memberId,
      input,
    );
    res.status(200).json({ data });
  },
});
