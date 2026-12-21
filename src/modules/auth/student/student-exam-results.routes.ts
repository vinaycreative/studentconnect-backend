import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { evaluateEnrollmentResult, type PaperCalculationInput } from '../../academic/exam-results/exam-results.calculator.js';
import { isResultVisible, type ResultVisibility } from '../../academic/exam-attempts/visibility.js';

const uuid = z.uuid();
const querySchema = z.object({
  course_id: uuid.optional(), subject_id: uuid.optional(), exam_type: z.string().trim().min(1).max(80).optional(),
  from_date: z.iso.date().optional(), to_date: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, { path: ['to_date'], message: 'to_date must be on or after from_date' });

const fail = () => new AppError(500, 'STUDENT_EXAM_RESULTS_FAILED', 'Unable to load examination results');
type ResultRecord = { id: string; exam_subject_id: string; enrollment_id: string; batch_assignment_id: string; attendance_status: string; marks_obtained: number | null; source_attempt_id: string | null };
type PaperRecord = { id: string; exam_id: string; subject_id: string | null; title: string; max_marks: number; passing_marks: number | null; sort_order: number };
type ExamRecord = { id: string; name: string; exam_type: string; status: string; start_date: string; end_date: string; delivery_mode: string; purpose: string; result_visibility: string; answer_visibility: string; availability_ends_at: string | null; results_published_at: string | null };

const loadAcademicLabels = async (instituteId: string, enrollments: Array<{ id: string; course_id: string }>, records: Array<{ batch_assignment_id: string }>) => {
  const db = adminDb();
  const assignmentIds = [...new Set(records.map((row) => row.batch_assignment_id))];
  const [{ data: courses, error: courseError }, { data: assignments, error: assignmentError }] = await Promise.all([
    db.from('academic_courses').select('id,name,code').eq('institute_id', instituteId).in('id', [...new Set(enrollments.map((row) => row.course_id))]),
    assignmentIds.length ? db.from('student_batch_assignments').select('id,batch_id').eq('institute_id', instituteId).in('id', assignmentIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (courseError || assignmentError) throw fail();
  const batchIds = [...new Set((assignments ?? []).map((row) => row.batch_id))];
  const { data: batches, error: batchError } = batchIds.length ? await db.from('academic_batches').select('id,name,code').eq('institute_id', instituteId).in('id', batchIds) : { data: [], error: null };
  if (batchError) throw fail();
  const courseById = new Map((courses ?? []).map((row) => [row.id, row]));
  const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
  const batchByAssignmentId = new Map((assignments ?? []).map((row) => [row.id, batchById.get(row.batch_id) ?? null]));
  return { courseById, batchByAssignmentId };
};

export const createStudentExamResultsRouter = (): Router => {
  const router = Router({ mergeParams: true });

  router.get('/institutes/:instituteId/exam-results', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const studentId = req.studentInstituteContext!.studentId;
    const filters = querySchema.parse(req.query); const db = adminDb();
    const { data: enrollments, error: enrollmentError } = await db.from('student_enrollments').select('id,course_id').eq('institute_id', instituteId).eq('student_id', studentId);
    if (enrollmentError) throw fail();
    const enrollmentRows = enrollments ?? []; const enrollmentIds = enrollmentRows.map((row) => row.id);
    if (!enrollmentIds.length) return res.json({ data: { results: [] }, pagination: { total: 0, limit: filters.limit, offset: filters.offset } });
    const { data: roster, error: rosterError } = await db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id,batch_assignment_id,attendance_status,marks_obtained,source_attempt_id').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds);
    if (rosterError) throw fail();
    const records = (roster ?? []) as ResultRecord[]; const paperIds = [...new Set(records.map((row) => row.exam_subject_id))];
    if (!paperIds.length) return res.json({ data: { results: [] }, pagination: { total: 0, limit: filters.limit, offset: filters.offset } });
    const { data: papers, error: paperError } = await db.from('academic_exam_subjects').select('id,exam_id,subject_id,title,max_marks,passing_marks,sort_order').eq('institute_id', instituteId).in('id', paperIds);
    if (paperError) throw fail();
    const paperRows = (papers ?? []) as PaperRecord[]; const examIds = [...new Set(paperRows.map((row) => row.exam_id))];
    const { data: exams, error: examError } = await db.from('academic_exams').select('id,name,exam_type,status,start_date,end_date,delivery_mode,purpose,result_visibility,answer_visibility,availability_ends_at,results_published_at').eq('institute_id', instituteId).in('id', examIds).neq('status', 'draft');
    if (examError) throw fail();
    const examRows = (exams ?? []) as ExamRecord[];
    const courseByEnrollment = new Map(enrollmentRows.map((row) => [row.id, row.course_id]));
    const { courseById, batchByAssignmentId } = await loadAcademicLabels(instituteId, enrollmentRows, records);
    const results: Array<Record<string, unknown> & { sort_date: string }> = [];

    for (const exam of examRows) {
      const examPapers = paperRows.filter((paper) => paper.exam_id === exam.id);
      const examRoster = records.filter((record) => examPapers.some((paper) => paper.id === record.exam_subject_id));
      if (exam.delivery_mode === 'offline') {
        if (exam.status !== 'completed' || !exam.results_published_at) continue;
        const grouped = new Map<string, ResultRecord[]>();
        for (const row of examRoster) grouped.set(row.enrollment_id, [...(grouped.get(row.enrollment_id) ?? []), row]);
        for (const [enrollmentId, rows] of grouped) {
          const courseId = courseByEnrollment.get(enrollmentId);
          if ((filters.course_id && courseId !== filters.course_id) || (filters.subject_id && !rows.some((row) => examPapers.find((paper) => paper.id === row.exam_subject_id)?.subject_id === filters.subject_id))) continue;
          const inputs: PaperCalculationInput[] = rows.flatMap((row) => {
            const paper = examPapers.find((item) => item.id === row.exam_subject_id); if (!paper) return [];
            return [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order, result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }];
          });
          const calculated = evaluateEnrollmentResult(inputs);
          const batch = batchByAssignmentId.get(rows[0]?.batch_assignment_id ?? '') ?? null;
          results.push({ id: `${exam.id}:${enrollmentId}`, exam_id: exam.id, enrollment_id: enrollmentId, title: exam.name, examination_type: 'offline', exam_type: exam.exam_type, course_id: courseId, course: courseId ? courseById.get(courseId) ?? null : null, batch, subject_id: filters.subject_id ?? null, examination_date: exam.start_date, obtained_marks: calculated.total_obtained_marks, maximum_marks: calculated.total_max_marks, percentage: calculated.percentage, grade: null, result_status: calculated.result_status, publication_status: 'published', published_at: exam.results_published_at, papers: calculated.papers.map((paper) => ({ subject_id: paper.subject_id, title: paper.title, obtained_marks: paper.effective_obtained_marks, maximum_marks: paper.counted_in_totals ? paper.max_marks : null, outcome: paper.outcome })), sort_date: exam.start_date });
        }
      } else if (exam.delivery_mode === 'online' && exam.purpose === 'competitive') {
        const rosterEnrollmentIds = new Set(examRoster.map((row) => row.enrollment_id));
        const { data: attempts, error: attemptError } = await db.from('academic_exam_attempts').select('id,enrollment_id,attempt_number,status,started_at,submitted_at,evaluated_at,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage').eq('institute_id', instituteId).eq('exam_id', exam.id).eq('student_id', studentId).in('enrollment_id', enrollmentIds).in('status', ['evaluated', 'expired']);
        if (attemptError) throw fail();
        for (const attempt of attempts ?? []) {
          const courseId = courseByEnrollment.get(attempt.enrollment_id);
          if (!rosterEnrollmentIds.has(attempt.enrollment_id) || (filters.course_id && courseId !== filters.course_id) || (filters.subject_id && !examPapers.some((paper) => paper.subject_id === filters.subject_id)) || !isResultVisible(exam, exam.result_visibility as ResultVisibility, true)) continue;
          const sourceRows = records.filter((row) => row.enrollment_id === attempt.enrollment_id && row.source_attempt_id === attempt.id);
          const calculated = evaluateEnrollmentResult(sourceRows.flatMap((row) => { const paper = examPapers.find((item) => item.id === row.exam_subject_id); return paper ? [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order, result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }] : []; }));
          const batch = batchByAssignmentId.get(sourceRows[0]?.batch_assignment_id ?? '') ?? null;
          results.push({ id: attempt.id, exam_id: exam.id, attempt_id: attempt.id, enrollment_id: attempt.enrollment_id, attempt_number: attempt.attempt_number, title: exam.name, examination_type: 'online_competitive', exam_type: exam.exam_type, course_id: courseId, course: courseId ? courseById.get(courseId) ?? null : null, batch, subject_id: filters.subject_id ?? null, examination_date: attempt.submitted_at ?? exam.start_date, obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks, percentage: attempt.percentage, grade: null, result_status: calculated.papers.length ? calculated.result_status : null, publication_status: exam.results_published_at ? 'published' : 'individual_score_available', published_at: exam.results_published_at, attempt_summary: { status: attempt.status, started_at: attempt.started_at, submitted_at: attempt.submitted_at, evaluated_at: attempt.evaluated_at, total_questions: attempt.total_questions, attempted_questions: attempt.attempted_questions, correct_answers: attempt.correct_answers, incorrect_answers: attempt.incorrect_answers, unanswered_questions: attempt.unanswered_questions }, sort_date: attempt.submitted_at ?? exam.start_date });
        }
      }
    }
    const filtered = results.filter((row) => (!filters.exam_type || row.exam_type === filters.exam_type)
      && (!filters.from_date || row.sort_date.slice(0, 10) >= filters.from_date) && (!filters.to_date || row.sort_date.slice(0, 10) <= filters.to_date));
    filtered.sort((a, b) => b.sort_date.localeCompare(a.sort_date) || String(a.id).localeCompare(String(b.id)));
    const total = filtered.length; const page = filtered.slice(filters.offset, filters.offset + filters.limit).map(({ sort_date: _sortDate, ...row }) => row);
    res.json({ data: { results: page }, pagination: { total, limit: filters.limit, offset: filters.offset } });
  });

  router.get('/institutes/:instituteId/exam-results/:examId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId); const studentId = req.studentInstituteContext!.studentId; const db = adminDb();
    const { data: exam, error } = await db.from('academic_exams').select('id,name,exam_type,status,start_date,end_date,delivery_mode,purpose,result_visibility,availability_ends_at,results_published_at').eq('institute_id', instituteId).eq('id', examId).neq('status', 'draft').maybeSingle();
    if (error) throw fail(); if (!exam) throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
    const { data: enrollments, error: enrollError } = await db.from('student_enrollments').select('id,course_id').eq('institute_id', instituteId).eq('student_id', studentId);
    if (enrollError) throw fail(); const enrollmentIds = (enrollments ?? []).map((row) => row.id);
    const { data: papers, error: papersError } = await db.from('academic_exam_subjects').select('id,subject_id,title,max_marks,passing_marks,sort_order').eq('institute_id', instituteId).eq('exam_id', examId).order('sort_order');
    if (papersError) throw fail(); const paperRows = papers ?? [];
    if (exam.delivery_mode === 'offline') {
      if (exam.status !== 'completed' || !exam.results_published_at) throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
      const { data: records, error: resultError } = enrollmentIds.length ? await db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id,batch_assignment_id,attendance_status,marks_obtained').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).in('exam_subject_id', paperRows.map((row) => row.id)) : { data: [], error: null };
      if (resultError) throw fail(); if (!records?.length) throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
      const { courseById, batchByAssignmentId } = await loadAcademicLabels(instituteId, enrollments ?? [], records);
      const grouped = new Map<string, typeof records>(); for (const row of records) grouped.set(row.enrollment_id, [...(grouped.get(row.enrollment_id) ?? []), row]);
      const enrollmentById = new Map((enrollments ?? []).map((row) => [row.id, row]));
      const results = [...grouped].map(([enrollmentId, rows]) => {
        const calculated = evaluateEnrollmentResult(rows.flatMap((row) => { const paper = paperRows.find((item) => item.id === row.exam_subject_id); return paper ? [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order, result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }] : []; }));
        const courseId = enrollmentById.get(enrollmentId)?.course_id ?? null; const batch = batchByAssignmentId.get(rows[0]?.batch_assignment_id ?? '') ?? null;
        return { enrollment_id: enrollmentId, course_id: courseId, course: courseId ? courseById.get(courseId) ?? null : null, batch, obtained_marks: calculated.total_obtained_marks, maximum_marks: calculated.total_max_marks, percentage: calculated.percentage, grade: null, result_status: calculated.result_status, publication_status: 'published', published_at: exam.results_published_at, papers: calculated.papers.map((paper) => ({ subject_id: paper.subject_id, title: paper.title, obtained_marks: paper.effective_obtained_marks, maximum_marks: paper.counted_in_totals ? paper.max_marks : null, outcome: paper.outcome })) };
      });
      res.json({ data: { examination: { id: exam.id, title: exam.name, exam_type: exam.exam_type, examination_date: exam.start_date }, results } }); return;
    }
    if (exam.delivery_mode === 'online' && exam.purpose === 'competitive') {
      const { data: attempts, error: attemptError } = enrollmentIds.length ? await db.from('academic_exam_attempts').select('id,enrollment_id,attempt_number,status,started_at,deadline_at,submitted_at,evaluated_at,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage').eq('institute_id', instituteId).eq('exam_id', examId).eq('student_id', studentId).in('enrollment_id', enrollmentIds).in('status', ['evaluated', 'expired']).order('attempt_number', { ascending: false }) : { data: [], error: null };
      if (attemptError) throw fail(); const visible = isResultVisible(exam, exam.result_visibility as ResultVisibility, Boolean(attempts?.length));
      if (!visible || !attempts?.length) throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
      const { data: sources, error: sourceError } = await db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id,batch_assignment_id,marks_obtained,attendance_status,source_attempt_id').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).in('exam_subject_id', paperRows.map((row) => row.id));
      if (sourceError) throw fail();
      const sourceRows = sources ?? []; const rosteredAttemptIds = new Set(sourceRows.map((row) => row.source_attempt_id).filter((id): id is string => Boolean(id)));
      const ownedAttempts = (attempts ?? []).filter((attempt) => rosteredAttemptIds.has(attempt.id));
      if (!ownedAttempts.length) throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
      const { courseById, batchByAssignmentId } = await loadAcademicLabels(instituteId, enrollments ?? [], sourceRows);
      const enrollmentById = new Map((enrollments ?? []).map((row) => [row.id, row]));
      res.json({ data: { examination: { id: exam.id, title: exam.name, exam_type: exam.exam_type, examination_date: exam.start_date }, results: ownedAttempts.map((attempt) => {
        const attemptRows = sourceRows.filter((row) => row.enrollment_id === attempt.enrollment_id && row.source_attempt_id === attempt.id);
        const calculated = evaluateEnrollmentResult(attemptRows.flatMap((row) => { const paper = paperRows.find((item) => item.id === row.exam_subject_id); return paper ? [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order, result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }] : []; }));
        const courseId = enrollmentById.get(attempt.enrollment_id)?.course_id ?? null; const batch = batchByAssignmentId.get(attemptRows[0]?.batch_assignment_id ?? '') ?? null;
        return { attempt_id: attempt.id, enrollment_id: attempt.enrollment_id, attempt_number: attempt.attempt_number, course_id: courseId, course: courseId ? courseById.get(courseId) ?? null : null, batch, obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks, percentage: attempt.percentage, grade: null, result_status: calculated.papers.length ? calculated.result_status : null, publication_status: exam.results_published_at ? 'published' : 'individual_score_available', published_at: exam.results_published_at, attempt_summary: { status: attempt.status, started_at: attempt.started_at, deadline_at: attempt.deadline_at, submitted_at: attempt.submitted_at, evaluated_at: attempt.evaluated_at, total_questions: attempt.total_questions, attempted_questions: attempt.attempted_questions, correct_answers: attempt.correct_answers, incorrect_answers: attempt.incorrect_answers, unanswered_questions: attempt.unanswered_questions }, papers: calculated.papers.map((paper) => ({ subject_id: paper.subject_id, title: paper.title, obtained_marks: paper.effective_obtained_marks, maximum_marks: paper.counted_in_totals ? paper.max_marks : null, outcome: paper.outcome })) };
      }) } }); return;
    }
    throw new AppError(404, 'STUDENT_EXAM_RESULT_NOT_FOUND', 'Examination result not found');
  });

  return router;
};

export const studentExamResultsRouter = createStudentExamResultsRouter();
