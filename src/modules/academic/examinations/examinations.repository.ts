import { userDb } from '../../../config/db.js';
import type { Json } from '../../../types/supabase.js';
import { fetchAcademicBatchSummaries, fetchAcademicCourseSummaries, mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type { CreateExamInput, ExamFilters, ExamPaperInput, UpdateExamInput } from './examinations.schema.js';

type ExamRow = import('../../../types/supabase.js').Database['public']['Tables']['academic_exams']['Row'];
type PaperRow = import('../../../types/supabase.js').Database['public']['Tables']['academic_exam_subjects']['Row'];
type ExamBatchRow = import('../../../types/supabase.js').Database['public']['Tables']['academic_exam_batches']['Row'];
type EligiblePage = { students: Array<Record<string, unknown>>; total: number; limit: number; offset: number; snapshot: boolean };

const manage = async (token: string, instituteId: string, action: string, examId: string | null, payload: object) => {
  const { data, error } = await userDb(token).rpc('manage_academic_exam', {
    p_institute_id: instituteId, p_action: action, ...(examId ? { p_exam_id: examId } : {}), p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  const result = data as unknown as Record<string, unknown>;
  const id = String(result.exam_id ?? examId ?? '');
  const exam = id ? await getExam(token, instituteId, id) : null;
  return { ...result, exam };
};

export async function listExams(token: string, instituteId: string, filters: ExamFilters) {
  const db = userDb(token);
  let examIds: string[] | undefined;
  if (filters.batch_id || filters.course_id) {
    let targets = db.from('academic_exam_batches').select('exam_id,batch_id').eq('institute_id', instituteId);
    if (filters.batch_id) targets = targets.eq('batch_id', filters.batch_id);
    const { data, error } = await targets;
    if (error) mapAcademicPgError(error);
    let rows = (data ?? []) as ExamBatchRow[];
    if (filters.course_id && rows.length) {
      const batchIds = [...new Set(rows.map((row) => row.batch_id))];
      const { data: batches, error: batchError } = await db.from('academic_batches').select('id,course_id').eq('institute_id', instituteId).in('id', batchIds);
      if (batchError) mapAcademicPgError(batchError);
      const matchingBatchIds = new Set((batches ?? []).filter((batch) => batch.course_id === filters.course_id).map((batch) => batch.id));
      rows = rows.filter((row) => matchingBatchIds.has(row.batch_id));
    }
    examIds = [...new Set(rows.map((row) => row.exam_id))];
    if (!examIds.length) return { exams: [], total: 0 };
  }
  let query = db.from('academic_exams').select('*', { count: 'exact' }).eq('institute_id', instituteId)
    .order('start_date', { ascending: true }).order('id', { ascending: true }).range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.exam_type) query = query.eq('exam_type', filters.exam_type);
  if (filters.start_from) query = query.gte('end_date', filters.start_from);
  if (filters.start_through) query = query.lte('start_date', filters.start_through);
  if (examIds) query = query.in('id', examIds);
  if (filters.search) {
    const cleaned = sanitizeSearch(filters.search);
    if (cleaned) query = query.ilike('name', `%${cleaned}%`);
  }
  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  const exams = await hydrate(token, instituteId, (data ?? []) as ExamRow[]);
  return { exams, total: count ?? 0 };
}

export async function getExam(token: string, instituteId: string, examId: string) {
  const { data, error } = await userDb(token).from('academic_exams').select('*').eq('institute_id', instituteId).eq('id', examId).maybeSingle();
  if (error) mapAcademicPgError(error);
  if (!data) return null;
  return (await hydrate(token, instituteId, [data as ExamRow]))[0] ?? null;
}

async function hydrate(token: string, instituteId: string, exams: ExamRow[]) {
  if (!exams.length) return [];
  const db = userDb(token);
  const ids = exams.map((exam) => exam.id);
  const [{ data: targetRows, error: targetError }, { data: papers, error: paperError }] = await Promise.all([
    db.from('academic_exam_batches').select('*').eq('institute_id', instituteId).in('exam_id', ids),
    db.from('academic_exam_subjects').select('*').eq('institute_id', instituteId).in('exam_id', ids).order('sort_order').order('id'),
  ]);
  if (targetError) mapAcademicPgError(targetError);
  if (paperError) mapAcademicPgError(paperError);
  const targets = (targetRows ?? []) as ExamBatchRow[];
  const batchIds = [...new Set(targets.map((row) => row.batch_id))];
  const batches = await fetchAcademicBatchSummaries(token, instituteId, { batchIds });
  const courseIds = [...new Set(batches.map((batch) => batch.course_id))];
  const courses = await fetchAcademicCourseSummaries(token, instituteId, courseIds);
  return exams.map((exam) => {
    const examTargets = targets.filter((target) => target.exam_id === exam.id);
    const examBatches = batches.filter((batch) => examTargets.some((target) => target.batch_id === batch.id));
    const examCourses = courses.filter((course) => examBatches.some((batch) => batch.course_id === course.id));
    return {
      ...exam,
      batches: examBatches,
      courses: examCourses,
      papers: ((papers ?? []) as PaperRow[]).filter((paper) => paper.exam_id === exam.id),
    };
  });
}

export const createExam = (token: string, instituteId: string, input: CreateExamInput) => manage(token, instituteId, 'create', null, input);
export const updateExam = (token: string, instituteId: string, examId: string, input: UpdateExamInput) => manage(token, instituteId, 'update', examId, input);
export const setExamBatches = (token: string, instituteId: string, examId: string, batches: string[]) => manage(token, instituteId, 'batches', examId, { batches });
export const setExamPapers = (token: string, instituteId: string, examId: string, papers: ExamPaperInput[]) => manage(token, instituteId, 'papers', examId, { papers });
export const transitionExam = (token: string, instituteId: string, examId: string, action: 'schedule' | 'start' | 'complete' | 'cancel', payload: object = {}) => manage(token, instituteId, action, examId, payload);

export async function listEligibility(token: string, instituteId: string, examId: string, limit: number, offset: number) {
  const { data, error } = await userDb(token).rpc('list_academic_exam_eligibility', {
    p_institute_id: instituteId, p_exam_id: examId, p_limit: limit, p_offset: offset,
  });
  if (error) mapAcademicPgError(error);
  return (data ?? { students: [], total: 0, limit, offset, snapshot: false }) as unknown as EligiblePage;
}
