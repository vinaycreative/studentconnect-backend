import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import { mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type {
  CreateBatchInput,
  ListBatchesQuery,
  UpdateBatchInput,
} from './batches.schema.js';
import type {
  AcademicBatch,
  AcademicBatchStatus,
  BatchBranchSummary,
  BatchCourseSummary,
  BatchSessionSummary,
} from './batches.types.js';

type BatchRow = Database['public']['Tables']['academic_batches']['Row'];

const BATCH_FIELDS =
  'id, institute_id, branch_id, course_id, session_id, code, name, description, capacity, start_date, end_date, status, created_at, updated_at';

const hydrateBatchDetails = async (
  accessToken: string,
  instituteId: string,
  rows: BatchRow[],
): Promise<AcademicBatch[]> => {
  if (rows.length === 0) return [];

  const db = userDb(accessToken);
  const branchIds = [...new Set(rows.map((r) => r.branch_id))];
  const courseIds = [...new Set(rows.map((r) => r.course_id))];
  const sessionIds = [
    ...new Set(rows.map((r) => r.session_id).filter((id): id is string => id !== null)),
  ];

  const [branchesRes, coursesRes, sessionsRes] = await Promise.all([
    db
      .from('institute_branches')
      .select('id, code, name, status')
      .eq('institute_id', instituteId)
      .in('id', branchIds),
    db
      .from('academic_courses')
      .select('id, code, name, status')
      .eq('institute_id', instituteId)
      .in('id', courseIds),
    sessionIds.length > 0
      ? db
          .from('academic_sessions')
          .select('id, name, start_date, end_date, status')
          .eq('institute_id', instituteId)
          .in('id', sessionIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (branchesRes.error) throw branchesRes.error;
  if (coursesRes.error) throw coursesRes.error;
  if (sessionsRes.error) throw sessionsRes.error;

  const branchMap = new Map<string, BatchBranchSummary>();
  for (const b of branchesRes.data ?? []) {
    branchMap.set(b.id, {
      id: b.id,
      code: b.code,
      name: b.name,
      status: b.status as BatchBranchSummary['status'],
    });
  }

  const courseMap = new Map<string, BatchCourseSummary>();
  for (const c of coursesRes.data ?? []) {
    courseMap.set(c.id, {
      id: c.id,
      code: c.code,
      name: c.name,
      status: c.status as BatchCourseSummary['status'],
    });
  }

  const sessionMap = new Map<string, BatchSessionSummary>();
  for (const s of sessionsRes.data ?? []) {
    sessionMap.set(s.id, {
      id: s.id,
      name: s.name,
      start_date: s.start_date,
      end_date: s.end_date,
      status: s.status as BatchSessionSummary['status'],
    });
  }

  return rows.map((row) => {
    const branch = branchMap.get(row.branch_id);
    if (!branch) {
      throw new Error(`Missing hydrated branch ${row.branch_id} for batch ${row.id}`);
    }
    const course = courseMap.get(row.course_id);
    if (!course) {
      throw new Error(`Missing hydrated course ${row.course_id} for batch ${row.id}`);
    }
    return {
      ...row,
      status: row.status as AcademicBatchStatus,
      branch,
      course,
      session: row.session_id ? (sessionMap.get(row.session_id) ?? null) : null,
    };
  });
};

export const listBatches = async (
  accessToken: string,
  instituteId: string,
  filters: ListBatchesQuery,
): Promise<{ batches: AcademicBatch[]; total: number }> => {
  let query = userDb(accessToken)
    .from('academic_batches')
    .select(BATCH_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .order('code', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.branch_id) {
    query = query.eq('branch_id', filters.branch_id);
  }
  if (filters.course_id) {
    query = query.eq('course_id', filters.course_id);
  }
  if (filters.session_id) {
    query = query.eq('session_id', filters.session_id);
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

  const rows = (data ?? []) as BatchRow[];
  const batches = await hydrateBatchDetails(accessToken, instituteId, rows);
  return {
    batches,
    total: count ?? batches.length,
  };
};

export const findBatchById = async (
  accessToken: string,
  instituteId: string,
  batchId: string,
): Promise<AcademicBatch | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_batches')
    .select(BATCH_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', batchId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [batch] = await hydrateBatchDetails(accessToken, instituteId, [data as BatchRow]);
  return batch ?? null;
};

const hydrateSingleBatchRpc = async (
  accessToken: string,
  instituteId: string,
  row: Json | null,
): Promise<AcademicBatch> => {
  const batchRow = row as unknown as BatchRow;
  const [hydrated] = await hydrateBatchDetails(accessToken, instituteId, [batchRow]);
  if (!hydrated) {
    throw new Error(`Unable to hydrate batch ${batchRow.id}`);
  }
  return hydrated;
};

export const createBatchRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateBatchInput,
): Promise<AcademicBatch> => {
  const { data, error } = await userDb(accessToken).rpc('create_academic_batch', {
    p_institute_id: instituteId,
    p_branch_id: input.branch_id,
    p_course_id: input.course_id,
    p_name: input.name,
    p_session_id: input.session_id ?? undefined,
    p_description: input.description ?? undefined,
    p_capacity: input.capacity ?? undefined,
    p_start_date: input.start_date ?? undefined,
    p_end_date: input.end_date ?? undefined,
    p_status: input.status,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleBatchRpc(accessToken, instituteId, data);
};

export const updateBatchRpc = async (
  accessToken: string,
  instituteId: string,
  batchId: string,
  input: UpdateBatchInput,
): Promise<AcademicBatch> => {
  const { data, error } = await userDb(accessToken).rpc('update_academic_batch', {
    p_institute_id: instituteId,
    p_batch_id: batchId,
    p_name: input.name,
    p_session_id: input.session_id ?? undefined,
    p_set_session: input.session_id !== undefined,
    p_description: input.description ?? undefined,
    p_set_description: input.description !== undefined,
    p_capacity: input.capacity ?? undefined,
    p_set_capacity: input.capacity !== undefined,
    p_start_date: input.start_date ?? undefined,
    p_set_start_date: input.start_date !== undefined,
    p_end_date: input.end_date ?? undefined,
    p_set_end_date: input.end_date !== undefined,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleBatchRpc(accessToken, instituteId, data);
};

const transitionBatchRpc = async (
  accessToken: string,
  instituteId: string,
  batchId: string,
  fnName:
    | 'activate_academic_batch'
    | 'complete_academic_batch'
    | 'cancel_academic_batch'
    | 'archive_academic_batch',
): Promise<AcademicBatch> => {
  const { data, error } = await userDb(accessToken).rpc(fnName, {
    p_institute_id: instituteId,
    p_batch_id: batchId,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleBatchRpc(accessToken, instituteId, data);
};

export const activateBatchRpc = (accessToken: string, instituteId: string, batchId: string) =>
  transitionBatchRpc(accessToken, instituteId, batchId, 'activate_academic_batch');

export const completeBatchRpc = (accessToken: string, instituteId: string, batchId: string) =>
  transitionBatchRpc(accessToken, instituteId, batchId, 'complete_academic_batch');

export const cancelBatchRpc = (accessToken: string, instituteId: string, batchId: string) =>
  transitionBatchRpc(accessToken, instituteId, batchId, 'cancel_academic_batch');

export const archiveBatchRpc = (accessToken: string, instituteId: string, batchId: string) =>
  transitionBatchRpc(accessToken, instituteId, batchId, 'archive_academic_batch');
