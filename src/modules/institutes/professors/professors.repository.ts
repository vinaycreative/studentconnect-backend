import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import type { EmployeeStatus, EmploymentType, ProfessorStatus } from '../institutes.types.js';
import {
  fetchStaffMemberSummaries,
  mapStaffPgError,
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

  const { data: pageRows, error: filterErr } = await db.rpc(
    'list_filtered_institute_professor_ids',
    {
      p_institute_id: instituteId,
      p_status: filters.status,
      p_include_archived: filters.include_archived ?? false,
      p_branch_id: filters.branch_id,
      p_member_id: filters.member_id,
      p_is_employee: filters.is_employee,
      p_min_experience_months: filters.min_experience_months,
      p_search: filters.search?.trim() || undefined,
      p_limit: filters.limit,
      p_offset: filters.offset,
    },
  );
  if (filterErr) throw filterErr;

  const total = Number(pageRows?.[0]?.total_count ?? 0);
  const matched = (pageRows ?? []).filter((row) => row.id !== null);
  if (matched.length === 0) {
    return { professors: [], total };
  }

  const pageIds = matched.map((r) => r.id);

  const { data, error } = await db
    .from('institute_professors')
    .select(PROFESSOR_FIELDS)
    .eq('institute_id', instituteId)
    .in('id', pageIds)
    .order('created_at', { ascending: false })
    .order('professor_code', { ascending: true })
    .order('id', { ascending: true });

  if (error) throw error;

  const rows = (data ?? []) as ProfessorRow[];
  const professors = await hydrateProfessorDetails(accessToken, instituteId, rows);
  return { professors, total };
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

