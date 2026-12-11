import { z } from 'zod';

export const rbacInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const rbacRoleParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  roleId: z.uuid('Invalid role ID'),
});

export const rbacMemberParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  memberId: z.uuid('Invalid member ID'),
});

export const rbacMemberRoleParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  memberId: z.uuid('Invalid member ID'),
  roleId: z.uuid('Invalid role ID'),
});

export const listRolesQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'archived']).optional(),
});

export const createInstituteRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80),
    description: z.string().trim().max(500).nullable().optional(),
    permission_ids: z.array(z.uuid('Invalid permission ID')).default([]),
  })
  .strict();

export const updateInstituteRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
    permission_ids: z.array(z.uuid('Invalid permission ID')).optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.name !== undefined ||
      d.description !== undefined ||
      d.status !== undefined ||
      d.permission_ids !== undefined,
    { message: 'At least one field must be provided' },
  );

export const setRolePermissionsSchema = z
  .object({
    permission_ids: z.array(z.uuid('Invalid permission ID')),
  })
  .strict();

export const setMemberRolesSchema = z
  .object({
    role_ids: z.array(z.uuid('Invalid role ID')),
  })
  .strict();

export const assignMemberRoleSchema = z
  .object({
    role_id: z.uuid('Invalid role ID'),
  })
  .strict();

export const setMemberBranchAccessSchema = z
  .object({
    branch_access_type: z.enum(['all', 'selected']),
    branch_ids: z.array(z.uuid('Invalid branch ID')).default([]),
  })
  .strict()
  .refine((d) => d.branch_access_type !== 'all' || d.branch_ids.length === 0, {
    message: 'branch_ids must be empty when branch_access_type is all',
  });

export type ListRolesQuery = z.infer<typeof listRolesQuerySchema>;
export type CreateInstituteRoleInput = z.infer<typeof createInstituteRoleSchema>;
export type UpdateInstituteRoleInput = z.infer<typeof updateInstituteRoleSchema>;
export type SetRolePermissionsInput = z.infer<typeof setRolePermissionsSchema>;
export type SetMemberRolesInput = z.infer<typeof setMemberRolesSchema>;
export type AssignMemberRoleInput = z.infer<typeof assignMemberRoleSchema>;
export type SetMemberBranchAccessInput = z.infer<typeof setMemberBranchAccessSchema>;
