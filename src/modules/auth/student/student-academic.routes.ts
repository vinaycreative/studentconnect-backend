import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';

const fail = (code: string) => new AppError(500, code, 'Unable to load student academic records');
const dateSchema = z.iso.date();
const querySchema = z.object({
  from_date: dateSchema,
  to_date: dateSchema,
  course_id: z.uuid().optional(),
  batch_id: z.uuid().optional(),
}).refine((value) => value.from_date <= value.to_date, { message: 'to_date must be on or after from_date' });

type Enrollment = {
  id: string; course_id: string; branch_id: string; status: string; enrollment_code: string;
  admission_date: string; start_date: string | null; expected_end_date: string | null;
  completed_at: string | null; cancelled_at: string | null;
};
type Assignment = { id: string; enrollment_id: string; batch_id: string; roll_number: string | null; start_date: string; end_date: string | null };

const localDateAt = (instant: string, timezone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  const part = (kind: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === kind)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const minDate = (...values: Array<string | null | undefined>): string | null => {
  const present = values.filter((value): value is string => Boolean(value));
  return present.length ? present.sort()[0]! : null;
};
const maxDate = (...values: Array<string | null | undefined>): string => values.filter((value): value is string => Boolean(value)).sort().at(-1)!;

export const createStudentAcademicRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const loadScope = async (instituteId: string, studentId: string) => {
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: enrollments, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,timezone').eq('id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id,status,enrollment_code,admission_date,start_date,expected_end_date,completed_at,cancelled_at')
        .eq('institute_id', instituteId).eq('student_id', studentId),
    ]);
    if (instituteError || enrollmentError || !institute) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const rows = (enrollments ?? []) as Enrollment[];
    const enrollmentIds = rows.map((row) => row.id);
    const { data: assignments, error: assignmentError } = enrollmentIds.length
      ? await db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date')
        .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds)
      : { data: null, error: null };
    if (assignmentError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    return { db, timezone: institute.timezone, enrollments: rows, assignments: (assignments ?? []) as Assignment[] };
  };

  const assignmentWindow = (assignment: Assignment, enrollment: Enrollment, timezone: string) => {
    const completionDate = enrollment.completed_at ? localDateAt(enrollment.completed_at, timezone) : null;
    const cancellationDate = enrollment.cancelled_at ? localDateAt(enrollment.cancelled_at, timezone) : null;
    return {
      from: maxDate(assignment.start_date, enrollment.start_date ?? enrollment.admission_date),
      through: minDate(assignment.end_date, enrollment.expected_end_date, completionDate, cancellationDate),
    };
  };
  const overlaps = (from: string, through: string | null, requestedFrom: string, requestedTo: string) =>
    from <= requestedTo && (through === null || through >= requestedFrom);

  const loadFaculty = async (instituteId: string, batchIds: string[]) => {
    const db = adminDb();
    const { data: assignments, error } = batchIds.length
      ? await db.from('academic_professor_batch_assignments').select('id,batch_id,professor_id,subject_id,start_date,end_date,status')
        .eq('institute_id', instituteId).in('batch_id', batchIds)
      : { data: null, error: null };
    if (error) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const professorIds = [...new Set((assignments ?? []).map((row) => row.professor_id))];
    const { data: professors, error: professorError } = professorIds.length
      ? await db.from('institute_professors').select('id,professor_code,member_id,status').eq('institute_id', instituteId).in('id', professorIds)
      : { data: null, error: null };
    if (professorError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const memberIds = [...new Set((professors ?? []).map((row) => row.member_id))];
    const { data: members, error: memberError } = memberIds.length
      ? await db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', memberIds)
      : { data: null, error: null };
    if (memberError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const memberById = new Map((members ?? []).map((row) => [row.id, row]));
    const professorById = new Map((professors ?? []).map((row) => [row.id, {
      id: row.id, professor_code: row.professor_code, status: row.status,
      name: [memberById.get(row.member_id)?.first_name, memberById.get(row.member_id)?.last_name].filter(Boolean).join(' '),
      photo_url: memberById.get(row.member_id)?.avatar_url ?? null,
    }]));
    return (assignments ?? []).map((row) => ({ ...row, professor: professorById.get(row.professor_id) ?? null }));
  };

  router.get('/institutes/:instituteId/courses', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId);
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const courseIds = [...new Set(scope.enrollments.map((row) => row.course_id))];
    const branchIds = [...new Set(scope.enrollments.map((row) => row.branch_id))];
    const batchIds = [...new Set(scope.assignments.map((row) => row.batch_id))];
    const [{ data: courses, error: courseError }, { data: branches, error: branchError }] = await Promise.all([
      courseIds.length ? scope.db.from('academic_courses').select('id,code,name,description,duration_value,duration_unit,status').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: null, error: null }),
      branchIds.length ? scope.db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).in('id', branchIds) : Promise.resolve({ data: null, error: null }),
    ]);
    if (courseError || branchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const [{ data: batches, error: batchError }, faculty] = await Promise.all([
      batchIds.length ? scope.db.from('academic_batches').select('id,code,name,course_id,branch_id,start_date,end_date,status').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: null, error: null }),
      loadFaculty(instituteId, batchIds),
    ]);
    if (batchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const courseById = new Map((courses ?? []).map((row) => [row.id, row]));
    const branchById = new Map((branches ?? []).map((row) => [row.id, row]));
    const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
    res.json({ data: { enrollments: scope.enrollments.map((row) => ({
      enrollment_id: row.id, enrollment_code: row.enrollment_code, status: row.status, admission_date: row.admission_date,
      start_date: row.start_date, expected_end_date: row.expected_end_date,
      course: courseById.get(row.course_id) ?? null, branch: branchById.get(row.branch_id) ?? null,
      batches: scope.assignments.filter((assignment) => assignment.enrollment_id === row.id).map((assignment) => ({
        assignment_id: assignment.id, roll_number: assignment.roll_number, start_date: assignment.start_date, end_date: assignment.end_date,
        batch: batchById.get(assignment.batch_id) ?? null,
        faculty: faculty.filter((item) => item.batch_id === assignment.batch_id).map((item) => ({ ...item.professor, subject_id: item.subject_id, start_date: item.start_date, end_date: item.end_date, assignment_status: item.status })),
      })),
    })) } });
  });

  router.get('/institutes/:instituteId/courses/:courseId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const courseId = z.uuid().parse(req.params.courseId);
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const enrollments = scope.enrollments.filter((row) => row.course_id === courseId);
    if (!enrollments.length) throw new AppError(404, 'STUDENT_COURSE_NOT_FOUND', 'Course enrollment not found');
    const [{ data: course, error: courseError }, { data: links, error: linkError }, { data: branches, error: branchError }] = await Promise.all([
      scope.db.from('academic_courses').select('id,code,name,description,duration_value,duration_unit,status').eq('institute_id', instituteId).eq('id', courseId).maybeSingle(),
      scope.db.from('academic_course_subjects').select('subject_id,sort_order').eq('institute_id', instituteId).eq('course_id', courseId).order('sort_order'),
      scope.db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).in('id', [...new Set(enrollments.map((row) => row.branch_id))]),
    ]);
    if (courseError || linkError || branchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const subjectIds = (links ?? []).map((row) => row.subject_id);
    const [{ data: subjects, error: subjectError }, { data: assignments, error: assignmentError }] = await Promise.all([
      subjectIds.length ? scope.db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: null, error: null }),
      scope.db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollments.map((row) => row.id)),
    ]);
    if (subjectError || assignmentError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const batchIds = [...new Set((assignments ?? []).map((row) => row.batch_id))];
    const [{ data: batches, error: batchError }, faculty] = await Promise.all([
      batchIds.length ? scope.db.from('academic_batches').select('id,code,name,course_id,branch_id,start_date,end_date,status').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: null, error: null }),
      loadFaculty(instituteId, batchIds),
    ]);
    if (batchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const branchById = new Map((branches ?? []).map((row) => [row.id, row]));
    const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
    const subjectsById = new Map((subjects ?? []).map((row) => [row.id, row]));
    res.json({ data: { course, subjects: (links ?? []).map((row) => subjectsById.get(row.subject_id)).filter(Boolean), enrollments: enrollments.map((enrollment) => ({
      enrollment_id: enrollment.id, enrollment_code: enrollment.enrollment_code, status: enrollment.status, admission_date: enrollment.admission_date,
      start_date: enrollment.start_date, expected_end_date: enrollment.expected_end_date, branch: branchById.get(enrollment.branch_id) ?? null,
      batches: (assignments ?? []).filter((assignment) => assignment.enrollment_id === enrollment.id).map((assignment) => ({
        assignment_id: assignment.id, roll_number: assignment.roll_number, start_date: assignment.start_date, end_date: assignment.end_date,
        batch: batchById.get(assignment.batch_id) ?? null,
        faculty: faculty.filter((item) => item.batch_id === assignment.batch_id && (!item.subject_id || subjectsById.has(item.subject_id))).map((item) => ({ ...item.professor, subject_id: item.subject_id, start_date: item.start_date, end_date: item.end_date, assignment_status: item.status })),
      })),
    })) } });
  });

  router.get('/institutes/:instituteId/batches', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const courseId = req.query.course_id ? z.uuid().parse(req.query.course_id) : null;
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const relevantAssignments = scope.assignments.filter((assignment) => scope.enrollments.some((enrollment) => enrollment.id === assignment.enrollment_id && (!courseId || enrollment.course_id === courseId)));
    const batchIds = [...new Set(relevantAssignments.map((row) => row.batch_id))];
    const [{ data: batches, error: batchError }, faculty] = await Promise.all([
      batchIds.length ? scope.db.from('academic_batches').select('id,code,name,course_id,branch_id,start_date,end_date,status').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: null, error: null }),
      loadFaculty(instituteId, batchIds),
    ]);
    if (batchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const enrollmentsById = new Map(scope.enrollments.map((row) => [row.id, row]));
    const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
    res.json({ data: { assignments: relevantAssignments.map((assignment) => ({
      assignment_id: assignment.id, start_date: assignment.start_date, end_date: assignment.end_date, roll_number: assignment.roll_number,
      enrollment_id: assignment.enrollment_id, enrollment_status: enrollmentsById.get(assignment.enrollment_id)?.status,
      batch: batchById.get(assignment.batch_id) ?? null,
      faculty: faculty.filter((item) => item.batch_id === assignment.batch_id).map((item) => ({ ...item.professor, subject_id: item.subject_id, start_date: item.start_date, end_date: item.end_date, assignment_status: item.status })),
    })) } });
  });

  router.get('/institutes/:instituteId/batches/:batchId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const batchId = z.uuid().parse(req.params.batchId);
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const assignments = scope.assignments.filter((row) => row.batch_id === batchId);
    if (!assignments.length) throw new AppError(404, 'STUDENT_BATCH_NOT_FOUND', 'Batch assignment not found');
    const { data: batch, error: batchError } = await scope.db.from('academic_batches').select('id,code,name,course_id,branch_id,start_date,end_date,status').eq('institute_id', instituteId).eq('id', batchId).maybeSingle();
    if (batchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    if (!batch) throw new AppError(404, 'STUDENT_BATCH_NOT_FOUND', 'Batch assignment not found');
    const [{ data: course, error: courseError }, { data: branch, error: branchError }, faculty] = await Promise.all([
      scope.db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).eq('id', batch.course_id).maybeSingle(),
      scope.db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).eq('id', batch.branch_id).maybeSingle(),
      loadFaculty(instituteId, [batchId]),
    ]);
    if (courseError || branchError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    res.json({ data: { batch, course, branch, assignments: assignments.map((row) => ({ assignment_id: row.id, start_date: row.start_date, end_date: row.end_date, roll_number: row.roll_number, enrollment_id: row.enrollment_id })), faculty: faculty.filter((row) => row.batch_id === batchId).map((row) => ({ ...row.professor, subject_id: row.subject_id, start_date: row.start_date, end_date: row.end_date, assignment_status: row.status })) } });
  });

  const getScheduleScope = (value: unknown) => querySchema.parse(value);
  router.get('/institutes/:instituteId/timetables', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const filters = getScheduleScope(req.query);
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const enrollmentById = new Map(scope.enrollments.map((row) => [row.id, row]));
    const eligible = scope.assignments.filter((assignment) => {
      const enrollment = enrollmentById.get(assignment.enrollment_id);
      return enrollment && (!filters.course_id || enrollment.course_id === filters.course_id) && (!filters.batch_id || assignment.batch_id === filters.batch_id)
        && overlaps(assignmentWindow(assignment, enrollment, scope.timezone).from, assignmentWindow(assignment, enrollment, scope.timezone).through, filters.from_date, filters.to_date);
    });
    const batchIds = [...new Set(eligible.map((row) => row.batch_id))];
    const { data: timetables, error } = batchIds.length
      ? await scope.db.from('academic_timetables').select('id,batch_id,professor_id,subject_id,classroom_id,day_of_week,start_time,end_time,effective_from,effective_until,status')
        .eq('institute_id', instituteId).in('batch_id', batchIds).eq('status', 'active').lte('effective_from', filters.to_date)
        .or(`effective_until.is.null,effective_until.gte.${filters.from_date}`)
      : { data: null, error: null };
    if (error) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const faculty = await loadFaculty(instituteId, batchIds);
    const projected = (timetables ?? []).filter((row) => eligible.some((assignment) => assignment.batch_id === row.batch_id
      && overlaps(assignmentWindow(assignment, enrollmentById.get(assignment.enrollment_id)!, scope.timezone).from,
        assignmentWindow(assignment, enrollmentById.get(assignment.enrollment_id)!, scope.timezone).through,
        maxDate(filters.from_date, row.effective_from), minDate(filters.to_date, row.effective_until) ?? filters.to_date)))
      .map((row) => ({ ...row, faculty: faculty.find((item) => item.professor_id === row.professor_id && item.batch_id === row.batch_id && item.subject_id === row.subject_id)?.professor ?? null }));
    res.json({ data: { timetables: projected, from_date: filters.from_date, to_date: filters.to_date, timezone: scope.timezone } });
  });

  router.get('/institutes/:instituteId/lectures', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const filters = getScheduleScope(req.query);
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const enrollmentById = new Map(scope.enrollments.map((row) => [row.id, row]));
    const eligible = scope.assignments.filter((assignment) => {
      const enrollment = enrollmentById.get(assignment.enrollment_id); if (!enrollment) return false;
      const window = assignmentWindow(assignment, enrollment, scope.timezone);
      return (!filters.course_id || enrollment.course_id === filters.course_id) && (!filters.batch_id || assignment.batch_id === filters.batch_id)
        && overlaps(window.from, window.through, filters.from_date, filters.to_date);
    });
    const batchIds = [...new Set(eligible.map((row) => row.batch_id))];
    const { data: lectures, error } = batchIds.length
      ? await scope.db.from('academic_lectures').select('id,timetable_id,batch_id,professor_id,subject_id,classroom_id,title,starts_at,ends_at,original_starts_at,status')
        .eq('institute_id', instituteId).in('batch_id', batchIds)
        .gte('starts_at', new Date(Date.parse(`${filters.from_date}T00:00:00.000Z`) - 24 * 60 * 60 * 1000).toISOString())
        .lt('starts_at', new Date(Date.parse(`${filters.to_date}T00:00:00.000Z`) + 2 * 24 * 60 * 60 * 1000).toISOString()).order('starts_at')
      : { data: null, error: null };
    if (error) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const localLectures = (lectures ?? []).filter((lecture) => {
      const day = localDateAt(lecture.starts_at, scope.timezone);
      return day >= filters.from_date && day <= filters.to_date && eligible.some((assignment) => {
        const enrollment = enrollmentById.get(assignment.enrollment_id)!; const window = assignmentWindow(assignment, enrollment, scope.timezone);
        return assignment.batch_id === lecture.batch_id && day >= window.from && (!window.through || day <= window.through);
      });
    });
    const courseIds = [...new Set(eligible.map((row) => enrollmentById.get(row.enrollment_id)!.course_id))];
    const branchIds = [...new Set(eligible.map((row) => enrollmentById.get(row.enrollment_id)!.branch_id))];
    const professorIds = [...new Set(localLectures.map((row) => row.professor_id))]; const subjectIds = [...new Set(localLectures.map((row) => row.subject_id).filter((id): id is string => Boolean(id)))];
    const classroomIds = [...new Set(localLectures.map((row) => row.classroom_id).filter((id): id is string => Boolean(id)))];
    const [{ data: batches, error: batchError }, { data: courses, error: courseError }, { data: branches, error: branchError }, { data: professors, error: professorError }, { data: subjects, error: subjectError }, { data: classrooms, error: classroomError }] = await Promise.all([
      batchIds.length ? scope.db.from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: null, error: null }),
      courseIds.length ? scope.db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: null, error: null }),
      branchIds.length ? scope.db.from('institute_branches').select('id,code,name').eq('institute_id', instituteId).in('id', branchIds) : Promise.resolve({ data: null, error: null }),
      professorIds.length ? scope.db.from('institute_professors').select('id,professor_code,member_id').eq('institute_id', instituteId).in('id', professorIds) : Promise.resolve({ data: null, error: null }),
      subjectIds.length ? scope.db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: null, error: null }),
      classroomIds.length ? scope.db.from('institute_classrooms').select('id,code,name,branch_id').eq('institute_id', instituteId).in('id', classroomIds) : Promise.resolve({ data: null, error: null }),
    ]);
    if (batchError || courseError || branchError || professorError || subjectError || classroomError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const memberIds = [...new Set((professors ?? []).map((row) => row.member_id))];
    const { data: members, error: memberError } = memberIds.length ? await scope.db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', memberIds) : { data: null, error: null };
    if (memberError) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const byId = <T extends { id: string }>(items: T[] | null) => new Map((items ?? []).map((item) => [item.id, item]));
    const batchById = byId(batches); const courseById = byId(courses); const branchById = byId(branches); const subjectById = byId(subjects); const classroomById = byId(classrooms); const memberById = byId(members);
    const professorById = new Map((professors ?? []).map((professor) => { const member = memberById.get(professor.member_id); return [professor.id, { id: professor.id, professor_code: professor.professor_code, name: [member?.first_name, member?.last_name].filter(Boolean).join(' '), photo_url: member?.avatar_url ?? null }]; }));
    res.json({ data: { lectures: localLectures.map((lecture) => {
      const batch = batchById.get(lecture.batch_id);
      return { id: lecture.id, title: lecture.title, starts_at: lecture.starts_at, ends_at: lecture.ends_at, original_starts_at: lecture.original_starts_at, status: lecture.status,
        subject: lecture.subject_id ? subjectById.get(lecture.subject_id) ?? null : null, faculty: professorById.get(lecture.professor_id) ?? null,
        batch: batch ?? null, course: batch ? courseById.get(batch.course_id) ?? null : null, branch: batch ? branchById.get(batch.branch_id) ?? null : null,
        location: lecture.classroom_id ? classroomById.get(lecture.classroom_id) ?? null : null };
    }), from_date: filters.from_date, to_date: filters.to_date, timezone: scope.timezone } });
  });

  router.get('/institutes/:instituteId/holidays', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId);
    const filters = z.object({ from_date: dateSchema.optional(), to_date: dateSchema.optional(), course_id: z.uuid().optional() }).parse(req.query);
    if (filters.from_date && filters.to_date && filters.from_date > filters.to_date) throw new AppError(400, 'INVALID_DATE_RANGE', 'to_date must be on or after from_date');
    const scope = await loadScope(instituteId, req.studentInstituteContext!.studentId);
    const branchIds = [...new Set(scope.enrollments.filter((row) => !filters.course_id || row.course_id === filters.course_id).map((row) => row.branch_id))];
    const select = () => scope.db.from('academic_holidays').select('id,branch_id,name,description,start_date,end_date').eq('institute_id', instituteId);
    let instituteQuery = select().is('branch_id', null); let branchQuery = branchIds.length ? select().in('branch_id', branchIds) : null;
    if (filters.from_date) { instituteQuery = instituteQuery.gte('end_date', filters.from_date); if (branchQuery) branchQuery = branchQuery.gte('end_date', filters.from_date); }
    if (filters.to_date) { instituteQuery = instituteQuery.lte('start_date', filters.to_date); if (branchQuery) branchQuery = branchQuery.lte('start_date', filters.to_date); }
    const results = await Promise.all([instituteQuery, branchQuery ?? Promise.resolve({ data: null, error: null })]);
    if (results.some((result) => result.error)) throw fail('STUDENT_ACADEMIC_LOOKUP_FAILED');
    const holidays = [...(results[0].data ?? []), ...(results[1].data ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name));
    res.json({ data: { holidays } });
  });

  return router;
};

export const studentAcademicRouter = createStudentAcademicRouter();
