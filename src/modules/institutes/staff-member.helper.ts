import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import type { Database } from '../../types/supabase.js';
import type { BranchAccessType, MemberStatus, RoleStatus } from './institutes.types.js';
import type { InstituteMemberRoleSummary } from './members/members.types.js';

type MemberRow = Database['public']['Tables']['institute_members']['Row'];

const STAFF_MEMBER_FIELDS =
  'id, institute_id, auth_id, first_name, last_name, email, phone, avatar_url, date_of_birth, gender, address, branch_access_type, status';

export interface StaffMemberSummary {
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
  status: MemberStatus;
  is_owner: boolean;
  has_crm_access: boolean;
  roles: InstituteMemberRoleSummary[];
  assigned_branch_ids: string[];
}

export const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

export const sanitizeSearch = (raw: string): string =>
  raw
    .replace(/[%_\\]/g, (ch) => `\\${ch}`)
    .replace(/[(),."]/g, ' ')
    .trim();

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

export const findMemberIdsForBranch = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<string[]> => {
  const db = userDb(accessToken);

  const { data: branchMembers, error: bmErr } = await db
    .from('institute_member_branches')
    .select('member_id')
    .eq('institute_id', instituteId)
    .eq('branch_id', branchId);

  if (bmErr) throw bmErr;
  const assignedIds = (branchMembers ?? []).map((r) => r.member_id);

  let memberQuery = db
    .from('institute_members')
    .select('id')
    .eq('institute_id', instituteId);

  if (assignedIds.length === 0) {
    memberQuery = memberQuery.eq('branch_access_type', 'all');
  } else {
    memberQuery = memberQuery.or(`branch_access_type.eq.all,id.in.(${assignedIds.join(',')})`);
  }

  const { data: members, error: mErr } = await memberQuery;
  if (mErr) throw mErr;
  return (members ?? []).map((m) => m.id);
};

export const searchInstituteMemberIds = async (
  accessToken: string,
  instituteId: string,
  searchTerm: string,
): Promise<string[]> => {
  const safe = sanitizeSearch(searchTerm);
  if (safe.length === 0) return [];

  const { data, error } = await userDb(accessToken)
    .from('institute_members')
    .select('id')
    .eq('institute_id', instituteId)
    .or(
      `first_name.ilike."%${safe}%",last_name.ilike."%${safe}%",email.ilike."%${safe}%",phone.ilike."%${safe}%"`,
    );

  if (error) throw error;
  return (data ?? []).map((m) => m.id);
};

export const fetchStaffMemberSummaries = async (
  accessToken: string,
  instituteId: string,
  memberIds: string[],
): Promise<Map<string, StaffMemberSummary>> => {
  const uniqueIds = [...new Set(memberIds)];
  const map = new Map<string, StaffMemberSummary>();
  if (uniqueIds.length === 0) return map;

  const db = userDb(accessToken);

  const [
    { data: instRow, error: instErr },
    { data: memberRows, error: membersErr },
    { data: roleRows, error: rolesErr },
    { data: branchRows, error: branchesErr },
  ] = await Promise.all([
    db.from('institutes').select('owner_member_id').eq('id', instituteId).maybeSingle(),
    db
      .from('institute_members')
      .select(STAFF_MEMBER_FIELDS)
      .eq('institute_id', instituteId)
      .in('id', uniqueIds),
    db
      .from('institute_member_roles')
      .select('member_id, institute_roles (id, name, system_key, status)')
      .eq('institute_id', instituteId)
      .in('member_id', uniqueIds),
    db
      .from('institute_member_branches')
      .select('member_id, branch_id')
      .eq('institute_id', instituteId)
      .in('member_id', uniqueIds),
  ]);

  if (instErr) throw instErr;
  if (membersErr) throw membersErr;
  if (rolesErr) throw rolesErr;
  if (branchesErr) throw branchesErr;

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

  for (const row of (memberRows ?? []) as Pick<
    MemberRow,
    | 'id'
    | 'institute_id'
    | 'auth_id'
    | 'first_name'
    | 'last_name'
    | 'email'
    | 'phone'
    | 'avatar_url'
    | 'date_of_birth'
    | 'gender'
    | 'address'
    | 'branch_access_type'
    | 'status'
  >[]) {
    map.set(row.id, {
      ...row,
      branch_access_type: row.branch_access_type as BranchAccessType,
      status: row.status as MemberStatus,
      is_owner: ownerMemberId === row.id,
      has_crm_access: row.auth_id !== null && row.status === 'active',
      roles: (rolesByMember.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      assigned_branch_ids: (branchesByMember.get(row.id) ?? []).sort(),
    });
  }

  return map;
};

export const mapStaffPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  if (error.code === 'P0002') {
    if (msg.includes('EMPLOYEE_NOT_FOUND')) {
      throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Institute employee not found');
    }
    if (msg.includes('PROFESSOR_NOT_FOUND')) {
      throw new AppError(404, 'PROFESSOR_NOT_FOUND', 'Institute professor not found');
    }
    if (msg.includes('INSTITUTE_NOT_FOUND')) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
  }

  if (error.code === '42501') {
    if (msg.includes('OWNER_PROTECTED')) {
      throw new AppError(
        403,
        'OWNER_PROTECTED',
        'Only the institute primary owner can manage the owner profile',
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
        'Cannot access or manage profiles outside your authorized branch scope',
      );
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
        'Your active subscription does not include employees.limit',
      );
    }
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        'Purchased employee limit reached for this institute',
      );
    }
    if (msg.includes('INSTITUTE_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to manage employees and professors',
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
    if (
      msg.includes('EMPLOYEE_PROFILE_EXISTS') ||
      msg.includes('uq_institute_employees_institute_id_member_id')
    ) {
      throw new AppError(
        409,
        'EMPLOYEE_PROFILE_EXISTS',
        'This member already has an employee profile in this institute',
      );
    }
    if (
      msg.includes('PROFESSOR_PROFILE_EXISTS') ||
      msg.includes('uq_institute_professors_institute_id_member_id')
    ) {
      throw new AppError(
        409,
        'PROFESSOR_PROFILE_EXISTS',
        'This member already has a professor profile in this institute',
      );
    }
    if (msg.includes('EMPLOYEE_CODE_ALLOCATION_FAILED') || msg.includes('uq_institute_employees_institute_id_code')) {
      throw new AppError(409, 'EMPLOYEE_CONFLICT', 'Employee code conflict in this institute');
    }
    if (msg.includes('PROFESSOR_CODE_ALLOCATION_FAILED') || msg.includes('uq_institute_professors_institute_id_code')) {
      throw new AppError(409, 'PROFESSOR_CONFLICT', 'Professor code conflict in this institute');
    }
    throw new AppError(409, 'CONFLICT', 'Resource conflict');
  }

  if (error.code === '23514') {
    if (msg.includes('EMPLOYEE_ARCHIVED')) {
      throw new AppError(409, 'EMPLOYEE_ARCHIVED', 'Archived employees cannot be modified or transitioned');
    }
    if (msg.includes('EMPLOYEE_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'EMPLOYEE_ALREADY_ARCHIVED', 'Employee is already archived');
    }
    if (msg.includes('EMPLOYEE_ALREADY_INACTIVE')) {
      throw new AppError(409, 'EMPLOYEE_ALREADY_INACTIVE', 'Employee is already inactive');
    }
    if (msg.includes('EMPLOYEE_ALREADY_ACTIVE')) {
      throw new AppError(409, 'EMPLOYEE_ALREADY_ACTIVE', 'Employee is already active');
    }
    if (msg.includes('EMPLOYEE_ALREADY_TERMINATED')) {
      throw new AppError(409, 'EMPLOYEE_ALREADY_TERMINATED', 'Employee is already terminated');
    }
    if (msg.includes('EMPLOYEE_TERMINATED')) {
      throw new AppError(
        409,
        'EMPLOYEE_TERMINATED',
        'Terminated employees cannot be modified, deactivated, or reactivated',
      );
    }
    if (msg.includes('PROFESSOR_ARCHIVED')) {
      throw new AppError(409, 'PROFESSOR_ARCHIVED', 'Archived professors cannot be modified or reactivated');
    }
    if (msg.includes('PROFESSOR_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'PROFESSOR_ALREADY_ARCHIVED', 'Professor is already archived');
    }
    if (msg.includes('PROFESSOR_ALREADY_INACTIVE')) {
      throw new AppError(409, 'PROFESSOR_ALREADY_INACTIVE', 'Professor is already inactive');
    }
    if (msg.includes('PROFESSOR_ALREADY_ACTIVE')) {
      throw new AppError(409, 'PROFESSOR_ALREADY_ACTIVE', 'Professor is already active');
    }
    if (msg.includes('MEMBER_ARCHIVED')) {
      throw new AppError(409, 'MEMBER_ARCHIVED', 'Archived members cannot receive or reactivate profiles');
    }
    if (msg.includes('MEMBER_NOT_ACTIVE')) {
      throw new AppError(409, 'MEMBER_NOT_ACTIVE', 'Member must be active for this operation');
    }
    if (msg.includes('chk_institute_employees_dates_valid')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'leaving_date cannot precede joining_date');
    }
    if (msg.includes('chk_institute_professors_experience_nonnegative')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'teaching_experience_months must be nonnegative');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid lifecycle state transition');
  }

  if (error.code === '22023' || error.code === '22P02') {
    if (msg.includes('INVALID_EMPLOYMENT_DATES')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'leaving_date cannot precede joining_date');
    }
    if (msg.includes('INVALID_TEACHING_EXPERIENCE')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'teaching_experience_months must be nonnegative');
    }
    if (msg.includes('INVALID_DESIGNATION')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'designation cannot be empty');
    }
    if (msg.includes('INVALID_EMPLOYMENT_TYPE')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid employment_type');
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
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input');
  }

  throw error;
};

