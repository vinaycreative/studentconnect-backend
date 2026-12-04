import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import type { AcademicBatchStatus } from '../batches/batches.types.js';
import type { AcademicSubjectStatus } from '../subjects/subjects.types.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type {
  CompleteProfessorBatchAssignmentInput,
  CreateProfessorBatchAssignmentInput,
  ListProfessorAssignmentsQuery,
  ListProfessorSubjectsQuery,
  UpdateProfessorBatchAssignmentInput,
} from './professor-assignments.schema.js';
import type {
  AcademicProfessorSummary,
  AssignmentBatchSummary,
  AssignmentSubjectSummary,
  ProfessorAssignmentStatus,
  ProfessorBatchAssignment,
  ProfessorSubjectItem,
  ProfessorSubjectMapping,
} from './professor-assignments.types.js';

type ProfessorSubjectRow = Database['public']['Tables']['academic_professor_subjects']['Row'];
type AssignmentRow =
  Database['public']['Tables']['academic_professor_batch_assignments']['Row'];

const ASSIGNMENT_FIELDS =
  'id, institute_id, professor_id, batch_id, subject_id, start_date, end_date, status, created_at, updated_at';

export const fetchAcademicProfessorSummaries = async (
  accessToken: string,
  instituteId: string,
  professorIds: string[],
): Promise<Map<string, AcademicProfessorSummary>> => {
  const uniqueIds = [...new Set(professorIds)];
  const map = new Map<string, AcademicProfessorSummary>();
  if (uniqueIds.length === 0) return map;

  const { data, error } = await userDb(accessToken).rpc('list_academic_professor_summaries', {
    p_institute_id: instituteId,
    p_professor_ids: uniqueIds,
  });

  if (error) mapAcademicPgError(error);

  const items = (data ?? []) as unknown as AcademicProfessorSummary[];
  for (const item of items) {
    map.set(item.id, item);
  }
  return map;
};

export const findVisibleBatchSummary = async (
  accessToken: string,
  instituteId: string,
  batchId: string,
): Promise<AssignmentBatchSummary | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_batches')
    .select('id, branch_id, course_id, code, name, status')
    .eq('institute_id', instituteId)
    .eq('id', batchId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return {
    ...data,
    status: data.status as AcademicBatchStatus,
  };
};

export const listProfessorExpertise = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
): Promise<ProfessorSubjectItem[]> => {
  const db = userDb(accessToken);

  const { data: links, error: linksErr } = await db
    .from('academic_professor_subjects')
    .select('subject_id')
    .eq('institute_id', instituteId)
    .eq('professor_id', professorId);

  if (linksErr) throw linksErr;
  const subjectIds = (links ?? []).map((r) => r.subject_id);
  if (subjectIds.length === 0) return [];

  const { data: subjects, error: subjErr } = await db
    .from('academic_subjects')
    .select('id, code, name, description, status')
    .eq('institute_id', instituteId)
    .in('id', subjectIds);

  if (subjErr) throw subjErr;

  return (subjects ?? [])
    .map((s) => ({
      subject_id: s.id,
      code: s.code,
      name: s.name,
      description: s.description,
      status: s.status as AcademicSubjectStatus,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
};

export const listProfessorSubjectMappings = async (
  accessToken: string,
  instituteId: string,
  filters: ListProfessorSubjectsQuery,
): Promise<{ professor_subjects: ProfessorSubjectMapping[]; total: number }> => {
  const db = userDb(accessToken);

  let query = db
    .from('academic_professor_subjects')
    .select('institute_id, professor_id, subject_id', { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('professor_id', { ascending: true })
    .order('subject_id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.professor_id) {
    query = query.eq('professor_id', filters.professor_id);
  }
  if (filters.subject_id) {
    query = query.eq('subject_id', filters.subject_id);
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as ProfessorSubjectRow[];
  if (rows.length === 0) {
    return { professor_subjects: [], total: count ?? 0 };
  }

  const professorIds = [...new Set(rows.map((r) => r.professor_id))];
  const subjectIds = [...new Set(rows.map((r) => r.subject_id))];

  const [profMap, subjectsRes] = await Promise.all([
    fetchAcademicProfessorSummaries(accessToken, instituteId, professorIds),
    db
      .from('academic_subjects')
      .select('id, code, name, description, status')
      .eq('institute_id', instituteId)
      .in('id', subjectIds),
  ]);

  if (subjectsRes.error) throw subjectsRes.error;

  const subjectMap = new Map<
    string,
    {
      id: string;
      code: string;
      name: string;
      description: string | null;
      status: AcademicSubjectStatus;
    }
  >();
  for (const s of subjectsRes.data ?? []) {
    subjectMap.set(s.id, {
      id: s.id,
      code: s.code,
      name: s.name,
      description: s.description,
      status: s.status as AcademicSubjectStatus,
    });
  }

  const professor_subjects = rows.map((row) => {
    const subject = subjectMap.get(row.subject_id);
    if (!subject) {
      throw new Error(`Missing hydrated subject ${row.subject_id} for professor expertise`);
    }
    return {
      institute_id: row.institute_id,
      professor_id: row.professor_id,
      subject_id: row.subject_id,
      professor: profMap.get(row.professor_id) ?? null,
      subject,
    };
  });

  return {
    professor_subjects,
    total: count ?? professor_subjects.length,
  };
};

export const assignProfessorSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
  subjectId: string,
): Promise<ProfessorSubjectItem> => {
  const { data, error } = await userDb(accessToken).rpc('assign_professor_subject', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
  return data as unknown as ProfessorSubjectItem;
};

export const removeProfessorSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  professorId: string,
  subjectId: string,
): Promise<void> => {
  const { error } = await userDb(accessToken).rpc('remove_professor_subject', {
    p_institute_id: instituteId,
    p_professor_id: professorId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
};

const hydrateAssignmentDetails = async (
  accessToken: string,
  instituteId: string,
  rows: AssignmentRow[],
): Promise<ProfessorBatchAssignment[]> => {
  if (rows.length === 0) return [];

  const db = userDb(accessToken);
  const professorIds = [...new Set(rows.map((r) => r.professor_id))];
  const batchIds = [...new Set(rows.map((r) => r.batch_id))];
  const subjectIds = [
    ...new Set(rows.map((r) => r.subject_id).filter((id): id is string => id !== null)),
  ];

  const [profMap, batchesRes, subjectsRes] = await Promise.all([
    fetchAcademicProfessorSummaries(accessToken, instituteId, professorIds),
    db
      .from('academic_batches')
      .select('id, branch_id, course_id, code, name, status')
      .eq('institute_id', instituteId)
      .in('id', batchIds),
    subjectIds.length > 0
      ? db
          .from('academic_subjects')
          .select('id, code, name, status')
          .eq('institute_id', instituteId)
          .in('id', subjectIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (batchesRes.error) throw batchesRes.error;
  if (subjectsRes.error) throw subjectsRes.error;

  const batchMap = new Map<string, AssignmentBatchSummary>();
  for (const b of batchesRes.data ?? []) {
    batchMap.set(b.id, {
      id: b.id,
      branch_id: b.branch_id,
      course_id: b.course_id,
      code: b.code,
      name: b.name,
      status: b.status as AcademicBatchStatus,
    });
  }

  const subjectMap = new Map<string, AssignmentSubjectSummary>();
  for (const s of subjectsRes.data ?? []) {
    subjectMap.set(s.id, {
      id: s.id,
      code: s.code,
      name: s.name,
      status: s.status as AcademicSubjectStatus,
    });
  }

  return rows.map((row) => {
    const batch = batchMap.get(row.batch_id);
    if (!batch) {
      throw new Error(`Missing hydrated batch ${row.batch_id} for assignment ${row.id}`);
    }
    return {
      ...row,
      status: row.status as ProfessorAssignmentStatus,
      professor: profMap.get(row.professor_id) ?? null,
      batch,
      subject: row.subject_id ? (subjectMap.get(row.subject_id) ?? null) : null,
    };
  });
};

export const listProfessorBatchAssignments = async (
  accessToken: string,
  instituteId: string,
  filters: ListProfessorAssignmentsQuery,
): Promise<{ assignments: ProfessorBatchAssignment[]; total: number }> => {
  const db = userDb(accessToken);

  let matchingBatchIds: string[] | null = null;
  if (filters.branch_id || filters.course_id) {
    let batchQuery = db
      .from('academic_batches')
      .select('id')
      .eq('institute_id', instituteId);

    if (filters.branch_id) {
      batchQuery = batchQuery.eq('branch_id', filters.branch_id);
    }
    if (filters.course_id) {
      batchQuery = batchQuery.eq('course_id', filters.course_id);
    }
    if (filters.batch_id) {
      batchQuery = batchQuery.eq('id', filters.batch_id);
    }

    const { data: batchRows, error: batchErr } = await batchQuery;
    if (batchErr) throw batchErr;

    matchingBatchIds = (batchRows ?? []).map((b) => b.id);
    if (matchingBatchIds.length === 0) {
      return { assignments: [], total: 0 };
    }
  }

  let query = db
    .from('academic_professor_batch_assignments')
    .select(ASSIGNMENT_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('start_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.professor_id) {
    query = query.eq('professor_id', filters.professor_id);
  }
  if (filters.batch_id) {
    query = query.eq('batch_id', filters.batch_id);
  }
  if (matchingBatchIds !== null) {
    query = query.in('batch_id', matchingBatchIds);
  }
  if (filters.subject_id) {
    query = query.eq('subject_id', filters.subject_id);
  }
  if (filters.status) {
    query = query.eq('status', filters.status);
  }
  if (filters.effective_on) {
    query = query
      .lte('start_date', filters.effective_on)
      .or(`end_date.is.null,end_date.gte.${filters.effective_on}`);
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as AssignmentRow[];
  const assignments = await hydrateAssignmentDetails(accessToken, instituteId, rows);
  return {
    assignments,
    total: count ?? assignments.length,
  };
};

export const findProfessorBatchAssignmentById = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
): Promise<ProfessorBatchAssignment | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_professor_batch_assignments')
    .select(ASSIGNMENT_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', assignmentId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [hydrated] = await hydrateAssignmentDetails(accessToken, instituteId, [
    data as AssignmentRow,
  ]);
  return hydrated ?? null;
};

const hydrateSingleAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  row: Json | null,
): Promise<ProfessorBatchAssignment> => {
  const assignmentRow = row as unknown as AssignmentRow;
  const [hydrated] = await hydrateAssignmentDetails(accessToken, instituteId, [assignmentRow]);
  if (!hydrated) {
    throw new Error(`Unable to hydrate professor batch assignment ${assignmentRow.id}`);
  }
  return hydrated;
};

export const createProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateProfessorBatchAssignmentInput,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc('create_professor_batch_assignment', {
    p_institute_id: instituteId,
    p_professor_id: input.professor_id,
    p_batch_id: input.batch_id,
    p_start_date: input.start_date,
    p_subject_id: input.subject_id ?? undefined,
    p_end_date: input.end_date ?? undefined,
    p_status: input.status,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};

export const updateProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
  input: UpdateProfessorBatchAssignmentInput,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc('update_professor_batch_assignment', {
    p_institute_id: instituteId,
    p_assignment_id: assignmentId,
    p_subject_id: input.subject_id ?? undefined,
    p_set_subject: input.subject_id !== undefined,
    p_start_date: input.start_date ?? undefined,
    p_end_date: input.end_date ?? undefined,
    p_set_end_date: input.end_date !== undefined,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};

export const deactivateProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc(
    'deactivate_professor_batch_assignment',
    {
      p_institute_id: instituteId,
      p_assignment_id: assignmentId,
    },
  );

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};

export const reactivateProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc(
    'reactivate_professor_batch_assignment',
    {
      p_institute_id: instituteId,
      p_assignment_id: assignmentId,
    },
  );

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};

export const completeProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
  input: CompleteProfessorBatchAssignmentInput,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc('complete_professor_batch_assignment', {
    p_institute_id: instituteId,
    p_assignment_id: assignmentId,
    p_end_date: input.end_date ?? undefined,
    p_set_end_date: input.end_date !== undefined,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};

export const cancelProfessorBatchAssignmentRpc = async (
  accessToken: string,
  instituteId: string,
  assignmentId: string,
): Promise<ProfessorBatchAssignment> => {
  const { data, error } = await userDb(accessToken).rpc('cancel_professor_batch_assignment', {
    p_institute_id: instituteId,
    p_assignment_id: assignmentId,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleAssignmentRpc(accessToken, instituteId, data);
};
