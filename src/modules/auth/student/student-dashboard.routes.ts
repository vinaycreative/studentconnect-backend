import { Router } from 'express';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';
import { subscriptionsService } from '../../platform/subscriptions/index.js';
import { studentAttendanceSummary } from '../../academic/attendance/attendance.repository.js';
import { summarizeStudentFinances } from '../../students/fees/fees.repository.js';
import { isResultVisible } from '../../academic/exam-attempts/visibility.js';
import { evaluateEnrollmentResult, type PaperCalculationInput } from '../../academic/exam-results/exam-results.calculator.js';
import { studentLocalDateAt } from './student-academic.helpers.js';
import { listStudentAnnouncements } from '../../communication/announcements/student-announcements.service.js';

const fail = () => new AppError(500, 'STUDENT_DASHBOARD_LOOKUP_FAILED', 'Unable to load student dashboard');
const brandingView = (value: unknown) => {
  const branding = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(['logo_url', 'primary_color', 'secondary_color', 'accent_color']
    .filter((key) => typeof branding[key] === 'string' || branding[key] === null).map((key) => [key, branding[key]]));
};

function localDateAt(date: Date, timezone: string) { return studentLocalDateAt(date.toISOString(), timezone); }

function localMidnightUtc(day: string, timezone: string) {
  const [year, month, date] = day.split('-').map(Number);
  const target = Date.UTC(year!, month! - 1, date!);
  let candidate = target;
  for (let index = 0; index < 3; index += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(candidate));
    const n = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const displayed = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
    candidate += target - displayed;
  }
  return new Date(candidate).toISOString();
}

export const createStudentDashboardRouter = () => {
  const router = Router({ mergeParams: true });

  router.get('/institutes/:instituteId/dashboard', requireStudentInstituteContext, async (req, res) => {
    const context = req.studentInstituteContext!;
    const instituteId = context.instituteId;
    const studentId = context.studentId;
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: student, error: studentError }, { data: enrollmentRows, error: enrollmentError }, snapshot] = await Promise.all([
      db.from('institutes').select('id,name,timezone,branding').eq('id', instituteId).maybeSingle(),
      db.from('students').select('id,student_code,first_name,last_name,photo_url').eq('id', studentId).eq('institute_id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id,status,enrollment_code,start_date,expected_end_date')
        .eq('institute_id', instituteId).eq('student_id', studentId).in('status', ['active', 'on_hold']),
      subscriptionsService.resolveEffectiveForInstitute(instituteId),
    ]);
    if (instituteError || studentError || enrollmentError || !institute || !student || !snapshot) throw fail();

    const academicEnabled = Boolean(snapshot.entitlements.some((item) => item.feature_key === 'academic.enabled' && item.is_enabled));
    const feesEnabled = Boolean(snapshot.entitlements.some((item) => item.feature_key === 'fees.enabled' && item.is_enabled));
    const enrollments = enrollmentRows ?? [];
    const enrollmentIds = enrollments.map((row) => row.id);
    const courseIds = [...new Set(enrollments.map((row) => row.course_id))];
    const branchIds = [...new Set(enrollments.map((row) => row.branch_id))];
    const [coursesResult, branchesResult, assignmentResult] = await Promise.all([
      courseIds.length ? db.from('academic_courses').select('id,code,name,status').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: [], error: null }),
      branchIds.length ? db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).in('id', branchIds) : Promise.resolve({ data: [], error: null }),
      enrollmentIds.length ? db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (coursesResult.error || branchesResult.error || assignmentResult.error) throw fail();
    const assignments = assignmentResult.data ?? [];
    const batchIds = [...new Set(assignments.map((row) => row.batch_id))];
    const { data: batchRows, error: batchError } = batchIds.length
      ? await db.from('academic_batches').select('id,code,name,course_id,branch_id,status').eq('institute_id', instituteId).in('id', batchIds)
      : { data: [], error: null };
    if (batchError) throw fail();
    const coursesById = new Map((coursesResult.data ?? []).map((row) => [row.id, row]));
    const branchesById = new Map((branchesResult.data ?? []).map((row) => [row.id, row]));
    const batchesById = new Map((batchRows ?? []).map((row) => [row.id, row]));
    const courses = enrollments.map((row) => ({
      enrollment_id: row.id, enrollment_code: row.enrollment_code, status: row.status,
      start_date: row.start_date, expected_end_date: row.expected_end_date,
      course: coursesById.get(row.course_id) ?? null, branch: branchesById.get(row.branch_id) ?? null,
      batches: assignments.filter((assignment) => assignment.enrollment_id === row.id && assignment.start_date <= localDateAt(new Date(), institute.timezone) && (!assignment.end_date || assignment.end_date >= localDateAt(new Date(), institute.timezone))).map((assignment) => ({
        assignment_id: assignment.id, start_date: assignment.start_date, end_date: assignment.end_date,
        batch: batchesById.get(assignment.batch_id) ?? null,
      })),
    }));

    const today = localDateAt(new Date(), institute.timezone);
    const horizon = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86400000).toISOString().slice(0, 10);
    const lecturesPromise = (async () => {
      if (!academicEnabled || !batchIds.length) return { today: [], upcoming: [] };
      const start = localMidnightUtc(today, institute.timezone);
      const end = localMidnightUtc(horizon, institute.timezone);
      const { data, error } = await db.from('academic_lectures')
        .select('id,batch_id,subject_id,title,starts_at,ends_at,status,classroom_id')
        .eq('institute_id', instituteId).in('batch_id', batchIds).gte('starts_at', start).lt('starts_at', end)
        .neq('status', 'cancelled').order('starts_at').limit(100);
      if (error) throw fail();
      const enrollmentById = new Map(enrollments.map((row) => [row.id, row]));
      const eligibleAssignments = assignments.filter((assignment) => {
        const enrollment = enrollmentById.get(assignment.enrollment_id);
        if (!enrollment) return false;
        const windowStart = assignment.start_date > (enrollment.start_date ?? '0001-01-01') ? assignment.start_date : enrollment.start_date ?? '0001-01-01';
        const windowEnd = [assignment.end_date, enrollment.expected_end_date].filter(Boolean).sort().at(0) ?? null;
        return (!windowEnd || windowEnd >= today) && windowStart <= horizon;
      });
      const selected = (data ?? []).filter((lecture) => eligibleAssignments.some((assignment) => assignment.batch_id === lecture.batch_id
        && today <= localDateAt(new Date(lecture.starts_at), institute.timezone)
        && (!assignment.end_date || localDateAt(new Date(lecture.starts_at), institute.timezone) <= assignment.end_date)));
      const subjectIds = [...new Set(selected.map((row) => row.subject_id).filter((id): id is string => Boolean(id)))];
      const { data: subjects, error: subjectError } = subjectIds.length
        ? await db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds)
        : { data: [], error: null };
      if (subjectError) throw fail();
      const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
      const project = (row: typeof selected[number]) => ({ ...row, batch: batchesById.get(row.batch_id) ?? null, subject: row.subject_id ? subjectById.get(row.subject_id) ?? null : null });
      return { today: selected.filter((row) => localDateAt(new Date(row.starts_at), institute.timezone) === today).slice(0, 20).map(project), upcoming: selected.filter((row) => localDateAt(new Date(row.starts_at), institute.timezone) > today).slice(0, 20).map(project) };
    })();

    const academicSummaryPromise = (async () => {
      if (!academicEnabled || !enrollmentIds.length) return { pending_assignments: [], upcoming_examinations: [], recent_results: [] };
      const [{ data: assignmentRows, error: assignmentError }, { data: rosterRows, error: rosterError }] = await Promise.all([
        db.from('academic_assignments').select('id,title,due_at,published_at,status').eq('institute_id', instituteId).in('status', ['published', 'closed'])
          .order('due_at', { ascending: true, nullsFirst: false }).limit(100),
        db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id,batch_assignment_id,attendance_status,marks_obtained,source_attempt_id')
          .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).limit(500),
      ]);
      if (assignmentError || rosterError) throw fail();
      const publishedAssignments = assignmentRows ?? [];
      const assignmentIds = publishedAssignments.map((row) => row.id);
      const [{ data: targets, error: targetError }, { data: submissions, error: submissionError }] = await Promise.all([
        assignmentIds.length ? db.from('academic_assignment_targets').select('assignment_id,batch_id,enrollment_id').eq('institute_id', instituteId).in('assignment_id', assignmentIds) : Promise.resolve({ data: [], error: null }),
        assignmentIds.length ? db.from('academic_student_assignment_submissions').select('assignment_id,enrollment_id,status,submitted_at').eq('institute_id', instituteId).in('assignment_id', assignmentIds).in('enrollment_id', enrollmentIds) : Promise.resolve({ data: [], error: null }),
      ]);
      if (targetError || submissionError) throw fail();
      const pendingAssignments = publishedAssignments.flatMap((assignment) => {
        const publishedDate = assignment.published_at ? localDateAt(new Date(assignment.published_at), institute.timezone) : null;
        if (!publishedDate) return [];
        const assignmentTargets = (targets ?? []).filter((target) => target.assignment_id === assignment.id);
        const matchingEnrollmentIds = new Set(enrollments.filter((enrollment) => assignmentTargets.some((target) =>
          target.enrollment_id === enrollment.id || Boolean(target.batch_id && assignments.some((batchAssignment) => batchAssignment.enrollment_id === enrollment.id && batchAssignment.batch_id === target.batch_id && batchAssignment.start_date <= publishedDate && (!batchAssignment.end_date || batchAssignment.end_date >= publishedDate))))).map((row) => row.id));
        if (!matchingEnrollmentIds.size) return [];
        const own = (submissions ?? []).filter((submission) => submission.assignment_id === assignment.id && matchingEnrollmentIds.has(submission.enrollment_id));
        const pending = [...matchingEnrollmentIds].filter((id) => !own.some((submission) => submission.enrollment_id === id && ['submitted', 'evaluated'].includes(submission.status)));
        if (!pending.length || (assignment.due_at && localDateAt(new Date(assignment.due_at), institute.timezone) < today)) return [];
        return [{ id: assignment.id, title: assignment.title, due_at: assignment.due_at, status: own.some((submission) => submission.status === 'returned') ? 'returned' : 'not_submitted', enrollment_ids: pending }];
      }).slice(0, 10);

      const roster = rosterRows ?? [];
      const paperIds = [...new Set(roster.map((row) => row.exam_subject_id))];
      const { data: papers, error: paperError } = paperIds.length
        ? await db.from('academic_exam_subjects').select('id,exam_id,subject_id,title,max_marks,passing_marks,sort_order').eq('institute_id', instituteId).in('id', paperIds)
        : { data: [], error: null };
      if (paperError) throw fail();
      const examIds = [...new Set((papers ?? []).map((row) => row.exam_id))];
      const [{ data: exams, error: examError }, { data: attempts, error: attemptError }] = await Promise.all([
        examIds.length ? db.from('academic_exams').select('id,name,exam_type,status,start_date,end_date,delivery_mode,purpose,availability_starts_at,availability_ends_at,result_visibility,results_published_at').eq('institute_id', instituteId).in('id', examIds).neq('status', 'draft') : Promise.resolve({ data: [], error: null }),
        examIds.length ? db.from('academic_exam_attempts').select('id,exam_id,enrollment_id,status,submitted_at,evaluated_at,obtained_marks,maximum_marks,percentage').eq('institute_id', instituteId).eq('student_id', studentId).in('exam_id', examIds).order('submitted_at', { ascending: false, nullsFirst: false }).limit(10) : Promise.resolve({ data: [], error: null }),
      ]);
      if (examError || attemptError) throw fail();
      const examById = new Map((exams ?? []).map((exam) => [exam.id, exam]));
      const ownRoster = roster.filter((row) => enrollmentIds.includes(row.enrollment_id));
      const upcomingExaminations = [...new Map(ownRoster.flatMap((row) => {
        const paper = (papers ?? []).find((candidate) => candidate.id === row.exam_subject_id);
        const exam = paper ? examById.get(paper.exam_id) : null;
        if (!exam || exam.status === 'cancelled' || exam.status === 'completed') return [];
        const starts = exam.delivery_mode === 'online' && exam.availability_starts_at ? localDateAt(new Date(exam.availability_starts_at), institute.timezone) : exam.start_date;
        const ends = exam.delivery_mode === 'online' && exam.availability_ends_at ? localDateAt(new Date(exam.availability_ends_at), institute.timezone) : exam.end_date;
        return ends >= today ? [[exam.id, { id: exam.id, title: exam.name, exam_type: exam.exam_type, start_date: starts, end_date: ends, status: exam.status } as const]] : [];
      })).values()].sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 8);
      const recentResults = (attempts ?? []).flatMap((attempt) => {
        const exam = examById.get(attempt.exam_id);
        if (!exam || !['evaluated', 'expired'].includes(attempt.status) || !isResultVisible(exam, exam.result_visibility as 'immediate_score' | 'after_closing' | 'after_publication', true)) return [];
        return [{ id: attempt.id, exam_id: exam.id, title: exam.name, examination_type: 'online_competitive', date: attempt.submitted_at, obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks, percentage: attempt.percentage, status: attempt.status }];
      });
      const officialResults = (exams ?? []).filter((exam) => exam.delivery_mode === 'offline' && exam.status === 'completed' && exam.results_published_at)
        .flatMap((exam) => {
          const examPapers = (papers ?? []).filter((paper) => paper.exam_id === exam.id);
          const rows = roster.filter((row) => examPapers.some((paper) => paper.id === row.exam_subject_id));
          const byEnrollment = new Map<string, typeof rows>();
          for (const row of rows) byEnrollment.set(row.enrollment_id, [...(byEnrollment.get(row.enrollment_id) ?? []), row]);
          return [...byEnrollment].map(([enrollmentId, resultRows]) => {
            const inputs: PaperCalculationInput[] = resultRows.flatMap((row) => {
              const paper = examPapers.find((item) => item.id === row.exam_subject_id);
              return paper ? [{ exam_subject_id: paper.id, subject_id: paper.subject_id, title: paper.title, max_marks: paper.max_marks, passing_marks: paper.passing_marks, sort_order: paper.sort_order,
                result_id: row.id, attendance_status: row.attendance_status as PaperCalculationInput['attendance_status'], marks_obtained: row.marks_obtained, remarks: null, entered_by: null, reviewed_by: null, reviewed_at: null }] : [];
            });
            const calculated = evaluateEnrollmentResult(inputs);
            return { id: `${exam.id}:${enrollmentId}`, exam_id: exam.id, title: exam.name, examination_type: 'offline', date: exam.start_date,
              obtained_marks: calculated.total_obtained_marks, maximum_marks: calculated.total_max_marks, percentage: calculated.percentage, status: calculated.result_status };
          });
        });
      const allResults = [...recentResults, ...officialResults].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).slice(0, 5);
      return { pending_assignments: pendingAssignments, upcoming_examinations: upcomingExaminations, recent_results: allResults };
    })();

    const attendancePromise = academicEnabled
      ? studentAttendanceSummary(instituteId, studentId, { from_date: new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10), to_date: today })
      : Promise.resolve(null);
    const notificationPromise = (async () => {
      const token = req.studentAuth!.accessToken;
      const userDbClient = userDb(token);
      const now = new Date().toISOString();
      let query = userDbClient.from('institute_notifications').select('id,institute_id,notification_type,title,message,action_data,read_at,created_at,expires_at', { count: 'exact' })
        .eq('institute_id', instituteId).eq('student_id', studentId).or(`expires_at.is.null,expires_at.gt.${now}`)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(5);
      const hidden = [...(!academicEnabled ? ['exam_scheduled', 'online_exam_published', 'practice_test_available', 'results_published', 'student_achievement_verified', 'lecture_cancelled', 'lecture_rescheduled', 'academic_material_published', 'assignment_published', 'assignment_deadline_changed', 'assignment_evaluated', 'exam_schedule_changed', 'exam_cancelled', 'ranking_published', 'reward_updated'] : []),
        ...(!feesEnabled ? ['fee_agreement_available', 'installment_due_date_changed', 'payment_confirmed', 'receipt_available', 'fee_adjustment_applied', 'fee_refund_processed'] : [])];
      if (hidden.length) query = query.not('notification_type', 'in', `(${hidden.join(',')})`);
      const [{ data: notifications, error, count }, unreadResult] = await Promise.all([
        query,
        (async () => {
          let unread = userDbClient.from('institute_notifications').select('id', { count: 'exact', head: true }).eq('institute_id', instituteId).eq('student_id', studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`);
          if (hidden.length) unread = unread.not('notification_type', 'in', `(${hidden.join(',')})`);
          return unread;
        })(),
      ]);
      if (error || unreadResult.error) throw fail();
      return { recent: notifications ?? [], unread_count: unreadResult.count ?? 0, total_recent: count ?? 0 };
    })();
    const financePromise = feesEnabled ? summarizeStudentFinances(req.studentAuth!.accessToken, instituteId, studentId) : Promise.resolve(null);
    const announcementsPromise = listStudentAnnouncements(instituteId, studentId, 5, 0);
    const [schedule, academicSummary, attendance, notifications, finances, announcements] = await Promise.all([lecturesPromise, academicSummaryPromise, attendancePromise, notificationPromise, financePromise, announcementsPromise]);

    return res.status(200).json({ data: {
      institute: { id: institute.id, name: institute.name, timezone: institute.timezone, branding: brandingView(institute.branding) },
      student: { id: student.id, student_code: student.student_code, name: [student.first_name, student.last_name].filter(Boolean).join(' '), photo_url: student.photo_url },
      enrollments: academicEnabled ? courses : [],
      academic: academicEnabled ? {
        enabled: true, schedule: { today, upcoming_through: horizon, today_lectures: schedule.today, upcoming_lectures: schedule.upcoming },
        attendance: attendance ? { period: { from_date: new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10), to_date: today }, summary: attendance } : null,
        assignments: { pending: academicSummary.pending_assignments, contract: '/v1/student/institutes/:instituteId/academic-assignments' },
        examinations: { upcoming: academicSummary.upcoming_examinations, recent_results: academicSummary.recent_results, contracts: ['/v1/student/institutes/:instituteId/exams', '/v1/student/institutes/:instituteId/exam-results'] },
      } : { enabled: false },
      finances: feesEnabled ? { enabled: true, summary: finances } : { enabled: false },
      notifications,
      announcements: { available: true, items: announcements.announcements },
    } });
  });

  return router;
};

export const studentDashboardRouter = createStudentDashboardRouter();
