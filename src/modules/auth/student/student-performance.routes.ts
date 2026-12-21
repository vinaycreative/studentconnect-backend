import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { studentAttendanceHistory, studentAttendanceSummary } from '../../academic/attendance/attendance.repository.js';
import { evaluateEnrollmentResult, type PaperCalculationInput } from '../../academic/exam-results/exam-results.calculator.js';
import { isResultVisible, type ResultVisibility } from '../../academic/exam-attempts/visibility.js';
import { studentLocalDateAt } from './student-academic.helpers.js';

const uuid = z.uuid();
const filtersSchema = z.object({
  course_id: uuid.optional(), from_date: z.iso.date().optional(), to_date: z.iso.date().optional(),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, {
  path: ['to_date'], message: 'to_date must be on or after from_date',
});
const fail = () => new AppError(500, 'STUDENT_PERFORMANCE_LOOKUP_FAILED', 'Unable to load academic performance');
const percent = (obtained: number, maximum: number) => maximum > 0 ? Number((obtained * 100 / maximum).toFixed(2)) : null;
const monthAt = (instant: string, timezone: string) => studentLocalDateAt(instant, timezone).slice(0, 7);

type Enrollment = { id: string; course_id: string; branch_id: string; enrollment_code: string; status: string; admission_date: string; start_date: string | null; expected_end_date: string | null; completed_at: string | null; cancelled_at: string | null };
type BatchAssignment = { id: string; enrollment_id: string; batch_id: string; start_date: string; end_date: string | null };
type Assignment = { id: string; subject_id: string | null; status: string; title: string; max_marks: number | null; due_at: string | null; published_at: string | null };
type Submission = { id: string; assignment_id: string; enrollment_id: string; status: string; submitted_at: string; marks_obtained: number | null; evaluated_at: string | null };
type ExamResult = { id: string; exam_subject_id: string; enrollment_id: string; batch_assignment_id: string; attendance_status: string; marks_obtained: number | null; source_attempt_id: string | null };
type ExamPaper = { id: string; exam_id: string; subject_id: string | null; title: string; max_marks: number; passing_marks: number | null; sort_order: number };
type Exam = { id: string; name: string; purpose: string; delivery_mode: string; status: string; exam_type: string; start_date: string; end_date: string; results_published_at: string | null; availability_ends_at: string | null; result_visibility: string };

export const createStudentPerformanceRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const load = async (instituteId: string, studentId: string, filters: z.infer<typeof filtersSchema>) => {
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: enrollmentRows, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,timezone').eq('id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id,enrollment_code,status,admission_date,start_date,expected_end_date,completed_at,cancelled_at').eq('institute_id', instituteId).eq('student_id', studentId),
    ]);
    if (instituteError || enrollmentError || !institute) throw fail();
    const enrollments = ((enrollmentRows ?? []) as Enrollment[]).filter((row) => !filters.course_id || row.course_id === filters.course_id);
    const enrollmentIds = enrollments.map((row) => row.id);
    if (!enrollmentIds.length) return { institute, enrollments, batches: [] as BatchAssignment[], courses: [], assignments: [], submissions: [], results: [], papers: [], exams: [], attempts: [] };

    const [{ data: batchRows, error: batchError }, { data: courseRows, error: courseError }, { data: resultRows, error: resultError }, { data: attemptRows, error: attemptError }] = await Promise.all([
      db.from('student_batch_assignments').select('id,enrollment_id,batch_id,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds),
      db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', [...new Set(enrollments.map((row) => row.course_id))]),
      db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id,batch_assignment_id,attendance_status,marks_obtained,source_attempt_id').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds),
      db.from('academic_exam_attempts').select('id,exam_id,enrollment_id,status,obtained_marks,maximum_marks,correct_answers,incorrect_answers,unanswered_questions,percentage,submitted_at,created_at,academic_exams!inner(name,purpose,result_visibility,availability_ends_at,results_published_at,status)').eq('institute_id', instituteId).eq('student_id', studentId).eq('academic_exams.purpose', 'practice').order('created_at', { ascending: false }),
    ]);
    if (batchError || courseError || resultError || attemptError) throw fail();
    const batches = (batchRows ?? []) as BatchAssignment[];
    const results = (resultRows ?? []) as ExamResult[];
    const attempts = (attemptRows ?? []).filter((attempt) => enrollmentIds.includes(attempt.enrollment_id)
      && (!filters.from_date || studentLocalDateAt(attempt.submitted_at ?? attempt.created_at, institute.timezone) >= filters.from_date)
      && (!filters.to_date || studentLocalDateAt(attempt.submitted_at ?? attempt.created_at, institute.timezone) <= filters.to_date));

    const targetQueries = await Promise.all([
      db.from('academic_assignment_targets').select('assignment_id,enrollment_id,batch_id').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds),
      batches.length ? db.from('academic_assignment_targets').select('assignment_id,enrollment_id,batch_id').eq('institute_id', instituteId).in('batch_id', [...new Set(batches.map((row) => row.batch_id))]) : Promise.resolve({ data: [], error: null }),
    ]);
    if (targetQueries.some((result) => result.error)) throw fail();
    const targets = [...(targetQueries[0].data ?? []), ...(targetQueries[1].data ?? [])];
    const targetAssignmentIds = [...new Set(targets.map((target) => target.assignment_id))];
    const [{ data: assignmentRows, error: assignmentError }, { data: submissionRows, error: submissionError }] = await Promise.all([
      targetAssignmentIds.length ? db.from('academic_assignments').select('id,subject_id,status,title,max_marks,due_at,published_at').eq('institute_id', instituteId).in('status', ['published', 'closed']).in('id', targetAssignmentIds) : Promise.resolve({ data: [], error: null }),
      db.from('academic_student_assignment_submissions').select('id,assignment_id,enrollment_id,status,submitted_at,marks_obtained,evaluated_at').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds),
    ]);
    if (assignmentError || submissionError) throw fail();
    const assignments = (assignmentRows ?? []) as Assignment[];
    const submissions = (submissionRows ?? []) as Submission[];
    const eligibleAssignments = assignments.flatMap((assignment) => {
      if (!assignment.published_at) return [];
      const date = studentLocalDateAt(assignment.published_at, institute.timezone);
      if ((filters.from_date && date < filters.from_date) || (filters.to_date && date > filters.to_date)) return [];
      const matching = enrollments.filter((enrollment) => (targets as Array<{ assignment_id: string; enrollment_id: string | null; batch_id: string | null }>).some((target) =>
        target.assignment_id === assignment.id && (target.enrollment_id === enrollment.id || Boolean(target.batch_id && batches.some((batch) => batch.enrollment_id === enrollment.id && batch.batch_id === target.batch_id && batch.start_date <= date && (!batch.end_date || batch.end_date >= date))))));
      return matching.map((enrollment) => ({ assignment, enrollment }));
    });

    const paperIds = [...new Set(results.map((row) => row.exam_subject_id))];
    const { data: paperRows, error: paperError } = paperIds.length ? await db.from('academic_exam_subjects').select('id,exam_id,subject_id,title,max_marks,passing_marks,sort_order').eq('institute_id', instituteId).in('id', paperIds) : { data: [], error: null };
    if (paperError) throw fail();
    const papers = (paperRows ?? []) as ExamPaper[];
    const examIds = [...new Set(papers.map((row) => row.exam_id))];
    const { data: examRows, error: examError } = examIds.length ? await db.from('academic_exams').select('id,name,purpose,delivery_mode,status,exam_type,start_date,end_date,results_published_at,availability_ends_at,result_visibility').eq('institute_id', instituteId).in('id', examIds) : { data: [], error: null };
    if (examError) throw fail();
    const exams = (examRows ?? []) as Exam[];
    const publishedResults = results.filter((row) => {
      const exam = exams.find((item) => papers.some((paper) => paper.id === row.exam_subject_id && paper.exam_id === item.id));
      if (!exam || exam.purpose === 'practice') return false;
      if (exam.delivery_mode === 'offline') return exam.status === 'completed' && Boolean(exam.results_published_at);
      return exam.purpose === 'competitive' && isResultVisible(exam, exam.result_visibility as ResultVisibility, true);
    });
    const visibleAttempts = attempts.filter((attempt) => ['evaluated', 'expired'].includes(attempt.status)
      && isResultVisible(attempt.academic_exams, attempt.academic_exams.result_visibility as ResultVisibility, true));
    return { institute, enrollments, batches, courses: courseRows ?? [], assignments: eligibleAssignments, submissions, results: publishedResults, papers, exams, attempts, visibleAttempts };
  };

  const build = async (instituteId: string, studentId: string, filters: z.infer<typeof filtersSchema>) => {
    const data = await load(instituteId, studentId, filters);
    const courseMap = new Map(data.courses.map((course) => [course.id, course]));
    const batchIds = [...new Set(data.batches.map((row) => row.batch_id))];
    const { data: batchRows, error: batchError } = batchIds.length ? await adminDb().from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds) : { data: [], error: null };
    if (batchError) throw fail();
    const batchMap = new Map((batchRows ?? []).map((batch) => [batch.id, batch]));
    const attendance = await studentAttendanceSummary(instituteId, studentId, filters);
    const examRowsByEnrollment = new Map<string, Array<{ exam: Exam; calculation: ReturnType<typeof evaluateEnrollmentResult>; papers: ExamPaper[] }>>();
    for (const enrollment of data.enrollments) {
      const enrollmentResults = data.results.filter((row) => row.enrollment_id === enrollment.id);
      const group = new Map<string, ExamResult[]>();
      for (const row of enrollmentResults) {
        const paper = data.papers.find((item) => item.id === row.exam_subject_id);
        const exam = paper ? data.exams.find((item) => item.id === paper.exam_id) : undefined;
        if (!paper || !exam) continue;
        const date = exam.start_date;
        if ((filters.from_date && exam.end_date < filters.from_date) || (filters.to_date && date > filters.to_date)) continue;
        group.set(exam.id, [...(group.get(exam.id) ?? []), row]);
      }
      const values = [...group].flatMap(([examId, rows]) => {
        const exam = data.exams.find((item) => item.id === examId)!;
        const paperRows = rows.flatMap((row) => {
          const paper = data.papers.find((item) => item.id === row.exam_subject_id);
          return paper ? [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order, result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }] : [];
        });
        return paperRows.length ? [{ exam, calculation: evaluateEnrollmentResult(paperRows), papers: rows.flatMap((row) => { const paper = data.papers.find((item) => item.id === row.exam_subject_id); return paper ? [paper] : []; }) }] : [];
      });
      examRowsByEnrollment.set(enrollment.id, values);
    }
    const courses = data.enrollments.map((enrollment) => {
      const relevantAssignments = data.assignments.filter((row) => row.enrollment.id === enrollment.id);
      const ownSubmissions = relevantAssignments.flatMap(({ assignment }) => data.submissions.filter((submission) => submission.assignment_id === assignment.id && submission.enrollment_id === enrollment.id).map((submission) => ({ assignment, submission })));
      const evaluated = ownSubmissions.filter(({ assignment, submission }) => submission.status === 'evaluated' && assignment.max_marks !== null);
      const assignedMarks = evaluated.reduce((sum, item) => sum + Number(item.submission.marks_obtained ?? 0), 0);
      const assignmentMax = evaluated.reduce((sum, item) => sum + Number(item.assignment.max_marks ?? 0), 0);
      const assignmentCompletion = relevantAssignments.length ? Number((ownSubmissions.length * 100 / relevantAssignments.length).toFixed(2)) : null;
      const examHistory = examRowsByEnrollment.get(enrollment.id) ?? [];
      const coursePractice = (data.visibleAttempts ?? []).filter((attempt) => attempt.enrollment_id === enrollment.id);
      return {
        enrollment_id: enrollment.id, enrollment_code: enrollment.enrollment_code, enrollment_status: enrollment.status,
        course: courseMap.get(enrollment.course_id) ?? null,
        batch_assignments: data.batches.filter((row) => row.enrollment_id === enrollment.id).map((row) => ({ ...row, batch: batchMap.get(row.batch_id) ?? null })),
        attendance: attendance.courses.find((row) => row.id === enrollment.course_id) ?? null,
        subject_attendance: attendance.subjects,
        assignments: { eligible: relevantAssignments.length, submitted: ownSubmissions.length, pending: Math.max(0, relevantAssignments.length - ownSubmissions.length), evaluated: evaluated.length, awarded_marks: assignedMarks, maximum_marks: assignmentMax, grading_percentage: percent(assignedMarks, assignmentMax), completion_percentage: assignmentCompletion },
        assignment_subjects: [...new Set(relevantAssignments.map((row) => row.assignment.subject_id).filter((id): id is string => Boolean(id)))].map((subjectId) => {
          const subjectAssignments = relevantAssignments.filter((row) => row.assignment.subject_id === subjectId);
          const subjectSubmissions = subjectAssignments.flatMap(({ assignment }) => data.submissions.filter((submission) => submission.assignment_id === assignment.id && submission.enrollment_id === enrollment.id).map((submission) => ({ assignment, submission })));
          const subjectEvaluated = subjectSubmissions.filter(({ assignment, submission }) => submission.status === 'evaluated' && assignment.max_marks !== null);
          const awarded = subjectEvaluated.reduce((sum, row) => sum + Number(row.submission.marks_obtained ?? 0), 0);
          const maximum = subjectEvaluated.reduce((sum, row) => sum + Number(row.assignment.max_marks ?? 0), 0);
          return { subject_id: subjectId, eligible: subjectAssignments.length, submitted: subjectSubmissions.length, evaluated: subjectEvaluated.length, awarded_marks: awarded, maximum_marks: maximum, grading_percentage: percent(awarded, maximum), completion_percentage: subjectAssignments.length ? percent(subjectSubmissions.length, subjectAssignments.length) : null };
        }),
        assignment_subject_trends: [...new Set(relevantAssignments.map((row) => row.assignment.subject_id).filter((id): id is string => Boolean(id)))].map((subjectId) => {
          const groups = new Map<string, { eligible: number; submitted: number }>();
          for (const row of relevantAssignments.filter((item) => item.assignment.subject_id === subjectId)) {
            const month = row.assignment.published_at ? monthAt(row.assignment.published_at, data.institute.timezone) : null;
            if (!month) continue;
            const value = groups.get(month) ?? { eligible: 0, submitted: 0 }; value.eligible += 1;
            if (data.submissions.some((submission) => submission.assignment_id === row.assignment.id && submission.enrollment_id === enrollment.id)) value.submitted += 1;
            groups.set(month, value);
          }
          return { subject_id: subjectId, months: [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, ...value, percentage: value.eligible ? percent(value.submitted, value.eligible) : null })) };
        }),
        examinations: { result_count: examHistory.length, obtained_marks: examHistory.reduce((sum, row) => sum + (row.calculation.total_obtained_marks ?? 0), 0), maximum_marks: examHistory.reduce((sum, row) => sum + (row.calculation.total_max_marks ?? 0), 0), results: examHistory.map((row) => ({ exam_id: row.exam.id, title: row.exam.name, exam_type: row.exam.exam_type, date: row.exam.start_date, obtained_marks: row.calculation.total_obtained_marks, maximum_marks: row.calculation.total_max_marks, percentage: row.calculation.percentage, result_status: row.calculation.result_status, subjects: row.calculation.papers.map((paper) => ({ subject_id: paper.subject_id, title: paper.title, obtained_marks: paper.effective_obtained_marks, maximum_marks: paper.counted_in_totals ? paper.max_marks : null, outcome: paper.outcome })) })) },
        practice: { completed_attempts: coursePractice.length, latest_percentage: coursePractice[0]?.percentage ?? null, best_percentage: coursePractice.length ? Math.max(...coursePractice.map((row) => Number(row.percentage ?? 0))) : null },
      };
    });
    const allPractice = data.visibleAttempts ?? [];
    const correct = allPractice.reduce((sum, row) => sum + Number(row.correct_answers ?? 0), 0);
    const incorrect = allPractice.reduce((sum, row) => sum + Number(row.incorrect_answers ?? 0), 0);
    const percentages = allPractice.map((row) => Number(row.percentage ?? 0));

    const attendanceTrend: Array<{ date: string; subject_id: string | null; course_id: string | null; attended: number; eligible_marks: number }> = [];
    for (let offset = 0; ; offset += 100) {
      const page = await studentAttendanceHistory(instituteId, studentId, 'lecture', { ...filters, limit: 100, offset });
      attendanceTrend.push(...page.records.map((row) => ({ date: row.attendance_date, subject_id: row.lecture?.subject?.id ?? null, course_id: row.course?.id ?? null, attended: row.status === 'present' || row.status === 'late' ? 1 : 0, eligible_marks: row.status === 'present' || row.status === 'late' || row.status === 'absent' ? 1 : 0 })));
      if (page.records.length < 100) break;
    }
    const attendanceByMonth = new Map<string, { attended: number; eligible_marks: number }>();
    for (const row of attendanceTrend) { const month = row.date.slice(0, 7); const current = attendanceByMonth.get(month) ?? { attended: 0, eligible_marks: 0 }; current.attended += row.attended; current.eligible_marks += row.eligible_marks; attendanceByMonth.set(month, current); }
    const assignmentTrend = new Map<string, { eligible: number; submitted: number }>();
    for (const row of data.assignments) { const month = row.assignment.published_at ? monthAt(row.assignment.published_at, data.institute.timezone) : null; if (!month) continue; const value = assignmentTrend.get(month) ?? { eligible: 0, submitted: 0 }; value.eligible += 1; if (data.submissions.some((submission) => submission.assignment_id === row.assignment.id && submission.enrollment_id === row.enrollment.id)) value.submitted += 1; assignmentTrend.set(month, value); }
    const examTrend = courses.flatMap((course) => course.examinations.results.map((row) => ({ date: row.date, course_id: course.course?.id ?? null, percentage: row.percentage })));
    const practiceTrend = allPractice.map((row) => ({ date: row.submitted_at ?? row.created_at, enrollment_id: row.enrollment_id, percentage: row.percentage }));

    return {
      timezone: data.institute.timezone,
      courses,
      overall: {
        enrollment_count: courses.length,
        attendance_percentage: attendance.lectures.attendance_percentage,
        assignments: { eligible: courses.reduce((sum, row) => sum + row.assignments.eligible, 0), submitted: courses.reduce((sum, row) => sum + row.assignments.submitted, 0), completion_percentage: (() => { const total = courses.reduce((sum, row) => sum + row.assignments.eligible, 0); return total ? percent(courses.reduce((sum, row) => sum + row.assignments.submitted, 0), total) : null; })() },
        examinations: { result_count: courses.reduce((sum, row) => sum + row.examinations.result_count, 0), obtained_marks: courses.reduce((sum, row) => sum + row.examinations.obtained_marks, 0), maximum_marks: courses.reduce((sum, row) => sum + row.examinations.maximum_marks, 0) },
        practice: { practice_test_count: new Set(allPractice.map((row) => row.exam_id)).size, attempt_count: (data.attempts ?? []).length, completed_attempt_count: allPractice.length, average_percentage: percentages.length ? Number((percentages.reduce((sum, value) => sum + value, 0) / percentages.length).toFixed(2)) : null, latest_percentage: allPractice[0]?.percentage ?? null, best_percentage: percentages.length ? Math.max(...percentages) : null, accuracy_percentage: correct + incorrect ? percent(correct, correct + incorrect) : null, recent_attempts: allPractice.slice(0, 20).map((attempt) => ({ exam_id: attempt.exam_id, enrollment_id: attempt.enrollment_id, status: attempt.status, submitted_at: attempt.submitted_at, obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks, correct_answers: attempt.correct_answers, incorrect_answers: attempt.incorrect_answers, unanswered_questions: attempt.unanswered_questions, percentage: attempt.percentage })) },
      },
      trends: {
        attendance: [...attendanceByMonth].sort(([a], [b]) => a.localeCompare(b)).map(([month, row]) => ({ month, attended: row.attended, eligible_marks: row.eligible_marks, percentage: row.eligible_marks ? percent(row.attended, row.eligible_marks) : null })),
        attendance_by_subject: [...new Set(attendanceTrend.map((row) => row.subject_id).filter((id): id is string => Boolean(id)))].map((subjectId) => {
          const groups = new Map<string, { attended: number; eligible_marks: number }>();
          for (const row of attendanceTrend.filter((item) => item.subject_id === subjectId)) { const month = row.date.slice(0, 7); const value = groups.get(month) ?? { attended: 0, eligible_marks: 0 }; value.attended += row.attended; value.eligible_marks += row.eligible_marks; groups.set(month, value); }
          return { subject_id: subjectId, months: [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, ...value, percentage: value.eligible_marks ? percent(value.attended, value.eligible_marks) : null })) };
        }),
        assignment_completion: [...assignmentTrend].sort(([a], [b]) => a.localeCompare(b)).map(([month, row]) => ({ month, eligible: row.eligible, submitted: row.submitted, percentage: row.eligible ? percent(row.submitted, row.eligible) : null })),
        examinations: examTrend.sort((a, b) => a.date.localeCompare(b.date)),
        practice: practiceTrend,
      },
      recent_performance: [
        ...courses.flatMap((course) => course.examinations.results.map((row) => ({ kind: 'examination', date: row.date, course_id: course.course?.id ?? null, title: row.title, percentage: row.percentage }))),
        ...data.assignments.flatMap(({ assignment, enrollment }) => data.submissions.filter((submission) => submission.assignment_id === assignment.id && submission.enrollment_id === enrollment.id
          && (!filters.from_date || studentLocalDateAt(submission.submitted_at, data.institute.timezone) >= filters.from_date)
          && (!filters.to_date || studentLocalDateAt(submission.submitted_at, data.institute.timezone) <= filters.to_date))
          .map((submission) => ({ kind: 'assignment', date: submission.submitted_at, enrollment_id: submission.enrollment_id, assignment_id: submission.assignment_id, status: submission.status }))),
        ...allPractice.map((attempt) => ({ kind: 'practice_test', date: attempt.submitted_at ?? attempt.created_at, exam_id: attempt.exam_id, percentage: attempt.percentage })),
      ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10),
    };
  };

  router.get('/institutes/:instituteId/academic-performance', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const filters = filtersSchema.parse(req.query);
    const performance = await build(instituteId, req.studentInstituteContext!.studentId, filters);
    res.json({ data: { performance } });
  });

  router.get('/institutes/:instituteId/academic-performance/courses/:courseId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const courseId = uuid.parse(req.params.courseId);
    const performance = await build(instituteId, req.studentInstituteContext!.studentId, filtersSchema.parse({ ...req.query, course_id: courseId }));
    if (!performance.courses.length) throw new AppError(404, 'STUDENT_COURSE_NOT_FOUND', 'Course enrollment not found');
    res.json({ data: { course_performance: performance.courses, trends: performance.trends, timezone: performance.timezone } });
  });

  router.get('/institutes/:instituteId/academic-performance/subjects/:subjectId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const subjectId = uuid.parse(req.params.subjectId); const filters = filtersSchema.parse(req.query);
    const performance = await build(instituteId, req.studentInstituteContext!.studentId, filters);
    const db = adminDb(); const subjectCourseIds = [...new Set(performance.courses.map((row) => row.course?.id).filter((id): id is string => Boolean(id)))];
    const { data: links, error } = subjectCourseIds.length ? await db.from('academic_course_subjects').select('course_id').eq('institute_id', instituteId).eq('subject_id', subjectId).in('course_id', subjectCourseIds) : { data: [], error: null };
    if (error) throw fail();
    const courseIds = new Set((links ?? []).map((row) => row.course_id));
    const rows = performance.courses.filter((row) => row.course?.id && courseIds.has(row.course.id)).map((course) => ({
      enrollment_id: course.enrollment_id, course: course.course,
      attendance: course.subject_attendance.find((row) => row.id === subjectId) ?? null,
      assignments: course.assignment_subjects.find((row) => row.subject_id === subjectId) ?? { subject_id: subjectId, eligible: 0, submitted: 0, evaluated: 0, awarded_marks: 0, maximum_marks: 0, grading_percentage: null, completion_percentage: null },
      examination_results: course.examinations.results.flatMap((exam) => exam.subjects.filter((subject) => subject.subject_id === subjectId).map((subject) => ({ exam_id: exam.exam_id, date: exam.date, ...subject }))),
      trends: {
        attendance: performance.trends.attendance_by_subject.find((row) => row.subject_id === subjectId)?.months ?? [],
        assignments: course.assignment_subject_trends.find((row) => row.subject_id === subjectId)?.months ?? [],
        examinations: course.examinations.results.flatMap((exam) => exam.subjects.filter((subject) => subject.subject_id === subjectId).map((subject) => ({ date: exam.date, exam_id: exam.exam_id, percentage: subject.maximum_marks ? percent(subject.obtained_marks ?? 0, subject.maximum_marks) : null }))),
      },
    }));
    if (!rows.length) throw new AppError(404, 'STUDENT_SUBJECT_PERFORMANCE_NOT_FOUND', 'Subject performance not found');
    res.json({ data: { subject_id: subjectId, courses: rows, timezone: performance.timezone } });
  });

  return router;
};

export const studentPerformanceRouter = createStudentPerformanceRouter();
