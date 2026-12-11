import type { BranchSummary } from '../../../shared/express.d.js';
import type { BranchAccessType, InstituteRole, MemberStatus } from '../institutes.types.js';

export interface InstitutePermission {
  id: string;
  key: string;
  module: string;
  description: string | null;
}

export interface GroupedPermissionModule {
  module: string;
  permissions: InstitutePermission[];
}

export interface PermissionsCatalogResult {
  modules: GroupedPermissionModule[];
  permissions: InstitutePermission[];
}

export interface InstituteRoleWithPermissions extends InstituteRole {
  permissions: InstitutePermission[];
}

export interface MemberAuthorizationResult {
  institute_id: string;
  member_id: string;
  member_status: MemberStatus;
  is_owner: boolean;
  branch_access_type: BranchAccessType;
  roles: InstituteRoleWithPermissions[];
  effective_permissions: string[];
  permissions: InstitutePermission[];
}

export interface MemberBranchAccessResult {
  institute_id: string;
  member_id: string;
  is_owner: boolean;
  branch_access_type: BranchAccessType;
  effective_branch_access_type: BranchAccessType;
  assigned_branch_ids: string[];
  authorized_branches: BranchSummary[];
}

export interface SelfAuthorizationResult {
  institute_id: string;
  member_id: string;
  is_owner: boolean;
  roles: InstituteRoleWithPermissions[];
  effective_permissions: string[];
  permissions: InstitutePermission[];
  branch_access: {
    branch_access_type: BranchAccessType;
    is_all_branches: boolean;
    branch_ids: string[];
    branches: BranchSummary[];
  };
}
