import type { Json } from '../../types/supabase.js';
import type { AuthAccount, AuthSession, TrialActivationSummary } from '../auth/institute/index.js';

export type InstituteStatus = 'pending' | 'active' | 'suspended' | 'deactivated';
export type MemberStatus = 'active' | 'inactive' | 'archived';
export type BranchAccessType = 'all' | 'selected';
export type BranchStatus = 'active' | 'inactive' | 'archived';
export type RoleStatus = 'active' | 'inactive' | 'archived';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'temporary';
export type EmployeeStatus = 'active' | 'inactive' | 'terminated' | 'archived';
export type ProfessorStatus = 'active' | 'inactive' | 'archived';

export interface WorkspaceState {
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  crm_dashboard_access: boolean;
  business_operations_enabled: boolean;
}

export interface Institute {
  id: string;
  owner_member_id: string;
  code: string;
  slug: string;
  name: string;
  legal_name: string | null;
  description: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country_code: string;
  timezone: string;
  currency: string;
  branding: Json;
  settings: Json;
  status: InstituteStatus;
  created_at: string;
  updated_at: string;
}

export interface InstituteMember {
  id: string;
  institute_id: string;
  auth_id: string | null;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  date_of_birth: string | null;
  gender: string | null;
  address: string | null;
  branch_access_type: BranchAccessType;
  notification_preferences: Json;
  status: MemberStatus;
  created_at: string;
  updated_at: string;
}

export interface InstituteBranch {
  id: string;
  institute_id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  is_default: boolean;
  status: BranchStatus;
  created_at: string;
  updated_at: string;
}

export interface InstituteRole {
  id: string;
  institute_id: string;
  name: string;
  description: string | null;
  system_key: string | null;
  status: RoleStatus;
  created_at: string;
  updated_at: string;
}

export interface InstituteEmployee {
  id: string;
  institute_id: string;
  member_id: string;
  employee_code: string;
  designation: string;
  employment_type: EmploymentType;
  joining_date: string | null;
  leaving_date: string | null;
  status: EmployeeStatus;
  created_at: string;
  updated_at: string;
}

export interface InstituteProfessor {
  id: string;
  institute_id: string;
  member_id: string;
  professor_code: string;
  qualifications: string | null;
  teaching_experience_months: number | null;
  bio: string | null;
  status: ProfessorStatus;
  created_at: string;
  updated_at: string;
}

export interface MembershipSummary {
  id: string;
  first_name: string;
  last_name: string | null;
  branch_access_type: BranchAccessType;
  status: MemberStatus;
  is_owner: boolean;
}

export interface InstituteWithMembership extends Institute {
  membership: MembershipSummary | null;
  workspace_state: WorkspaceState;
}

export interface ActivateInstituteResult {
  account: AuthAccount;
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  session: AuthSession;
  trial?: TrialActivationSummary | null;
  setup_required: boolean;
  institutes: InstituteWithMembership[];
}

export interface PaginatedInstitutes {
  institutes: InstituteWithMembership[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

export interface RegisterInstituteResult {
  account: AuthAccount;
  institute: Institute;
  owner_membership: InstituteMember;
  default_branch: InstituteBranch;
  roles: InstituteRole[];
  workspace_state: WorkspaceState;
  activation_required: true;
}

export interface OnboardingStatusResult {
  account: AuthAccount;
  setup_required: boolean;
  onboarding_completed: boolean;
  pending_institute: InstituteWithMembership | null;
  can_create_additional_institute: boolean;
  workspace_count: number;
  workspaces: InstituteWithMembership[];
}

export interface SetupInstituteResult {
  institute: InstituteWithMembership;
  workspace_state: WorkspaceState;
}

export interface AdditionalInstituteResult {
  institute: Institute;
  owner_membership: InstituteMember;
  default_branch: InstituteBranch;
  roles: InstituteRole[];
  workspace_state: WorkspaceState;
}

export type WorkspaceEntitlementChecker = (
  authId: string,
  currentWorkspaceCount: number,
) => Promise<boolean> | boolean;
