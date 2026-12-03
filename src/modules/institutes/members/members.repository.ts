import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database, Json } from '../../../types/supabase.js';
import type { AuthAccount } from '../../auth/institute/index.js';
import type {
  BranchAccessType,
  Institute,
  MemberStatus,
  RoleStatus,
} from '../institutes.types.js';
import type {
  CreateMemberInput,
  ListInvitationsQuery,
  ListMembersQuery,
  UpdateMemberInput,
} from './members.schema.js';
import type {
  InstituteMemberDetail,
  InstituteMemberInvitation,
  InstituteMemberRoleSummary,
  InvitationInspectionResult,
  InvitationStatus,
} from './members.types.js';

type MemberRow = Database['public']['Tables']['institute_members']['Row'];
type InvitationRow = Omit<
  Database['public']['Tables']['institute_member_invitations']['Row'],
  'token_hash'
>;

const MEMBER_FIELDS =
  'id, institute_id, auth_id, first_name, last_name, email, phone, avatar_url, date_of_birth, gender, address, branch_access_type, notification_preferences, status, created_at, updated_at';

const INVITATION_FIELDS =
  'id, institute_id, member_id, email, status, invited_by_member_id, sent_at, expires_at, accepted_at, accepted_auth_id, revoked_at, revoked_by_member_id, created_at, updated_at';

const sanitizeSearch = (raw: string): string =>
  raw
    .replace(/[%_\\]/g, (ch) => `\\${ch}`)
    .replace(/[(),."]/g, ' ')
    .trim();

const normalizeInvitationStatus = (
  status: string,
  expiresAt: string,
): InvitationStatus => {
  if (status === 'pending' && new Date(expiresAt).getTime() <= Date.now()) {
    return 'expired';
  }
  return status as InvitationStatus;
};

const toInvitation = (row: InvitationRow): InstituteMemberInvitation => ({
  id: row.id,
  institute_id: row.institute_id,
  member_id: row.member_id,
  email: row.email,
  status: normalizeInvitationStatus(row.status, row.expires_at),
  invited_by_member_id: row.invited_by_member_id,
  sent_at: row.sent_at,
  expires_at: row.expires_at,
  accepted_at: row.accepted_at,
  accepted_auth_id: row.accepted_auth_id,
  revoked_at: row.revoked_at,
  revoked_by_member_id: row.revoked_by_member_id,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const mapMemberPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  if (error.code === 'P0002') {
    if (msg.includes('INVITATION_NOT_FOUND')) {
      throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation not found in this institute');
    }
    if (msg.includes('INVALID_INVITATION_TOKEN')) {
      throw new AppError(400, 'INVALID_INVITATION_TOKEN', 'Invalid or already used invitation link');
    }
    if (msg.includes('INSTITUTE_NOT_FOUND')) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
  }

  if (error.code === '42901') {
    throw new AppError(
      429,
      'INVITATION_RESEND_COOLDOWN',
      'Please wait before resending this invitation',
    );
  }

  if (error.code === '42501') {
    if (msg.includes('OWNER_BRANCH_ACCESS_PROTECTED')) {
      throw new AppError(
        403,
        'OWNER_BRANCH_ACCESS_PROTECTED',
        'Institute owner must retain all-branch access',
      );
    }
    if (msg.includes('OWNER_PROTECTED')) {
      throw new AppError(
        403,
        'OWNER_PROTECTED',
        'Primary owner membership cannot be modified by non-owners, deactivated, or archived',
      );
    }
    if (msg.includes('PRIVILEGE_ESCALATION')) {
      throw new AppError(
        403,
        'PRIVILEGE_ESCALATION',
        'Cannot assign or manage roles beyond your own authority',
      );
    }
    if (msg.includes('BRANCH_ACCESS_DENIED') || msg.includes('BRANCH_ACCESS_ESCALATION')) {
      throw new AppError(
        403,
        'BRANCH_ACCESS_DENIED',
        'Cannot access or delegate members outside your authorized branch scope',
      );
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }
    if (msg.includes('INSTITUTE_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to manage members or invitations',
      );
    }
    if (msg.includes('ACCOUNT_DISABLED')) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is disabled');
    }
    if (msg.includes('INVITATION_EMAIL_MISMATCH')) {
      throw new AppError(
        403,
        'INVITATION_EMAIL_MISMATCH',
        'Authenticated account email does not match the invitation email',
      );
    }
    if (msg.includes('IDENTIFIER_NOT_VERIFIED')) {
      throw new AppError(
        403,
        'IDENTIFIER_NOT_VERIFIED',
        'Verified email on your authentication account is required',
      );
    }
    throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to perform this operation');
  }

  if (error.code === '23503') {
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

  if (error.code === '23505') {
    if (msg.includes('MEMBER_ALREADY_LINKED')) {
      throw new AppError(
        409,
        'MEMBER_ALREADY_LINKED',
        'Member already has a linked authentication account',
      );
    }
    if (msg.includes('AUTH_ALREADY_MEMBER')) {
      throw new AppError(
        409,
        'AUTH_ALREADY_MEMBER',
        'This authentication account is already a member of this institute',
      );
    }
    if (msg.includes('ACCOUNT_EXISTS_LOGIN_REQUIRED')) {
      throw new AppError(
        409,
        'ACCOUNT_EXISTS_LOGIN_REQUIRED',
        'An account with this email already exists; sign in with your existing password to accept this invitation',
      );
    }
    if (msg.includes('INVITATION_ALREADY_PENDING')) {
      throw new AppError(
        409,
        'INVITATION_ALREADY_PENDING',
        'An active invitation is already pending for this member or email',
      );
    }
    throw new AppError(409, 'CONFLICT', 'Resource conflict');
  }

  if (error.code === '23514') {
    if (msg.includes('INVITATION_EXPIRED')) {
      throw new AppError(400, 'INVITATION_EXPIRED', 'Invitation link has expired');
    }
    if (msg.includes('INVITATION_NO_LONGER_ELIGIBLE')) {
      throw new AppError(
        409,
        'INVITATION_NO_LONGER_ELIGIBLE',
        'Member is no longer eligible to accept this invitation',
      );
    }
    if (msg.includes('INVITATION_ALREADY_ACCEPTED')) {
      throw new AppError(409, 'INVITATION_ALREADY_ACCEPTED', 'Invitation has already been accepted');
    }
    if (msg.includes('INVITATION_ALREADY_REVOKED') || msg.includes('INVITATION_REVOKED')) {
      throw new AppError(409, 'INVITATION_REVOKED', 'Invitation has been revoked');
    }
    if (msg.includes('MEMBER_ARCHIVED')) {
      throw new AppError(
        409,
        'MEMBER_ARCHIVED',
        'Archived members cannot be modified or reactivated',
      );
    }
    if (msg.includes('MEMBER_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'MEMBER_ALREADY_ARCHIVED', 'Member is already archived');
    }
    if (msg.includes('MEMBER_ALREADY_INACTIVE')) {
      throw new AppError(409, 'MEMBER_ALREADY_INACTIVE', 'Member is already inactive');
    }
    if (msg.includes('MEMBER_ALREADY_ACTIVE')) {
      throw new AppError(409, 'MEMBER_ALREADY_ACTIVE', 'Member is already active');
    }
    if (msg.includes('MEMBER_NOT_ACTIVE') || msg.includes('INACTIVE_MEMBER')) {
      throw new AppError(409, 'MEMBER_NOT_ACTIVE', 'Member must be active for this operation');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid member or invitation state transition');
  }

  if (error.code === '22023' || error.code === '22P02') {
    if (msg.includes('INVITATION_EMAIL_REQUIRED')) {
      throw new AppError(
        400,
        'INVITATION_EMAIL_REQUIRED',
        'An email address is required to send a CRM invitation',
      );
    }
    if (msg.includes('INVALID_DATE_OF_BIRTH')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'date_of_birth cannot be in the future');
    }
    if (msg.includes('INVALID_BRANCH_ASSIGNMENT')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'branch_ids must be empty when branch_access_type is all',
      );
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid member input');
  }

  throw error;
};

const hydrateMemberDetails = async (
  accessToken: string,
  instituteId: string,
  rows: MemberRow[],
): Promise<InstituteMemberDetail[]> => {
  if (rows.length === 0) return [];

  const db = userDb(accessToken);
  const memberIds = rows.map((r) => r.id);

  const [
    { data: instRow, error: instErr },
    { data: roleRows, error: rolesErr },
    { data: branchRows, error: branchesErr },
    { data: invRows, error: invErr },
  ] = await Promise.all([
    db.from('institutes').select('owner_member_id').eq('id', instituteId).maybeSingle(),
    db
      .from('institute_member_roles')
      .select('member_id, institute_roles (id, name, system_key, status)')
      .eq('institute_id', instituteId)
      .in('member_id', memberIds),
    db
      .from('institute_member_branches')
      .select('member_id, branch_id')
      .eq('institute_id', instituteId)
      .in('member_id', memberIds),
    db
      .from('institute_member_invitations')
      .select(INVITATION_FIELDS)
      .eq('institute_id', instituteId)
      .in('member_id', memberIds)
      .order('created_at', { ascending: false }),
  ]);

  if (instErr) throw instErr;
  if (rolesErr) throw rolesErr;
  if (branchesErr) throw branchesErr;
  if (invErr) throw invErr;

  const ownerMemberId = instRow?.owner_member_id ?? null;

  const rolesByMember = new Map<string, InstituteMemberRoleSummary[]>();
  for (const row of (roleRows ?? []) as unknown as Array<{
    member_id: string;
    institute_roles: { id: string; name: string; system_key: string | null; status: string } | null;
  }>) {
    if (!row.institute_roles) continue;
    const list = rolesByMember.get(row.member_id) ?? [];
    list.push({
      id: row.institute_roles.id,
      name: row.institute_roles.name,
      system_key: row.institute_roles.system_key,
      status: row.institute_roles.status as RoleStatus,
    });
    rolesByMember.set(row.member_id, list);
  }

  const branchesByMember = new Map<string, string[]>();
  for (const row of branchRows ?? []) {
    const list = branchesByMember.get(row.member_id) ?? [];
    list.push(row.branch_id);
    branchesByMember.set(row.member_id, list);
  }

  const latestInvByMember = new Map<string, InstituteMemberInvitation>();
  for (const row of (invRows ?? []) as InvitationRow[]) {
    if (!latestInvByMember.has(row.member_id)) {
      latestInvByMember.set(row.member_id, toInvitation(row));
    }
  }

  return rows.map((row) => ({
    ...row,
    branch_access_type: row.branch_access_type as BranchAccessType,
    status: row.status as MemberStatus,
    is_owner: ownerMemberId === row.id,
    has_crm_access: row.auth_id !== null && row.status === 'active',
    roles: (rolesByMember.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
    assigned_branch_ids: (branchesByMember.get(row.id) ?? []).sort(),
    latest_invitation: latestInvByMember.get(row.id) ?? null,
  }));
};

export const assertBranchVisibleToActor = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<boolean> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_branches')
    .select('id')
    .eq('institute_id', instituteId)
    .eq('id', branchId)
    .maybeSingle();

  if (error) throw error;
  return data !== null;
};

export const listMembers = async (
  accessToken: string,
  instituteId: string,
  filters: ListMembersQuery,
): Promise<{ members: InstituteMemberDetail[]; total: number }> => {
  const db = userDb(accessToken);

  let branchFilteredIds: string[] | null = null;
  if (filters.branch_id) {
    const { data: branchMembers, error: bmErr } = await db
      .from('institute_member_branches')
      .select('member_id')
      .eq('institute_id', instituteId)
      .eq('branch_id', filters.branch_id);

    if (bmErr) throw bmErr;
    branchFilteredIds = (branchMembers ?? []).map((r) => r.member_id);
  }

  let roleFilteredIds: string[] | null = null;
  if (filters.role_id) {
    const { data: roleMembers, error: rmErr } = await db
      .from('institute_member_roles')
      .select('member_id')
      .eq('institute_id', instituteId)
      .eq('role_id', filters.role_id);

    if (rmErr) throw rmErr;
    roleFilteredIds = (roleMembers ?? []).map((r) => r.member_id);
    if (roleFilteredIds.length === 0) {
      return { members: [], total: 0 };
    }
  }

  let invIncludeIds: string[] | null = null;
  let invExcludeIds: string[] | null = null;
  if (filters.invitation_status) {
    const { data: invRows, error: invErr } = await db
      .from('institute_member_invitations')
      .select('member_id, status, expires_at, created_at')
      .eq('institute_id', instituteId)
      .order('created_at', { ascending: false });

    if (invErr) throw invErr;

    const latestByMember = new Map<string, InvitationStatus>();
    for (const row of invRows ?? []) {
      if (!latestByMember.has(row.member_id)) {
        latestByMember.set(row.member_id, normalizeInvitationStatus(row.status, row.expires_at));
      }
    }

    if (filters.invitation_status === 'none') {
      invExcludeIds = [...latestByMember.keys()];
    } else {
      invIncludeIds = [...latestByMember.entries()]
        .filter(([, st]) => st === filters.invitation_status)
        .map(([memberId]) => memberId);
      if (invIncludeIds.length === 0) {
        return { members: [], total: 0 };
      }
    }
  }

  let query = db
    .from('institute_members')
    .select(MEMBER_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .order('first_name', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.branch_access_type) {
    query = query.eq('branch_access_type', filters.branch_access_type);
  }

  if (filters.has_auth === true) {
    query = query.not('auth_id', 'is', null);
  } else if (filters.has_auth === false) {
    query = query.is('auth_id', null);
  }

  if (branchFilteredIds !== null) {
    if (branchFilteredIds.length === 0) {
      query = query.eq('branch_access_type', 'all');
    } else {
      query = query.or(`branch_access_type.eq.all,id.in.(${branchFilteredIds.join(',')})`);
    }
  }

  if (roleFilteredIds !== null) {
    query = query.in('id', roleFilteredIds);
  }

  if (invIncludeIds !== null) {
    query = query.in('id', invIncludeIds);
  }

  if (invExcludeIds !== null && invExcludeIds.length > 0) {
    query = query.not('id', 'in', `(${invExcludeIds.join(',')})`);
  }

  if (filters.search) {
    const safe = sanitizeSearch(filters.search);
    if (safe.length > 0) {
      query = query.or(
        `first_name.ilike."%${safe}%",last_name.ilike."%${safe}%",email.ilike."%${safe}%",phone.ilike."%${safe}%"`,
      );
    }
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as MemberRow[];
  const members = await hydrateMemberDetails(accessToken, instituteId, rows);
  return {
    members,
    total: count ?? members.length,
  };
};

export const findMemberById = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<InstituteMemberDetail | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_members')
    .select(MEMBER_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', memberId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [hydrated] = await hydrateMemberDetails(accessToken, instituteId, [data as MemberRow]);
  return hydrated ?? null;
};

export const createMemberRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateMemberInput,
): Promise<InstituteMemberDetail> => {
  const { data, error } = await userDb(accessToken).rpc('create_institute_member', {
    p_institute_id: instituteId,
    p_first_name: input.first_name,
    p_last_name: input.last_name ?? undefined,
    p_email: input.email ?? undefined,
    p_phone: input.phone ?? undefined,
    p_avatar_url: input.avatar_url ?? undefined,
    p_date_of_birth: input.date_of_birth ?? undefined,
    p_gender: input.gender ?? undefined,
    p_address: input.address ?? undefined,
    p_notification_preferences: (input.notification_preferences ?? {}) as Json,
    p_branch_access_type: input.branch_access_type ?? undefined,
    p_branch_ids: input.branch_ids ?? undefined,
    p_role_ids: input.role_ids ?? undefined,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberDetail;
};

export const updateMemberRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
  input: UpdateMemberInput,
): Promise<InstituteMemberDetail> => {
  const setBranches = input.branch_access_type !== undefined || input.branch_ids !== undefined;
  const setRoles = input.role_ids !== undefined;

  const { data, error } = await userDb(accessToken).rpc('update_institute_member', {
    p_institute_id: instituteId,
    p_member_id: memberId,
    p_first_name: input.first_name ?? undefined,
    p_last_name: input.last_name ?? undefined,
    p_set_last_name: input.last_name !== undefined,
    p_email: input.email ?? undefined,
    p_set_email: input.email !== undefined,
    p_phone: input.phone ?? undefined,
    p_set_phone: input.phone !== undefined,
    p_avatar_url: input.avatar_url ?? undefined,
    p_set_avatar_url: input.avatar_url !== undefined,
    p_date_of_birth: input.date_of_birth ?? undefined,
    p_set_date_of_birth: input.date_of_birth !== undefined,
    p_gender: input.gender ?? undefined,
    p_set_gender: input.gender !== undefined,
    p_address: input.address ?? undefined,
    p_set_address: input.address !== undefined,
    p_notification_preferences: (input.notification_preferences ?? undefined) as Json | undefined,
    p_set_notification_preferences: input.notification_preferences !== undefined,
    p_set_branches: setBranches,
    p_branch_access_type: input.branch_access_type ?? undefined,
    p_branch_ids: input.branch_ids ?? [],
    p_set_roles: setRoles,
    p_role_ids: input.role_ids ?? [],
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberDetail;
};

export const deactivateMemberRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<InstituteMemberDetail> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_institute_member', {
    p_institute_id: instituteId,
    p_member_id: memberId,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberDetail;
};

export const reactivateMemberRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<InstituteMemberDetail> => {
  const { data, error } = await userDb(accessToken).rpc('reactivate_institute_member', {
    p_institute_id: instituteId,
    p_member_id: memberId,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberDetail;
};

export const archiveMemberRpc = async (
  accessToken: string,
  instituteId: string,
  memberId: string,
): Promise<InstituteMemberDetail> => {
  const { data, error } = await userDb(accessToken).rpc('archive_institute_member', {
    p_institute_id: instituteId,
    p_member_id: memberId,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberDetail;
};

export const listInvitations = async (
  accessToken: string,
  instituteId: string,
  filters: ListInvitationsQuery,
): Promise<{ invitations: InstituteMemberInvitation[]; total: number }> => {
  const nowIso = new Date().toISOString();
  let query = userDb(accessToken)
    .from('institute_member_invitations')
    .select(INVITATION_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.member_id) {
    query = query.eq('member_id', filters.member_id);
  }

  if (filters.status === 'pending') {
    query = query.eq('status', 'pending').gt('expires_at', nowIso);
  } else if (filters.status === 'expired') {
    query = query.or(`status.eq.expired,and(status.eq.pending,expires_at.lte.${nowIso})`);
  } else if (filters.status) {
    query = query.eq('status', filters.status);
  }

  if (filters.search) {
    const safe = sanitizeSearch(filters.search);
    if (safe.length > 0) {
      query = query.ilike('email', `%${safe}%`);
    }
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as InvitationRow[];
  return {
    invitations: rows.map(toInvitation),
    total: count ?? rows.length,
  };
};

export const createMemberInvitationRpc = async (
  accessToken: string,
  input: {
    instituteId: string;
    memberId: string;
    email?: string;
    tokenHash: string;
    expiresAt: string;
  },
): Promise<{
  invitation: InstituteMemberInvitation;
  institute_name: string;
  account_exists: boolean;
}> => {
  const { data, error } = await userDb(accessToken).rpc('create_institute_member_invitation', {
    p_institute_id: input.instituteId,
    p_member_id: input.memberId,
    p_email: input.email ?? undefined,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as {
    invitation: InstituteMemberInvitation;
    institute_name: string;
    account_exists: boolean;
  };
};

export const resendMemberInvitationRpc = async (
  accessToken: string,
  input: {
    instituteId: string;
    invitationId: string;
    tokenHash: string;
    expiresAt: string;
    cooldownSeconds: number;
  },
): Promise<{
  invitation: InstituteMemberInvitation;
  institute_name: string;
  account_exists: boolean;
}> => {
  const { data, error } = await userDb(accessToken).rpc('resend_institute_member_invitation', {
    p_institute_id: input.instituteId,
    p_invitation_id: input.invitationId,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt,
    p_cooldown_seconds: input.cooldownSeconds,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as {
    invitation: InstituteMemberInvitation;
    institute_name: string;
    account_exists: boolean;
  };
};

export const revokeMemberInvitationRpc = async (
  accessToken: string,
  instituteId: string,
  invitationId: string,
): Promise<InstituteMemberInvitation> => {
  const { data, error } = await userDb(accessToken).rpc('revoke_institute_member_invitation', {
    p_institute_id: instituteId,
    p_invitation_id: invitationId,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InstituteMemberInvitation;
};

export const inspectMemberInvitationRpc = async (
  tokenHash: string,
): Promise<InvitationInspectionResult> => {
  const { data, error } = await adminDb().rpc('inspect_institute_member_invitation', {
    p_token_hash: tokenHash,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as InvitationInspectionResult;
};

export const acceptInvitationNewAccountRpc = async (
  tokenHash: string,
  passwordHash: string,
): Promise<{
  account: AuthAccount;
  institute: Institute;
  member: InstituteMemberDetail;
  invitation: InstituteMemberInvitation;
}> => {
  const { data, error } = await adminDb().rpc('accept_member_invitation_new_account', {
    p_token_hash: tokenHash,
    p_password_hash: passwordHash,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as {
    account: AuthAccount;
    institute: Institute;
    member: InstituteMemberDetail;
    invitation: InstituteMemberInvitation;
  };
};

export const acceptInvitationExistingAccountRpc = async (
  tokenHash: string,
  authId: string,
): Promise<{
  account: AuthAccount;
  institute: Institute;
  member: InstituteMemberDetail;
  invitation: InstituteMemberInvitation;
}> => {
  const { data, error } = await adminDb().rpc('accept_member_invitation_existing_account', {
    p_token_hash: tokenHash,
    p_auth_id: authId,
  });

  if (error) mapMemberPgError(error);
  return data as unknown as {
    account: AuthAccount;
    institute: Institute;
    member: InstituteMemberDetail;
    invitation: InstituteMemberInvitation;
  };
};
