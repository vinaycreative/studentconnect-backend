import type { AuthAccount, AuthSession } from '../../auth/institute/index.js';
import type {
  BranchAccessType,
  Institute,
  InstituteMember,
  RoleStatus,
} from '../institutes.types.js';

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface InstituteMemberRoleSummary {
  id: string;
  name: string;
  system_key: string | null;
  status: RoleStatus;
}

export interface InstituteMemberInvitation {
  id: string;
  institute_id: string;
  member_id: string;
  email: string;
  status: InvitationStatus;
  invited_by_member_id: string;
  sent_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_auth_id: string | null;
  revoked_at: string | null;
  revoked_by_member_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstituteMemberDetail extends InstituteMember {
  branch_access_type: BranchAccessType;
  is_owner: boolean;
  has_crm_access: boolean;
  roles: InstituteMemberRoleSummary[];
  assigned_branch_ids: string[];
  latest_invitation: InstituteMemberInvitation | null;
}

export interface PaginatedMembers {
  members: InstituteMemberDetail[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

export interface PaginatedInvitations {
  invitations: InstituteMemberInvitation[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

export interface MemberInvitationNotice {
  invitationId: string;
  instituteId: string;
  instituteName: string;
  memberId: string;
  email: string;
  token: string;
  invitationUrl: string;
  expiresAt: string;
  accountExists: boolean;
}

export type SendMemberInvitationFn = (
  notice: MemberInvitationNotice,
) => Promise<void> | void;

export interface InvitationInspectionResult {
  invitation: {
    id: string;
    institute_id: string;
    institute_name: string;
    member_id: string;
    member_first_name: string;
    member_last_name: string | null;
    email: string;
    status: 'pending';
    expires_at: string;
  };
  account_exists: boolean;
  flow: 'create_account' | 'link_existing_account';
}

export interface AcceptInvitationResult {
  flow: 'create_account' | 'link_existing_account';
  account: AuthAccount;
  institute: Institute;
  member: InstituteMemberDetail;
  invitation: InstituteMemberInvitation;
  access_token?: string;
  token_type?: 'Bearer';
  expires_in?: number;
  refresh_token?: string;
  session?: AuthSession;
}
