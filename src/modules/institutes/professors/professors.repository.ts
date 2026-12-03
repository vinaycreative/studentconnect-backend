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
  CreateProfessorInput,
  ListProfessorsQuery,
  UpdateProfessorInput,
} from './professors.schema.js';
import type { InstituteProfessorDetail, LinkedEmployeeSummary } from './professors.types.js';

type ProfessorRow = Database['public']['Tables']['institute_professors']['Row'];

const PROFESSOR_FIELDS =
  'id, institute_id, member_id, professor_code, qualifications, teaching_experience_months, bio, status, created_at, updated_at';

const hydrateProfessorDetails = async (
  accessToken: string,
  instituteId: string,
  rows: ProfessorRow[],
): Promise<InstituteProfessorDetail[]> => {
  if (rows.length === 0) return [];

  const memberIds = [...new Set(rows.map((r) => r.member_id))];
  const [memberMap, empResult] = await Promise.all([
    fetchStaffMemberSummaries(accessToken, instituteId, memberIds),
    userDb(accessToken)
      .from('institute_employees')
      .select('id, member_id, employee_code, designation, employment_type, joining_date, leaving_date, status')
      .eq('institute_id', instituteId)
      .in('member_id', memberIds),
  ]);

  if (empResult.error) throw empResult.error;

  const empByMember = new Map<string, LinkedEmployeeSummary>();
  for (const row of empResult.data ?? []) {
    empByMember.set(row.member_id, {
      id: row.id,
      employee_code: row.employee_code,
      designation: row.designation,
      employment_type: row.employment_type as EmploymentType,
      joining_date: row.joining_date,
      leaving_date: row.leaving_date,
      status: row.status as EmployeeStatus,
    });
  }

  return rows.map((row) => {
    const member = memberMap.get(row.member_id);
    if (!member) {
      throw new Error(`Missing hydrated member ${row.member_id} for professor ${row.id}`);
    }
    return {
      ...row,
      status: row.status as ProfessorStatus,
      member,
      employee_profile: empByMember.get(row.member_id) ?? null,
    };
  });
};

export const listProfessors = async (
  accessToken: string,
  instituteId: string,
  filters: ListProfessorsQuery,
): Promise<{ professors: InstituteProfessorDetail[]; total: number }> => {
  const db = userDb(accessToken);

  let branchMemberIds: string[] | null = null;
  if (filters.branch_id) {
    branchMemberIds = await findMemberIdsForBranch(accessToken, instituteId, filters.branch_id);
    if (branchMemberIds.length === 0) {
      return { professors: [], total: 0 };
    }
  }

  let employeeMemberIds: string[] | null = null;
  if (filters.is_employee !== undefined) {
    const { data: empRows, error: empErr } = await db
      .from('institute_employees')
      .select('member_id')
      .eq('institute_id', instituteId);

    if (empErr) throw empErr;
    employeeMemberIds = (empRows ?? []).map((e) => e.member_id);

    if (filters.is_employee && employeeMemberIds.length === 0) {
      return { professors: [], total: 0 };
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
    .from('institute_professors')
    .select(PROFESSOR_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .order('professor_code', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.member_id) {
    query = query.eq('member_id', filters.member_id);
  }

  if (filters.min_experience_months !== undefined) {
    query = query.gte('teaching_experience_months', filters.min_experience_months);
  }

  if (branchMemberIds !== null) {
    query = query.in('member_id', branchMemberIds);
  }

  if (employeeMemberIds !== null) {
    if (filters.is_employee === true) {
      query = query.in('member_id', employeeMemberIds);
    } else if (filters.is_employee === false && employeeMemberIds.length > 0) {
      query = query.not('member_id', 'in', `(${employeeMemberIds.join(',')})`);
    }
  }

  if (safeSearch.length > 0) {
    const orParts = [
      `professor_code.ilike."%${safeSearch}%"`,
      `qualifications.ilike."%${safeSearch}%"`,
      `bio.ilike."%${safeSearch}%"`,
    ];
    if (searchMemberIds.length > 0) {
      orParts.push(`member_id.in.(${searchMemberIds.join(',')})`);
    }
    query = query.or(orParts.join(','));
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as ProfessorRow[];
  const professors = await hydrateProfessorDetails(accessToken, instituteId, rows);
  return {
    professors,
    total: count ?? professors.length,
  };
};

export const findProfessorById = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
): Promise<InstituteProfessorDetail | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_professors')
    .select(PROFESSOR_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', professorId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [hydrated] = await hydrateProfessorDetails(accessToken, instituteId, [
    data as ProfessorRow,
  ]);
  return hydrated ?? null;
};

export const createProfessorRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateProfessorInput,
): Promise<InstituteProfessorDetail> => {
  const m = input.member;
  const { data, error } = await userDb(accessToken).rpc('create_institute_professor', {
    p_institute_id: instituteId,
    p_qualifications: input.qualifications ?? undefined,
    p_teaching_experience_months: input.teaching_experience_months ?? undefined,
    p_bio: input.bio ?? undefined,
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
  return data as unknown as InstituteProfessorDetail;
};

export const updateProfessorRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
  input: UpdateProfessorInput,
): Promise<InstituteProfessorDetail> => {
  const { data, error } = await userDb(accessToken).rpc('update_institute_professor', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
    p_qualifications: input.qualifications ?? undefined,
    p_set_qualifications: input.qualifications !== undefined,
    p_teaching_experience_months: input.teaching_experience_months ?? undefined,
    p_set_teaching_experience_months: input.teaching_experience_months !== undefined,
    p_bio: input.bio ?? undefined,
    p_set_bio: input.bio !== undefined,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteProfessorDetail;
};

export const deactivateProfessorRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
): Promise<InstituteProfessorDetail> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_institute_professor', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteProfessorDetail;
};

export const reactivateProfessorRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
): Promise<InstituteProfessorDetail> => {
  const { data, error } = await userDb(accessToken).rpc('reactivate_institute_professor', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteProfessorDetail;
};

export const archiveProfessorRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
): Promise<InstituteProfessorDetail> => {
  const { data, error } = await userDb(accessToken).rpc('archive_institute_professor', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
  });

  if (error) mapStaffPgError(error);
  return data as unknown as InstituteProfessorDetail;
};

