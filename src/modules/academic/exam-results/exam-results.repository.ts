import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import {
  fetchAcademicBatchSummaries,
  fetchAcademicCourseSummaries,
  mapAcademicPgError,
} from '../academic.helper.js';
import {
  evaluateEnrollmentResult,
  type EvaluatedEnrollmentResult,
  type ExamAttendanceStatus,
  type PaperCalculationInput,
} from './exam-results.calculator.js';
import type {
  CorrectResultInput,
  ListExamResultsFilters,
  ListResultEventsFilters,
  ListStudentPublishedResultsFilters,
  MarkEntryInput,
} from './exam-results.schema.js';

type ExamRow = Database['public']['Tables']['academic_exams']['Row'];
type PaperRow = Database['public']['Tables']['academic_exam_subjects']['Row'];
type ResultRow = Database['public']['Tables']['academic_student_exam_results']['Row'];
type EventRow = Database['public']['Tables']['academic_exam_result_events']['Row'];

export interface HydratedEnrollmentResult extends EvaluatedEnrollmentResult {
  enrollment_id: string;
  enrollment_code: string;
  enrollment_status: string;
  student_id: string;
  student_code: string;
  first_name: string;
  last_name: string | null;
  batch_assignment_id: string;
  batch_id: string;
  batch_code: string | null;
  batch_name: string | null;
  branch_id: string | null;
  course_id: string;
  course_code: string | null;
  course_name: string | null;
}

const chunk = <T>(items: T[], size = 200): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const mutateResults = async (
  token: string,
  instituteId: string,
  action: 'enter_marks' | 'review_results' | 'publish_results' | 'correct_result',
  examId: string,
  payload: object,
) => {
  const { data, error } = await userDb(token).rpc('manage_academic_exam_results', {
    p_institute_id: instituteId,
    p_action: action,
    p_exam_id: examId,
    p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  return data as unknown as Record<string, unknown>;
};

export async function getExamRecord(token: string, instituteId: string, examId: string): Promise<ExamRow | null> {
  const { data, error } = await userDb(token)
    .from('academic_exams')
    .select('*')
    .eq('institute_id', instituteId)
    .eq('id', examId)
    .maybeSingle();
  if (error) mapAcademicPgError(error);
  return (data as ExamRow | null) ?? null;
}

async function fetchExamPapers(token: string, instituteId: string, examId: string): Promise<PaperRow[]> {
  const { data, error } = await userDb(token)
    .from('academic_exam_subjects')
    .select('*')
    .eq('institute_id', instituteId)
    .eq('exam_id', examId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (error) mapAcademicPgError(error);
  return (data ?? []) as PaperRow[];
}

async function fetchAllResultsForPapers(
  token: string,
  instituteId: string,
  paperIds: string[],
): Promise<ResultRow[]> {
  if (!paperIds.length) return [];
  const db = userDb(token);
  const rows: ResultRow[] = [];
  for (const group of chunk(paperIds, 100)) {
    const { data, error } = await db
      .from('academic_student_exam_results')
      .select('*')
      .eq('institute_id', instituteId)
      .in('exam_subject_id', group)
      .order('exam_subject_id', { ascending: true })
      .order('enrollment_id', { ascending: true });
    if (error) mapAcademicPgError(error);
    rows.push(...((data ?? []) as ResultRow[]));
  }
  return rows;
}

async function hydrateEnrollmentResults(
  token: string,
  instituteId: string,
  papers: PaperRow[],
  rows: ResultRow[],
): Promise<HydratedEnrollmentResult[]> {
  if (!rows.length) return [];
  const db = userDb(token);
  const paperMap = new Map(papers.map((p) => [p.id, p]));
  const enrollmentIds = [...new Set(rows.map((r) => r.enrollment_id))];
  const assignmentIds = [...new Set(rows.map((r) => r.batch_assignment_id))];

  const enrollments: Array<{
    id: string;
    enrollment_code: string;
    status: string;
    student_id: string;
    course_id: string;
    branch_id: string;
  }> = [];
  for (const group of chunk(enrollmentIds, 150)) {
    const { data, error } = await db
      .from('student_enrollments')
      .select('id,enrollment_code,status,student_id,course_id,branch_id')
      .eq('institute_id', instituteId)
      .in('id', group);
    if (error) mapAcademicPgError(error);
    enrollments.push(...(data ?? []));
  }
  const enrollmentMap = new Map(enrollments.map((e) => [e.id, e]));

  const studentIds = [...new Set(enrollments.map((e) => e.student_id))];
  const students: Array<{
    id: string;
    student_code: string;
    first_name: string;
    last_name: string | null;
  }> = [];
  for (const group of chunk(studentIds, 150)) {
    const { data, error } = await db
      .from('students')
      .select('id,student_code,first_name,last_name')
      .eq('institute_id', instituteId)
      .in('id', group);
    if (error) mapAcademicPgError(error);
    students.push(...(data ?? []));
  }
  const studentMap = new Map(students.map((s) => [s.id, s]));

  const assignments: Array<{ id: string; batch_id: string }> = [];
  for (const group of chunk(assignmentIds, 150)) {
    const { data, error } = await db
      .from('student_batch_assignments')
      .select('id,batch_id')
      .eq('institute_id', instituteId)
      .in('id', group);
    if (error) mapAcademicPgError(error);
    assignments.push(...(data ?? []));
  }
  const assignmentMap = new Map(assignments.map((a) => [a.id, a]));

  const batchIds = [...new Set(assignments.map((a) => a.batch_id))];
  const courseIds = [...new Set(enrollments.map((e) => e.course_id))];
  const [batches, courses] = await Promise.all([
    fetchAcademicBatchSummaries(token, instituteId, { batchIds }),
    fetchAcademicCourseSummaries(token, instituteId, courseIds),
  ]);
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const courseMap = new Map(courses.map((c) => [c.id, c]));

  const grouped = new Map<string, ResultRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.enrollment_id) ?? [];
    list.push(row);
    grouped.set(row.enrollment_id, list);
  }

  const results: HydratedEnrollmentResult[] = [];
  for (const [enrollmentId, enrollmentRows] of grouped.entries()) {
    const enrollment = enrollmentMap.get(enrollmentId);
    const firstRow = enrollmentRows[0];
    if (!enrollment || !firstRow) continue;
    const student = studentMap.get(enrollment.student_id);
    const assignment = assignmentMap.get(firstRow.batch_assignment_id);
    const batch = assignment ? batchMap.get(assignment.batch_id) : undefined;
    const course = courseMap.get(enrollment.course_id);

    const calcInputs: PaperCalculationInput[] = [];
    for (const row of enrollmentRows) {
      const paper = paperMap.get(row.exam_subject_id);
      if (!paper) continue;
      calcInputs.push({
        exam_subject_id: paper.id,
        subject_id: paper.subject_id,
        title: paper.title,
        max_marks: paper.max_marks,
        passing_marks: paper.passing_marks,
        sort_order: paper.sort_order,
        result_id: row.id,
        attendance_status: row.attendance_status as ExamAttendanceStatus,
        marks_obtained: row.marks_obtained,
        remarks: row.remarks,
        entered_by: row.entered_by,
        reviewed_by: row.reviewed_by,
        reviewed_at: row.reviewed_at,
      });
    }

    const evaluated = evaluateEnrollmentResult(calcInputs);
    results.push({
      enrollment_id: enrollment.id,
      enrollment_code: enrollment.enrollment_code,
      enrollment_status: enrollment.status,
      student_id: enrollment.student_id,
      student_code: student?.student_code ?? '',
      first_name: student?.first_name ?? '',
      last_name: student?.last_name ?? null,
      batch_assignment_id: firstRow.batch_assignment_id,
      batch_id: assignment?.batch_id ?? '',
      batch_code: batch?.code ?? null,
      batch_name: batch?.name ?? null,
      branch_id: batch?.branch_id ?? enrollment.branch_id ?? null,
      course_id: enrollment.course_id,
      course_code: course?.code ?? null,
      course_name: course?.name ?? null,
      ...evaluated,
    });
  }

  results.sort(
    (a, b) =>
      (a.last_name ?? '').localeCompare(b.last_name ?? '') ||
      a.first_name.localeCompare(b.first_name) ||
      a.enrollment_code.localeCompare(b.enrollment_code),
  );
  return results;
}

export async function listExamResults(
  token: string,
  instituteId: string,
  exam: ExamRow,
  filters: ListExamResultsFilters,
) {
  let papers = await fetchExamPapers(token, instituteId, exam.id);
  if (filters.exam_subject_id) {
    papers = papers.filter((p) => p.id === filters.exam_subject_id);
  }
  if (filters.subject_id) {
    papers = papers.filter((p) => p.subject_id === filters.subject_id);
  }
  if (!papers.length) return { exam, results: [], total: 0 };

  const allRows = await fetchAllResultsForPapers(
    token,
    instituteId,
    papers.map((p) => p.id),
  );
  let hydrated = await hydrateEnrollmentResults(token, instituteId, papers, allRows);

  if (filters.branch_id) hydrated = hydrated.filter((r) => r.branch_id === filters.branch_id);
  if (filters.course_id) hydrated = hydrated.filter((r) => r.course_id === filters.course_id);
  if (filters.batch_id) hydrated = hydrated.filter((r) => r.batch_id === filters.batch_id);
  if (filters.enrollment_id) hydrated = hydrated.filter((r) => r.enrollment_id === filters.enrollment_id);
  if (filters.student_id) hydrated = hydrated.filter((r) => r.student_id === filters.student_id);
  if (filters.attendance_status) {
    hydrated = hydrated
      .map((r) => {
        const matchingPapers = r.papers.filter((p) => p.attendance_status === filters.attendance_status);
        return matchingPapers.length ? { ...r, papers: matchingPapers } : null;
      })
      .filter((r): r is HydratedEnrollmentResult => r !== null);
  }
  if (filters.result_status) {
    hydrated = hydrated.filter((r) => r.result_status === filters.result_status);
  }

  const total = hydrated.length;
  const page = hydrated.slice(filters.offset, filters.offset + filters.limit);
  return { exam, results: page, total };
}

export async function getExamResultsSummary(token: string, instituteId: string, exam: ExamRow) {
  const papers = await fetchExamPapers(token, instituteId, exam.id);
  const allRows = await fetchAllResultsForPapers(
    token,
    instituteId,
    papers.map((p) => p.id),
  );
  const hydrated = await hydrateEnrollmentResults(token, instituteId, papers, allRows);

  const byPaper = papers.map((paper) => {
    const rows = allRows.filter((r) => r.exam_subject_id === paper.id);
    return {
      exam_subject_id: paper.id,
      subject_id: paper.subject_id,
      title: paper.title,
      max_marks: Number(paper.max_marks),
      passing_marks: paper.passing_marks === null ? null : Number(paper.passing_marks),
      total_students: rows.length,
      pending: rows.filter((r) => r.attendance_status === 'pending').length,
      present: rows.filter((r) => r.attendance_status === 'present').length,
      ungraded_present: rows.filter((r) => r.attendance_status === 'present' && r.marks_obtained === null).length,
      absent: rows.filter((r) => r.attendance_status === 'absent').length,
      excused: rows.filter((r) => r.attendance_status === 'excused').length,
      reviewed: rows.filter((r) => r.reviewed_at !== null).length,
    };
  });

  const pendingPaperRows = allRows.filter((r) => r.attendance_status === 'pending').length;
  const ungradedPresentRows = allRows.filter((r) => r.attendance_status === 'present' && r.marks_obtained === null).length;

  return {
    exam_id: exam.id,
    exam_status: exam.status,
    results_published_at: exam.results_published_at,
    results_published_by: exam.results_published_by,
    is_published: exam.results_published_at !== null,
    can_publish:
      exam.status === 'completed' &&
      exam.results_published_at === null &&
      allRows.length > 0 &&
      pendingPaperRows === 0 &&
      ungradedPresentRows === 0,
    total_enrollments: hydrated.length,
    incomplete: hydrated.filter((r) => r.result_status === 'incomplete').length,
    passed: hydrated.filter((r) => r.result_status === 'passed').length,
    failed: hydrated.filter((r) => r.result_status === 'failed').length,
    excused: hydrated.filter((r) => r.result_status === 'excused').length,
    total_paper_rows: allRows.length,
    pending_paper_rows: pendingPaperRows,
    ungraded_present_rows: ungradedPresentRows,
    papers: byPaper,
  };
}

export async function listResultEvents(
  token: string,
  instituteId: string,
  examId: string,
  filters: ListResultEventsFilters,
) {
  let query = userDb(token)
    .from('academic_exam_result_events')
    .select('*', { count: 'exact' })
    .eq('institute_id', instituteId)
    .eq('exam_id', examId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.result_id) query = query.eq('result_id', filters.result_id);
  if (filters.event_type) query = query.eq('event_type', filters.event_type);

  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  return { events: (data ?? []) as EventRow[], total: count ?? 0 };
}

export async function listStudentPublishedExamResults(
  token: string,
  instituteId: string,
  studentId: string,
  filters: ListStudentPublishedResultsFilters,
) {
  const db = userDb(token);
  let enrollQuery = db
    .from('student_enrollments')
    .select('id,course_id')
    .eq('institute_id', instituteId)
    .eq('student_id', studentId);
  if (filters.enrollment_id) enrollQuery = enrollQuery.eq('id', filters.enrollment_id);
  if (filters.course_id) enrollQuery = enrollQuery.eq('course_id', filters.course_id);
  const { data: enrollments, error: enrollError } = await enrollQuery;
  if (enrollError) mapAcademicPgError(enrollError);
  const enrollmentIds = (enrollments ?? []).map((e) => e.id);
  if (!enrollmentIds.length) return { results: [], total: 0 };

  const { data: resultRows, error: resError } = await db
    .from('academic_student_exam_results')
    .select('exam_subject_id,enrollment_id')
    .eq('institute_id', instituteId)
    .in('enrollment_id', enrollmentIds);
  if (resError) mapAcademicPgError(resError);
  const paperIds = [...new Set((resultRows ?? []).map((r) => r.exam_subject_id))];
  if (!paperIds.length) return { results: [], total: 0 };

  const paperExamIds = new Set<string>();
  for (const group of chunk(paperIds, 100)) {
    const { data: papers, error: pErr } = await db
      .from('academic_exam_subjects')
      .select('id,exam_id')
      .eq('institute_id', instituteId)
      .in('id', group);
    if (pErr) mapAcademicPgError(pErr);
    for (const p of papers ?? []) paperExamIds.add(p.exam_id);
  }
  if (!paperExamIds.size) return { results: [], total: 0 };

  let examQuery = db
    .from('academic_exams')
    .select('*')
    .eq('institute_id', instituteId)
    .eq('status', 'completed')
    .not('results_published_at', 'is', null)
    .in('id', [...paperExamIds])
    .order('results_published_at', { ascending: false })
    .order('id', { ascending: false });
  if (filters.exam_type) examQuery = examQuery.eq('exam_type', filters.exam_type);
  const { data: exams, error: examError } = await examQuery;
  if (examError) mapAcademicPgError(examError);

  const publishedExams = (exams ?? []) as ExamRow[];
  if (!publishedExams.length) return { results: [], total: 0 };

  const items: Array<{ exam: ExamRow; enrollment_result: HydratedEnrollmentResult }> = [];
  for (const exam of publishedExams) {
    const papers = await fetchExamPapers(token, instituteId, exam.id);
    const rows = (await fetchAllResultsForPapers(token, instituteId, papers.map((p) => p.id))).filter((r) =>
      enrollmentIds.includes(r.enrollment_id),
    );
    const hydrated = await hydrateEnrollmentResults(token, instituteId, papers, rows);
    for (const enrollmentResult of hydrated) {
      items.push({ exam, enrollment_result: enrollmentResult });
    }
  }

  const total = items.length;
  return {
    results: items.slice(filters.offset, filters.offset + filters.limit),
    total,
  };
}

export async function getStudentPublishedExamResult(
  token: string,
  instituteId: string,
  studentId: string,
  examId: string,
) {
  const exam = await getExamRecord(token, instituteId, examId);
  if (!exam || exam.status !== 'completed' || !exam.results_published_at) {
    return null;
  }

  const db = userDb(token);
  const { data: enrollments, error: enrollError } = await db
    .from('student_enrollments')
    .select('id')
    .eq('institute_id', instituteId)
    .eq('student_id', studentId);
  if (enrollError) mapAcademicPgError(enrollError);
  const enrollmentIds = (enrollments ?? []).map((e) => e.id);
  if (!enrollmentIds.length) return null;

  const papers = await fetchExamPapers(token, instituteId, exam.id);
  const rows = (await fetchAllResultsForPapers(token, instituteId, papers.map((p) => p.id))).filter((r) =>
    enrollmentIds.includes(r.enrollment_id),
  );
  if (!rows.length) return null;

  const hydrated = await hydrateEnrollmentResults(token, instituteId, papers, rows);
  return { exam, enrollments: hydrated };
}

export const enterMarks = (token: string, instituteId: string, examId: string, entries: MarkEntryInput[]) =>
  mutateResults(token, instituteId, 'enter_marks', examId, { entries });

export const reviewResults = (token: string, instituteId: string, examId: string, resultIds?: string[]) =>
  mutateResults(token, instituteId, 'review_results', examId, resultIds ? { result_ids: resultIds } : {});

export const publishResults = (token: string, instituteId: string, examId: string, reason?: string | null) =>
  mutateResults(token, instituteId, 'publish_results', examId, reason !== undefined ? { reason } : {});

export const correctResult = (
  token: string,
  instituteId: string,
  examId: string,
  resultId: string,
  input: CorrectResultInput,
) => mutateResults(token, instituteId, 'correct_result', examId, { result_id: resultId, ...input });
