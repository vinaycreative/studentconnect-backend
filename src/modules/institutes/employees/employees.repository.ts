import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import type { EmployeeStatus, EmploymentType, ProfessorStatus } from '../institutes.types.js';
import {
  fetchStaffMemberSummaries,
  findMemberIdsForBranch,
  mapStaffPgError,
  sanitizeSearch,
  searchInstituteMemberIds,
} from '../staff-member.helper.js';
import type {
  CreateEmployeeInput,
  ListEmployeesQuery,
  UpdateEmployeeInput,
} from './employees.schema.js';
import type { InstituteEmployeeDetail, LinkedProfessorSummary } from './employees.types.js';

type EmployeeRow = Database['public']['Tables']['institute_employees']['Row'];

const EMPLOYEE_FIELDS =
  'id, institute_id, member_id, employee_code, designation, employment_type, joining_date, leaving_date, status, created_at, updated_at';

const hydrateEmployeeDetails = async (
  accessToken: string,
  instituteId: string,
  rows: EmployeeRow[],
): Promise<InstituteEmployeeDetail[]> => {
  if (rows.length === 0) return [];

  const memberIds = [...new Set(rows.map((r) => r.member_id))];
  const [memberMap, profResult] = await Promise.all([
    fetchStaffMemberSummaries(accessToken, instituteId, memberIds),
    userDb(accessToken)
      .from('institute_professors')
      .select('id, member_id, professor_code, qualifications, teaching_experience_months, status')
      .eq('institute_id', instituteId)
      .in('member_id', memberIds),
  ]);

  if (profResult.error) throw profResult.error;

  const profByMember = new Map<string, LinkedProfessorSummary>();
  for (const row of profResult.data ?? []) {
    profByMember.set(row.member_id, {
      id: row.id,
      professor_code: row.professor_code,
      qualifications: row.qualifications,
      teaching_experience_months: row.teaching_experience_months,
      status: row.status as ProfessorStatus,
    });
  }

  return rows.map((row) => {
    const member = memberMap.get(row.member_id);
    if (!member) {
      throw new Error(`Missing hydrated member ${row.member_id} for employee ${row.id}`);
    }
    return {
      ...row,
      employment_type: row.employment_type as EmploymentType,
      status: row.status as EmployeeStatus,
      member,
      professor_profile: profByMember.get(row.member_id) ?? null,
    };
  });
};

export const listEmployees = async (
  accessToken: string,
  instituteId: string,
  filters: ListEmployeesQuery,
): Promise<{ employees: InstituteEmployeeDetail[]; total: number }> => {
  const db = userDb(accessToken);

  let branchMemberIds: string[] | null = null;
  if (filters.branch_id) {
    branchMemberIds = await findMemberIdsForBranch(accessToken, instituteId, filters.branch_id);
    if (branchMemberIds.length === 0) {
      return { employees: [], total: 0 };
    }
  }

  let professorMemberIds: string[] | null = null;
  if (filters.is_professor !== undefined) {
    const { data: profRows, error: profErr } = await db
      .from('institute_professors')
      .select('member_id')
      .eq('institute_id', instituteId);

    if (profErr) throw profErr;
    professorMemberIds = (profRows ?? []).map((p) => p.member_id);

    if (filters.is_professor && professorMemberIds.length === 0) {
      return { employees: [], total: 0 };
    }
  }

  let searchMemberIds: string[] = [];
  let safeSearch = '';
  if (filters.search) {
    safeSearch = sanitizeSearch(filters.search);
    if (safeSearch.length > 0) {
      searchMemberIds = await searchInstituteMemberIds(accessToken, instituteId, filters.search);
    }
  }

  let query = db
    .from('institute_employees')
    .select(EMPLOYEE_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .order('employee_code', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.employment_type) {
    query = query.eq('employment_type', filters.employment_type);
  }

  if (filters.member_id) {
    query = query.eq('member_id', filters.member_id);
  }

  if (filters.joining_date_from) {
    query = query.gte('joining_date', filters.joining_date_from);
  }

  if (filters.joining_date_to) {
    query = query.lte('joining_date', filters.joining_date_to);
  }

  if (branchMemberIds !== null) {
    query = query.in('member_id', branchMemberIds);
  }

  if (professorMemberIds !== null) {
    if (filters.is_professor === true) {
      query = query.in('member_id', professorMemberIds);
    } else if (filters.is_professor === false && professorMemberIds.length > 0) {
      query = query.not('member_id', 'in', `(${professorMemberIds.join(',')})`);
    }
  }

  if (safeSearch.length > 0) {
    const orParts = [
      `employee_code.ilike."%${safeSearch}%"`,
      `designation.ilike."%${safeSearch}%"`,
    ];
    if (searchMemberIds.length > 0) {
      orParts.push(`member_id.in.(${searchMemberIds.join(',')})`);
    }
    query = query.or(orParts.join(','));
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as EmployeeRow[];
  const employees = await hydrateEmployeeDetails(accessToken, instituteId, rows);
  return {
    employees,
    total: count ?? employees.length,
  };
};

export const findEmployeeById = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
): Promise<InstituteEmployeeDetail | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_employees')
    .select(EMPLOYEE_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', employeeId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [hydrated] = await hydrateEmployeeDetails(accessToken, instituteId, [data as EmployeeRow]);
  return hydrated ?? null;
};

export const createEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateEmployeeInput,
): Promise<InstituteEmployeeDetail> => {
  const m = input.member;
  const { data, error } = await userDb(accessToken).rpc('create_institute_employee', {
    p_institute_id: instituteId,
    p_designation: input.designation,
    p_employment_type: input.employment_type,
    p_joining_date: input.joining_date ?? undefined,
    p_leaving_date: input.leaving_date ?? undefined,
    p_member_id: input.member_id ?? undefined,
    p_first_name: m?.first_name ?? undefined,
    p_last_name: m?.last_name ?? undefined,
    p_email: m?.email ?? undefined,
    p_phone: m?.phone ?? undefined,
    p_avatar_url: m?.avatar_url ?? undefined,
    p_date_of_birth: m?.date_of_birth ?? undefined,
    p_gender: m?.gender ?? undefined,
    p_address: m?.address ?? undefined,
    p_notification_preferences: (m?.notification_preferences ?? {}) as Json,
    p_branch_access_type: m?.branch_access_type ?? undefined,
    p_branch_ids: m?.branch_ids ?? undefined,
    p_role_ids: m?.role_ids ?? undefined,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

export const updateEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
  input: UpdateEmployeeInput,
): Promise<InstituteEmployeeDetail> => {
  const { data, error } = await userDb(accessToken).rpc('update_institute_employee', {
    p_institute_id: instituteId,
    p_employee_id: employeeId,
    p_designation: input.designation ?? undefined,
    p_employment_type: input.employment_type ?? undefined,
    p_joining_date: input.joining_date ?? undefined,
    p_set_joining_date: input.joining_date !== undefined,
    p_leaving_date: input.leaving_date ?? undefined,
    p_set_leaving_date: input.leaving_date !== undefined,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

export const deactivateEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
): Promise<InstituteEmployeeDetail> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_institute_employee', {
    p_institute_id: instituteId,
    p_employee_id: employeeId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

export const reactivateEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
): Promise<InstituteEmployeeDetail> => {
  const { data, error } = await userDb(accessToken).rpc('reactivate_institute_employee', {
    p_institute_id: instituteId,
    p_employee_id: employeeId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

export const terminateEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
  leavingDate?: string,
): Promise<InstituteEmployeeDetail> => {
  const { data, error } = await userDb(accessToken).rpc('terminate_institute_employee', {
    p_institute_id: instituteId,
    p_employee_id: employeeId,
    p_leaving_date: leavingDate ?? undefined,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

export const archiveEmployeeRpc = async (
  accessToken: string,
  instituteId: string,
  employeeId: string,
): Promise<InstituteEmployeeDetail> => {
  const { data, error } = await userDb(accessToken).rpc('archive_institute_employee', {
    p_institute_id: instituteId,
    p_employee_id: employeeId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteEmployeeDetail;
};

