import { userDb } from '../../../config/db.js';
import type { Database } from '../../../types/supabase.js';
import { mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type {
  CreateSubjectInput,
  ListSubjectsQuery,
  UpdateSubjectInput,
} from './subjects.schema.js';
import type { AcademicSubject, AcademicSubjectStatus } from './subjects.types.js';

type SubjectRow = Database['public']['Tables']['academic_subjects']['Row'];

const SUBJECT_FIELDS = 'id, institute_id, code, name, description, status, created_at, updated_at';

const toSubject = (row: SubjectRow): AcademicSubject => ({
  ...row,
  status: row.status as AcademicSubjectStatus,
});

export const listSubjects = async (
  accessToken: string,
  instituteId: string,
  filters: ListSubjectsQuery,
): Promise<{ subjects: AcademicSubject[]; total: number }> => {
  const db = userDb(accessToken);

  let courseSubjectIds: string[] | null = null;
  if (filters.course_id) {
    const { data: csRows, error: csErr } = await db
      .from('academic_course_subjects')
      .select('subject_id')
      .eq('institute_id', instituteId)
      .eq('course_id', filters.course_id);

    if (csErr) throw csErr;
    courseSubjectIds = (csRows ?? []).map((r) => r.subject_id);
    if (courseSubjectIds.length === 0) {
      return { subjects: [], total: 0 };
    }
  }

  let query = db
    .from('academic_subjects')
    .select(SUBJECT_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('name', { ascending: true })
    .order('code', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (courseSubjectIds !== null) {
    query = query.in('id', courseSubjectIds);
  }

  if (filters.search) {
    const safe = sanitizeSearch(filters.search);
    if (safe.length > 0) {
      query = query.or(
        `code.ilike."%${safe}%",name.ilike."%${safe}%",description.ilike."%${safe}%"`,
      );
    }
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as SubjectRow[];
  return {
    subjects: rows.map(toSubject),
    total: count ?? rows.length,
  };
};

export const findSubjectById = async (
  accessToken: string,
  instituteId: string,
  subjectId: string,
): Promise<AcademicSubject | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_subjects')
    .select(SUBJECT_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', subjectId)
    .maybeSingle();

  if (error) throw error;
  return data ? toSubject(data as SubjectRow) : null;
};

export const createSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateSubjectInput,
): Promise<AcademicSubject> => {
  const { data, error } = await userDb(accessToken).rpc('create_academic_subject', {
    p_institute_id: instituteId,
    p_name: input.name,
    p_description: input.description ?? undefined,
  });

  if (error) mapAcademicPgError(error);
  return toSubject(data as unknown as SubjectRow);
};

export const updateSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  subjectId: string,
  input: UpdateSubjectInput,
): Promise<AcademicSubject> => {
  const { data, error } = await userDb(accessToken).rpc('update_academic_subject', {
    p_institute_id: instituteId,
    p_subject_id: subjectId,
    p_name: input.name,
    p_description: input.description ?? undefined,
    p_set_description: input.description !== undefined,
  });

  if (error) mapAcademicPgError(error);
  return toSubject(data as unknown as SubjectRow);
};

export const deactivateSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  subjectId: string,
): Promise<AcademicSubject> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_academic_subject', {
    p_institute_id: instituteId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
  return toSubject(data as unknown as SubjectRow);
};

export const reactivateSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  subjectId: string,
): Promise<AcademicSubject> => {
  const { data, error } = await userDb(accessToken).rpc('reactivate_academic_subject', {
    p_institute_id: instituteId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
  return toSubject(data as unknown as SubjectRow);
};

export const archiveSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  subjectId: string,
): Promise<AcademicSubject> => {
  const { data, error } = await userDb(accessToken).rpc('archive_academic_subject', {
    p_institute_id: instituteId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
  return toSubject(data as unknown as SubjectRow);
};
