import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { examTypes } from '../../academic/examinations/examinations.schema.js';
import { studentLocalDateAt } from './student-academic.helpers.js';

const uuid = z.uuid();
const querySchema = z.object({
  type: z.enum(['offline', 'online_competitive']).optional(),
  purpose: z.enum(['official', 'competitive']).optional(),
  exam_type: z.enum(examTypes).optional(),
  course_id: uuid.optional(), subject_id: uuid.optional(), batch_id: uuid.optional(),
  status: z.enum(['upcoming', 'available', 'in_progress', 'completed', 'missed', 'cancelled']).optional(),
  from_date: z.iso.date().optional(), to_date: z.iso.date().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, {
  path: ['to_date'], message: 'to_date must be on or after from_date',
});
const fail = () => new AppError(500, 'STUDENT_EXAM_LOOKUP_FAILED', 'Unable to load student examinations');

type Exam = {
  id: string; institute_id: string; name: string; description: string | null; exam_type: string; start_date: string; end_date: string;
  status: string; results_published_at: string | null; delivery_mode: string; purpose: string; availability_starts_at: string | null;
  availability_ends_at: string | null; duration_minutes: number | null; max_attempts: number; result_visibility: string;
};
type Paper = { id: string; exam_id: string; subject_id: string | null; title: string; max_marks: number; starts_at: string | null; ends_at: string | null; instructions: string | null; sort_order: number };
type Roster = { exam_subject_id: string; enrollment_id: string; batch_assignment_id: string; attendance_status: string };

export const createStudentExamsRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const loadScope = async (instituteId: string, studentId: string) => {
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: enrollments, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,timezone').eq('id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id').eq('institute_id', instituteId).eq('student_id', studentId),
    ]);
    if (instituteError || enrollmentError || !institute) throw fail();
    const enrollmentIds = (enrollments ?? []).map((row) => row.id);
    if (!enrollmentIds.length) return { institute, exams: [] as ReturnType<typeof buildRows> };
    // Fetch roster in bounded enrollment chunks to keep PostgREST filters and response pages small.
    const roster: Roster[] = [];
    for (let index = 0; index < enrollmentIds.length; index += 100) {
      const { data, error } = await db.from('academic_student_exam_results').select('exam_subject_id,enrollment_id,batch_assignment_id,attendance_status')
        .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds.slice(index, index + 100));
      if (error) throw fail();
      roster.push(...(data ?? []) as Roster[]);
    }
    const paperIds = [...new Set(roster.map((row) => row.exam_subject_id))];
    if (!paperIds.length) return { institute, exams: [] as ReturnType<typeof buildRows> };
    const papers: Paper[] = [];
    for (let index = 0; index < paperIds.length; index += 100) {
      const { data, error } = await db.from('academic_exam_subjects').select('id,exam_id,subject_id,title,max_marks,starts_at,ends_at,instructions,sort_order')
        .eq('institute_id', instituteId).in('id', paperIds.slice(index, index + 100)).order('sort_order').order('id');
      if (error) throw fail();
      papers.push(...(data ?? []) as Paper[]);
    }
    const examIds = [...new Set(papers.map((paper) => paper.exam_id))];
    if (!examIds.length) return { institute, exams: [] as ReturnType<typeof buildRows> };
    const exams: Exam[] = [];
    for (let index = 0; index < examIds.length; index += 100) {
      const { data, error } = await db.from('academic_exams').select('id,institute_id,name,description,exam_type,start_date,end_date,status,results_published_at,delivery_mode,purpose,availability_starts_at,availability_ends_at,duration_minutes,max_attempts,result_visibility')
        .eq('institute_id', instituteId).in('id', examIds.slice(index, index + 100)).neq('status', 'draft');
      if (error) throw fail();
      exams.push(...((data ?? []) as Exam[]).filter((exam) =>
        exam.delivery_mode === 'offline' || (exam.delivery_mode === 'online' && exam.purpose === 'competitive')));
    }
    const visibleIds = new Set(exams.map((exam) => exam.id));
    const visiblePapers = papers.filter((paper) => visibleIds.has(paper.exam_id));
    const visibleRoster = roster.filter((row) => visiblePapers.some((paper) => paper.id === row.exam_subject_id));
    const assignmentIds = [...new Set(visibleRoster.map((row) => row.batch_assignment_id))];
    const assignmentRows: Array<{ id: string; enrollment_id: string; batch_id: string; roll_number: string | null }> = [];
    for (let index = 0; index < assignmentIds.length; index += 100) {
      const { data, error } = await db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number')
        .eq('institute_id', instituteId).in('id', assignmentIds.slice(index, index + 100));
      if (error) throw fail();
      assignmentRows.push(...(data ?? []));
    }
    const assignmentById = new Map(assignmentRows.map((row) => [row.id, row]));
    const batchIds = [...new Set(assignmentRows.map((row) => row.batch_id))];
    const onlineExamIds = exams.filter((exam) => exam.delivery_mode === 'online' && exam.purpose === 'competitive').map((exam) => exam.id);
    const snapshotRows: Array<{ exam_id: string; marks: number; negative_marks: number }> = [];
    for (let index = 0; index < onlineExamIds.length; index += 100) {
      const { data, error } = await db.from('academic_exam_question_snapshots').select('exam_id,marks,negative_marks').eq('institute_id', instituteId).in('exam_id', onlineExamIds.slice(index, index + 100));
      if (error) throw fail();
      snapshotRows.push(...(data ?? []));
    }
    const questionMetrics = new Map<string, { count: number; positive_marks: number; negative_marks: number }>();
    for (const row of snapshotRows) {
      const current = questionMetrics.get(row.exam_id) ?? { count: 0, positive_marks: 0, negative_marks: 0 };
      questionMetrics.set(row.exam_id, { count: current.count + 1, positive_marks: current.positive_marks + Number(row.marks), negative_marks: current.negative_marks + Number(row.negative_marks) });
    }
  const [{ data: batches, error: batchError }, { data: attempts, error: attemptError }] = await Promise.all([
      batchIds.length ? db.from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: [], error: null }),
      db.from('academic_exam_attempts').select('id,exam_id,enrollment_id,status,attempt_number,deadline_at').eq('institute_id', instituteId).eq('student_id', studentId).in('exam_id', examIds),
    ]);
    if (batchError || attemptError) throw fail();
    const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
    const enrollmentById = new Map((enrollments ?? []).map((row) => [row.id, row]));
    const courseIds = [...new Set((batches ?? []).map((row) => row.course_id))];
    const subjectIds = [...new Set(visiblePapers.flatMap((paper) => paper.subject_id ? [paper.subject_id] : []))];
    const [{ data: courses, error: courseError }, { data: subjects, error: subjectError }] = await Promise.all([
      courseIds.length ? db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: [], error: null }),
      subjectIds.length ? db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (courseError || subjectError) throw fail();
    return {
      institute,
      exams: buildRows(exams, visiblePapers, visibleRoster, enrollmentById, assignmentById, batchById,
        new Map((courses ?? []).map((row) => [row.id, row])), new Map((subjects ?? []).map((row) => [row.id, row])), attempts ?? [], questionMetrics, institute.timezone),
    };
  };

  router.get('/institutes/:instituteId/exams', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId);
    const filters = querySchema.parse(req.query);
    const { exams } = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const filtered = exams.filter((row) => (!filters.type || row.examination_type === filters.type)
      && (!filters.purpose || row.purpose === filters.purpose)
      && (!filters.exam_type || row.exam_type === filters.exam_type)
      && (!filters.course_id || row.courses.some((course) => course.id === filters.course_id))
      && (!filters.subject_id || row.papers.some((paper) => paper.subject_id === filters.subject_id))
      && (!filters.batch_id || row.batches.some((batch) => batch.id === filters.batch_id))
      && (!filters.status || row.availability_status === filters.status)
      && (!filters.from_date || row.end_date >= filters.from_date)
      && (!filters.to_date || row.start_date <= filters.to_date)
      && (!filters.search || row.name.toLocaleLowerCase().includes(filters.search.toLocaleLowerCase())));
    filtered.sort((left, right) => left.start_date.localeCompare(right.start_date) || left.id.localeCompare(right.id));
    const data = filtered.slice(filters.offset, filters.offset + filters.limit);
    res.json({ data: { exams: data }, pagination: { total: filtered.length, limit: filters.limit, offset: filters.offset } });
  });

  router.get('/institutes/:instituteId/exams/:examId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId);
    const examId = uuid.parse(req.params.examId);
    const { exams } = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const exam = exams.find((row) => row.id === examId);
    if (!exam) throw new AppError(404, 'STUDENT_EXAM_NOT_FOUND', 'Academic examination not found');
    res.json({ data: { exam } });
  });

  return router;
};

function buildRows(
  exams: Exam[], papers: Paper[], roster: Roster[],
  enrollments: Map<string, { id: string; course_id: string; branch_id: string }>,
  assignments: Map<string, { id: string; enrollment_id: string; batch_id: string; roll_number: string | null }>,
  batches: Map<string, { id: string; code: string; name: string; course_id: string; branch_id: string }>,
  courses: Map<string, { id: string; code: string; name: string }>, subjects: Map<string, { id: string; code: string; name: string }>,
  attempts: Array<{ id: string; exam_id: string; enrollment_id: string; status: string; attempt_number: number; deadline_at: string | null }>,
  questionMetrics: Map<string, { count: number; positive_marks: number; negative_marks: number }>, timezone: string,
) {
  const now = Date.now();
  return exams.map((exam) => {
    const examPapers = papers.filter((paper) => paper.exam_id === exam.id);
    const paperIds = new Set(examPapers.map((paper) => paper.id));
    const examRoster = roster.filter((row) => paperIds.has(row.exam_subject_id));
    const examAttempts = attempts.filter((attempt) => attempt.exam_id === exam.id);
    const examBatches = [...new Map(examRoster.map((row) => assignments.get(row.batch_assignment_id)).filter((row): row is NonNullable<typeof row> => Boolean(row))
      .map((assignment) => batches.get(assignment.batch_id)).filter((row): row is NonNullable<typeof row> => Boolean(row)).map((row) => [row.id, row])).values()];
    const examCourses = [...new Map(examBatches.map((batch) => courses.get(batch.course_id)).filter((row): row is NonNullable<typeof row> => Boolean(row)).map((row) => [row.id, row])).values()];
    const examSubjects = [...new Map(examPapers.flatMap((paper) => paper.subject_id ? [subjects.get(paper.subject_id)].filter((row): row is NonNullable<typeof row> => Boolean(row)) : []).map((row) => [row.id, row])).values()];
    const participationByEnrollment = new Map<string, string[]>();
    for (const row of examRoster) participationByEnrollment.set(row.enrollment_id, [...(participationByEnrollment.get(row.enrollment_id) ?? []), row.attendance_status]);
    const participation = [...participationByEnrollment].map(([enrollmentId, paperStatuses]) => {
      const assignment = examRoster.map((row) => assignments.get(row.batch_assignment_id)).find((row) => row?.enrollment_id === enrollmentId);
      return { enrollment_id: enrollmentId, course_id: enrollments.get(enrollmentId)?.course_id ?? null,
        batch_id: assignment ? batches.get(assignment.batch_id)?.id ?? null : null,
        status: paperStatuses.every((status) => status === 'pending') ? 'eligible' : paperStatuses.length === 1 ? paperStatuses[0] : 'partial',
        papers: examRoster.filter((row) => row.enrollment_id === enrollmentId).map((row) => ({ exam_subject_id: row.exam_subject_id, attendance_status: row.attendance_status })) };
    });
    const paperStarts = examPapers.map((paper) => paper.starts_at).filter((value): value is string => Boolean(value)).sort((left, right) => Date.parse(left) - Date.parse(right));
    const paperEnds = examPapers.map((paper) => paper.ends_at).filter((value): value is string => Boolean(value)).sort((left, right) => Date.parse(left) - Date.parse(right));
    const startAt = exam.delivery_mode === 'online' ? exam.availability_starts_at : paperStarts[0] ?? null;
    const endAt = exam.delivery_mode === 'online' ? exam.availability_ends_at : paperEnds.at(-1) ?? null;
    const startDate = exam.delivery_mode === 'online' && startAt ? studentLocalDateAt(startAt, timezone) : exam.start_date;
    const endDate = exam.delivery_mode === 'online' && endAt ? studentLocalDateAt(endAt, timezone) : exam.end_date;
    const activeAttempt = examAttempts.some((attempt) => attempt.status === 'in_progress' && (!attempt.deadline_at || new Date(attempt.deadline_at).getTime() > now));
    let availabilityStatus: string;
    if (exam.status === 'cancelled') availabilityStatus = 'cancelled';
    else if (exam.status === 'completed') availabilityStatus = 'completed';
    else if (exam.status === 'in_progress' && (exam.delivery_mode === 'offline' || activeAttempt)) availabilityStatus = 'in_progress';
    else if (exam.delivery_mode === 'online' && endAt && now > new Date(endAt).getTime()) availabilityStatus = 'missed';
    else if (exam.delivery_mode === 'online' && startAt && now < new Date(startAt).getTime()) availabilityStatus = 'upcoming';
    else if (exam.delivery_mode === 'offline' && studentLocalDateAt(new Date(now).toISOString(), timezone) < exam.start_date) availabilityStatus = 'upcoming';
    else if (exam.delivery_mode === 'offline' && studentLocalDateAt(new Date(now).toISOString(), timezone) > exam.end_date) availabilityStatus = 'missed';
    else availabilityStatus = 'available';
    const maxAttempts = exam.max_attempts === 0 ? null : exam.max_attempts;
    const remainingByEnrollment = [...participationByEnrollment.keys()].map((enrollmentId) => {
      const used = examAttempts.filter((attempt) => attempt.enrollment_id === enrollmentId).length;
      return maxAttempts === null ? null : Math.max(0, maxAttempts - used);
    });
    const attemptAvailable = exam.purpose === 'competitive' && exam.delivery_mode === 'online' && ['scheduled', 'in_progress'].includes(exam.status)
      && Boolean(activeAttempt || (availabilityStatus === 'available' && remainingByEnrollment.some((remaining) => remaining === null || remaining > 0)));
    const ownAttemptStatus = examAttempts.some((attempt) => attempt.status === 'in_progress') ? 'in_progress'
      : examAttempts.length ? examAttempts.sort((left, right) => right.attempt_number - left.attempt_number)[0]?.status ?? 'not_started' : 'not_started';
    return {
      id: exam.id, name: exam.name, description: exam.description, exam_type: exam.exam_type,
      examination_type: exam.delivery_mode === 'offline' ? 'offline' : exam.purpose === 'competitive' ? 'online_competitive' : 'practice',
      purpose: exam.purpose, delivery_mode: exam.delivery_mode, status: exam.status, availability_status: availabilityStatus,
      start_date: startDate, end_date: endDate, scheduled_start_at: startAt, scheduled_end_at: endAt,
      duration_minutes: exam.duration_minutes,
      maximum_marks: exam.delivery_mode === 'online' ? questionMetrics.get(exam.id)?.positive_marks ?? 0 : examPapers.reduce((sum, paper) => sum + Number(paper.max_marks), 0),
      total_questions: exam.delivery_mode === 'online' ? questionMetrics.get(exam.id)?.count ?? 0 : null,
      marking: { positive_marks: exam.delivery_mode === 'online' ? questionMetrics.get(exam.id)?.positive_marks ?? 0 : null,
        negative_marks: exam.delivery_mode === 'online' ? questionMetrics.get(exam.id)?.negative_marks ?? 0 : null },
      submission_requirements: exam.delivery_mode === 'online' ? 'Answer the examination questions during the configured availability window.' : 'Attend the scheduled examination papers.',
      courses: examCourses, batches: examBatches, subjects: examSubjects,
      papers: examPapers.map((paper) => ({ id: paper.id, title: paper.title, subject_id: paper.subject_id, subject: paper.subject_id ? subjects.get(paper.subject_id) ?? null : null,
        starts_at: paper.starts_at, ends_at: paper.ends_at, duration_minutes: paper.starts_at && paper.ends_at ? Math.max(0, Math.round((new Date(paper.ends_at).getTime() - new Date(paper.starts_at).getTime()) / 60_000)) : null,
        maximum_marks: Number(paper.max_marks), instructions: paper.instructions })),
      participant_count: participation.length, participation_status: participation.length === 1 ? participation[0]?.status : 'multiple', participation,
      attempt_availability: { available: attemptAvailable, status: ownAttemptStatus, attempts_used: examAttempts.length,
        attempts_remaining: remainingByEnrollment.some((remaining) => remaining === null) ? null : remainingByEnrollment.reduce<number>((sum, remaining) => sum + (remaining ?? 0), 0), maximum_attempts_per_enrollment: maxAttempts },
      result: { published: Boolean(exam.results_published_at), published_at: exam.results_published_at },
    };
  });
}

export const studentExamsRouter = createStudentExamsRouter();
