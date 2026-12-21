import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import type {
  AttendanceHistoryQuery,
  BulkMarkAttendanceInput,
  CorrectAttendanceInput,
  CreateDailyAttendanceSessionInput,
  ListAttendanceSessionsQuery,
  MarkAttendanceInput,
  ReopenAttendanceInput,
  AttendanceSummaryQuery,
} from './attendance.schema.js';
import type { AcademicAttendanceEventsPage, AcademicAttendanceListPage, AcademicAttendanceRecord, AcademicAttendanceSession } from './attendance.types.js';
import { studentAssignmentWindow, type StudentAcademicEnrollment, type StudentBatchAssignment } from '../../auth/student/student-academic.helpers.js';

export type StudentAttendanceReadFilters = {
  from_date?: string; to_date?: string; course_id?: string; batch_id?: string; subject_id?: string;
};

type StudentAttendanceHistoryQuery = StudentAttendanceReadFilters & { limit: number; offset: number };

const loadStudentAttendanceRows = async (
  instituteId: string, studentId: string, attendanceType: 'daily' | 'lecture', filters: StudentAttendanceReadFilters,
) => {
  const db = adminDb();
  const { data: institute, error: instituteError } = await db.from('institutes').select('timezone').eq('id', instituteId).maybeSingle();
  const { data: enrollmentsResult, error: enrollmentError } = await db.from('student_enrollments')
    .select('id,course_id,branch_id,status,enrollment_code,admission_date,start_date,expected_end_date,completed_at,cancelled_at')
    .eq('institute_id', instituteId).eq('student_id', studentId);
  if (instituteError || enrollmentError || !institute) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const enrollments = (enrollmentsResult ?? []) as StudentAcademicEnrollment[];
  const filteredEnrollments = enrollments.filter((row) => !filters.course_id || row.course_id === filters.course_id);
  const enrollmentIds = filteredEnrollments.map((row) => row.id);
  const { data: assignmentsResult, error: assignmentError } = enrollmentIds.length
    ? await db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date')
      .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds)
    : { data: null, error: null };
  if (assignmentError) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const assignments = ((assignmentsResult ?? []) as StudentBatchAssignment[]).filter((row) => !filters.batch_id || row.batch_id === filters.batch_id);
  const batchIds = [...new Set(assignments.map((row) => row.batch_id))];
  if (!batchIds.length) return { records: [], total: 0, visits: [], timezone: institute.timezone };

  const [{ data: batches, error: batchError }, sessionResult] = await Promise.all([
    db.from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds),
    (() => {
      let query = db.from('academic_attendance_sessions').select('id,batch_id,lecture_id,attendance_date,attendance_type,status')
        .eq('institute_id', instituteId).eq('attendance_type', attendanceType).eq('status', 'finalized').in('batch_id', batchIds);
      if (filters.from_date) query = query.gte('attendance_date', filters.from_date);
      if (filters.to_date) query = query.lte('attendance_date', filters.to_date);
      return query.order('attendance_date', { ascending: false });
    })(),
  ]);
  if (batchError || sessionResult.error) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const sessions = sessionResult.data ?? [];
  const sessionIds = sessions.map((row) => row.id);
  if (!sessionIds.length) return { records: [], total: 0, visits: [], timezone: institute.timezone };
  const assignmentIds = assignments.map((row) => row.id);
  const { data: attendance, error: attendanceError } = await db.from('academic_student_attendance')
    .select('id,attendance_session_id,batch_assignment_id,status,marked_at')
    .eq('institute_id', instituteId).in('attendance_session_id', sessionIds).in('batch_assignment_id', assignmentIds);
  if (attendanceError) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');

  const lectureIds = [...new Set(sessions.map((row) => row.lecture_id).filter((id): id is string => Boolean(id)))];
  const [{ data: lectures, error: lectureError }, { data: courses, error: courseError }, { data: branches, error: branchError }] = await Promise.all([
    lectureIds.length ? db.from('academic_lectures').select('id,title,subject_id,professor_id,classroom_id,starts_at,ends_at,status').eq('institute_id', instituteId).in('id', lectureIds) : Promise.resolve({ data: null, error: null }),
    filteredEnrollments.length ? db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', [...new Set(filteredEnrollments.map((row) => row.course_id))]) : Promise.resolve({ data: null, error: null }),
    db.from('institute_branches').select('id,code,name').eq('institute_id', instituteId).in('id', [...new Set((batches ?? []).map((row) => row.branch_id))]),
  ]);
  if (lectureError || courseError || branchError) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const lecturesById = new Map((lectures ?? []).map((row) => [row.id, row]));
  const batchesById = new Map((batches ?? []).map((row) => [row.id, row]));
  const enrollmentsById = new Map(filteredEnrollments.map((row) => [row.id, row]));
  const assignmentsById = new Map(assignments.map((row) => [row.id, row]));
  const coursesById = new Map((courses ?? []).map((row) => [row.id, row]));
  const branchesById = new Map((branches ?? []).map((row) => [row.id, row]));

  const validRows = (attendance ?? []).flatMap((mark) => {
    const session = sessions.find((row) => row.id === mark.attendance_session_id);
    const assignment = assignmentsById.get(mark.batch_assignment_id);
    const enrollment = assignment ? enrollmentsById.get(assignment.enrollment_id) : undefined;
    const batch = session ? batchesById.get(session.batch_id) : undefined;
    if (!session || !assignment || !enrollment || !batch || assignment.batch_id !== session.batch_id) return [];
    const window = studentAssignmentWindow(assignment, enrollment, institute.timezone);
    if (session.attendance_date < window.from || (window.through && session.attendance_date > window.through)) return [];
    const lecture = session.lecture_id ? lecturesById.get(session.lecture_id) ?? null : null;
    if (attendanceType === 'lecture' && (!lecture || lecture.status === 'cancelled')) return [];
    const subjectId = lecture?.subject_id ?? null;
    if (filters.subject_id && subjectId !== filters.subject_id) return [];
    return [{ mark, session, assignment, enrollment, batch, lecture, subject: null as { id: string; code: string; name: string } | null }];
  });
  const subjectIds = [...new Set(validRows.map((row) => row.lecture?.subject_id).filter((id): id is string => Boolean(id)))];
  const professorIds = [...new Set(validRows.map((row) => row.lecture?.professor_id).filter((id): id is string => Boolean(id)))];
  const classroomIds = [...new Set(validRows.map((row) => row.lecture?.classroom_id).filter((id): id is string => Boolean(id)))];
  const [{ data: subjects, error: subjectError }, { data: professors, error: professorError }, { data: classrooms, error: classroomError }] = await Promise.all([
    subjectIds.length ? db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: null, error: null }),
    professorIds.length ? db.from('institute_professors').select('id,professor_code,member_id').eq('institute_id', instituteId).in('id', professorIds) : Promise.resolve({ data: null, error: null }),
    classroomIds.length ? db.from('institute_classrooms').select('id,code,name,branch_id').eq('institute_id', instituteId).in('id', classroomIds) : Promise.resolve({ data: null, error: null }),
  ]);
  if (subjectError || professorError || classroomError) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const memberIds = [...new Set((professors ?? []).map((row) => row.member_id))];
  const { data: members, error: memberError } = memberIds.length
    ? await db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', memberIds)
    : { data: null, error: null };
  if (memberError) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
  const subjectsById = new Map((subjects ?? []).map((row) => [row.id, row]));
  const membersById = new Map((members ?? []).map((row) => [row.id, row]));
  const professorsById = new Map((professors ?? []).map((row) => {
    const member = membersById.get(row.member_id);
    return [row.id, { id: row.id, professor_code: row.professor_code, name: [member?.first_name, member?.last_name].filter(Boolean).join(' '), photo_url: member?.avatar_url ?? null }];
  }));
  const classroomsById = new Map((classrooms ?? []).map((row) => [row.id, row]));

  let visits: Array<{ id: string; branch_id: string; attendance_date: string; status: string; checked_in_at: string; checked_out_at: string | null }> = [];
  if (attendanceType === 'daily') {
    let visitQuery = db.from('institute_attendance_visits').select('id,branch_id,attendance_date,status,checked_in_at,checked_out_at')
      .eq('institute_id', instituteId).eq('student_id', studentId).neq('status', 'voided').is('voided_at', null)
      .in('branch_id', [...new Set((batches ?? []).map((row) => row.branch_id))]);
    if (filters.from_date) visitQuery = visitQuery.gte('attendance_date', filters.from_date);
    if (filters.to_date) visitQuery = visitQuery.lte('attendance_date', filters.to_date);
    const { data, error } = await visitQuery.order('checked_in_at', { ascending: false });
    if (error) throw new AppError(500, 'STUDENT_ATTENDANCE_LOOKUP_FAILED', 'Unable to load student attendance');
    visits = data ?? [];
  }

  const records = validRows.map(({ mark, session, assignment, enrollment, batch, lecture }) => {
    const subject = lecture?.subject_id ? subjectsById.get(lecture.subject_id) ?? null : null;
    const branch = branchesById.get(batch.branch_id) ?? null;
    const matchingVisits = attendanceType === 'daily' ? visits.filter((visit) => visit.attendance_date === session.attendance_date && visit.branch_id === batch.branch_id) : [];
    return {
      id: mark.id, status: mark.status, marked_at: mark.marked_at,
      attendance_date: session.attendance_date, attendance_type: session.attendance_type,
      session_id: session.id, batch_assignment_id: assignment.id,
      course: coursesById.get(enrollment.course_id) ?? null,
      batch: { id: batch.id, code: batch.code, name: batch.name }, branch,
      lecture: lecture ? {
        id: lecture.id, title: lecture.title, starts_at: lecture.starts_at, ends_at: lecture.ends_at, status: lecture.status,
        subject, faculty: professorsById.get(lecture.professor_id) ?? null,
        location: lecture.classroom_id ? classroomsById.get(lecture.classroom_id) ?? null : null,
      } : null,
      check_in_at: matchingVisits[0]?.checked_in_at ?? null,
      check_out_at: matchingVisits.find((visit) => visit.checked_out_at)?.checked_out_at ?? null,
      visits: matchingVisits.map((visit) => ({ id: visit.id, status: visit.status, checked_in_at: visit.checked_in_at, checked_out_at: visit.checked_out_at })),
    };
  }).sort((a, b) => b.attendance_date.localeCompare(a.attendance_date) || (b.lecture?.starts_at ?? b.marked_at).localeCompare(a.lecture?.starts_at ?? a.marked_at) || a.id.localeCompare(b.id));
  return { records, total: records.length, visits, timezone: institute.timezone };
};

export const studentAttendanceHistory = async (
  instituteId: string, studentId: string, attendanceType: 'daily' | 'lecture', query: StudentAttendanceHistoryQuery,
) => {
  const { records, total, timezone } = await loadStudentAttendanceRows(instituteId, studentId, attendanceType, query);
  return { records: records.slice(query.offset, query.offset + query.limit), total, limit: query.limit, offset: query.offset, timezone };
};

const studentMetrics = (records: Array<{ status: string }>) => {
  const present = records.filter((row) => row.status === 'present').length;
  const late = records.filter((row) => row.status === 'late').length;
  const absent = records.filter((row) => row.status === 'absent').length;
  const excused = records.filter((row) => row.status === 'excused').length;
  const attended = present + late;
  const denominator = attended + absent;
  return { total_sessions: records.length, present, late, absent, excused, attended, missed: absent, attendance_percentage: denominator ? Math.round((attended * 10000) / denominator) / 100 : null };
};

export const studentAttendanceSummary = async (instituteId: string, studentId: string, filters: StudentAttendanceReadFilters) => {
  const [{ records: lectureRecords }, { records: dailyRecords }] = await Promise.all([
    loadStudentAttendanceRows(instituteId, studentId, 'lecture', filters),
    loadStudentAttendanceRows(instituteId, studentId, 'daily', filters),
  ]);
  const groupBy = <T extends { status: string }, P extends object>(records: T[], keyFor: (row: T) => string | null, projection: (key: string) => P | null): Array<P & ReturnType<typeof studentMetrics>> => {
    const groups = new Map<string, T[]>();
    for (const record of records) { const key = keyFor(record); if (key) groups.set(key, [...(groups.get(key) ?? []), record]); }
    return [...groups].flatMap(([key, rows]) => { const projected = projection(key); return projected ? [{ ...projected, ...studentMetrics(rows) }] : []; });
  };
  const courseById = new Map(lectureRecords.flatMap((row) => row.course ? [[row.course.id, row.course] as const] : []));
  const subjectById = new Map(lectureRecords.filter((row) => row.lecture?.subject).map((row) => [row.lecture!.subject!.id, row.lecture!.subject!]));
  return {
    lectures: { ...studentMetrics(lectureRecords), total_eligible_lectures: lectureRecords.length, attended_lectures: lectureRecords.filter((row) => row.status === 'present' || row.status === 'late').length, missed_lectures: lectureRecords.filter((row) => row.status === 'absent').length },
    daily: studentMetrics(dailyRecords),
    courses: groupBy(lectureRecords, (row) => row.course?.id ?? null, (id) => courseById.get(id) ?? null),
    subjects: groupBy(lectureRecords.filter((row) => row.lecture?.subject), (row) => row.lecture?.subject?.id ?? null, (id) => subjectById.get(id) ?? null),
  };
};

const mapAttendanceError = (error: { code?: string; message?: string }): never => {
  const message = error.message ?? '';
  const mappings: Array<[string, number, string, string]> = [
    ['ATTENDANCE_ACCESS_DENIED', 403, 'PERMISSION_DENIED', 'You do not have permission to access academic attendance'],
    ['ATTENDANCE_BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch'],
    ['ATTENDANCE_PROFESSOR_ASSIGNMENT_REQUIRED', 403, 'PROFESSOR_ASSIGNMENT_REQUIRED', 'You are not assigned to this batch or lecture on the attendance date'],
    ['ATTENDANCE_LECTURE_NOT_FOUND', 404, 'LECTURE_NOT_FOUND', 'Lecture not found in this institute'],
    ['ATTENDANCE_BATCH_NOT_FOUND', 404, 'BATCH_NOT_FOUND', 'Batch not found in this institute'],
    ['ATTENDANCE_FUTURE_DATE', 400, 'FUTURE_ATTENDANCE_DATE', 'Daily attendance cannot be recorded for a future date'],
    ['ATTENDANCE_SESSION_NOT_FOUND', 404, 'ATTENDANCE_SESSION_NOT_FOUND', 'Attendance session not found in this institute'],
    ['ATTENDANCE_RECORD_NOT_FOUND', 404, 'ATTENDANCE_RECORD_NOT_FOUND', 'Attendance record not found in this session'],
    ['ATTENDANCE_LECTURE_CANCELLED', 409, 'LECTURE_CANCELLED', 'Attendance cannot be created for a cancelled lecture'],
    ['ATTENDANCE_LECTURE_NOT_MARKABLE', 409, 'LECTURE_NOT_MARKABLE', 'Attendance may be marked only while the lecture is in progress or completed'],
    ['ATTENDANCE_SESSION_NOT_DRAFT', 409, 'SESSION_NOT_DRAFT', 'Attendance session must be a draft to accept marks'],
    ['ATTENDANCE_SESSION_NOT_FINALIZABLE', 409, 'SESSION_NOT_FINALIZABLE', 'Attendance session cannot be finalized in its current state'],
    ['ATTENDANCE_SESSION_CANCELLED', 409, 'SESSION_CANCELLED', 'Cancelled attendance cannot be changed'],
    ['ATTENDANCE_UNMARKED_ROSTER', 409, 'UNMARKED_ROSTER', 'Mark every eligible student before finalizing attendance'],
    ['ATTENDANCE_ASSIGNMENT_INELIGIBLE', 409, 'STUDENT_NOT_ELIGIBLE', 'Student was not assigned to this batch on the attendance date'],
    ['ATTENDANCE_DUPLICATE_ENROLLMENT', 409, 'DUPLICATE_ENROLLMENT', 'Enrollment already has attendance in this session'],
    ['ATTENDANCE_DUPLICATE_BULK_ROW', 400, 'DUPLICATE_BULK_ROW', 'A student can appear only once in a bulk request'],
    ['ATTENDANCE_REOPEN_NOT_ALLOWED', 409, 'REOPEN_NOT_ALLOWED', 'Attendance session cannot be reopened'],
    ['ATTENDANCE_CORRECTION_INVALID', 400, 'VALIDATION_ERROR', 'Attendance correction is invalid'],
    ['ATTENDANCE_LECTURE_HAS_MARKS', 409, 'LECTURE_HAS_ATTENDANCE', 'A lecture with marked or finalized attendance cannot be rescheduled'],
    ['ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE', 409, 'FINALIZED_HISTORY_IMMUTABLE', 'A batch assignment referenced by finalized attendance cannot be changed'],
    ['ATTENDANCE_INVALID_PAYLOAD', 400, 'VALIDATION_ERROR', 'Attendance request is invalid'],
  ];
  for (const [needle, status, code, description] of mappings) {
    if (message.includes(needle)) throw new AppError(status, code, description);
  }
  if (error.code === '23505' || error.code === '23P01') {
    throw new AppError(409, 'ATTENDANCE_CONFLICT', 'Attendance conflicts with an existing session or record');
  }
  throw new AppError(500, 'ATTENDANCE_OPERATION_FAILED', 'Unable to complete the attendance operation');
};

const manage = async <T>(token: string, instituteId: string, action: string, payload: object): Promise<T> => {
  const { data, error } = await userDb(token).rpc('manage_academic_lecture_attendance', {
    p_institute_id: instituteId, p_action: action, p_payload: payload as Json,
  });
  if (error) mapAttendanceError(error);
  return data as T;
};

export const createSession = (token: string, instituteId: string, lectureId: string) =>
  manage<{ session: AcademicAttendanceSession }>(token, instituteId, 'create_session', { lecture_id: lectureId });

export const createDailySession = (
  token: string, instituteId: string, batchId: string, input: CreateDailyAttendanceSessionInput,
) => manage<{ session: AcademicAttendanceSession; created: boolean }>(
  token, instituteId, 'create_daily_session', { batch_id: batchId, attendance_date: input.attendance_date },
);

export const markOne = (token: string, instituteId: string, sessionId: string, input: MarkAttendanceInput) =>
  manage<{ records: AcademicAttendanceRecord[] }>(token, instituteId, 'mark_one', { attendance_session_id: sessionId, ...input });

export const markBulk = (token: string, instituteId: string, sessionId: string, input: BulkMarkAttendanceInput) =>
  manage<{ records: AcademicAttendanceRecord[] }>(token, instituteId, 'mark_bulk', { attendance_session_id: sessionId, records: input.records });

export const finalize = (token: string, instituteId: string, sessionId: string) =>
  manage<{ session: AcademicAttendanceSession }>(token, instituteId, 'finalize', { attendance_session_id: sessionId });

export const reopen = (token: string, instituteId: string, sessionId: string, input: ReopenAttendanceInput) =>
  manage<{ session: AcademicAttendanceSession }>(token, instituteId, 'reopen', { attendance_session_id: sessionId, ...input });

export const correct = (token: string, instituteId: string, sessionId: string, input: CorrectAttendanceInput) =>
  manage<{ record: AcademicAttendanceRecord }>(token, instituteId, 'correct', { attendance_session_id: sessionId, ...input });

export const getSession = async (token: string, instituteId: string, sessionId: string) => {
  const { data, error } = await userDb(token).from('academic_attendance_sessions')
    .select('*').eq('institute_id', instituteId).eq('id', sessionId).maybeSingle();
  if (error) mapAttendanceError(error);
  if (!data) throw new AppError(404, 'ATTENDANCE_SESSION_NOT_FOUND', 'Attendance session not found in this institute');
  return data as unknown as AcademicAttendanceSession;
};

export const getRoster = async (token: string, instituteId: string, sessionId: string) => {
  const { data, error } = await userDb(token).rpc('list_academic_attendance_roster', {
    p_institute_id: instituteId, p_attendance_session_id: sessionId,
  });
  if (error) mapAttendanceError(error);
  return data;
};

export const listSessions = async (token: string, instituteId: string, query: ListAttendanceSessionsQuery): Promise<AcademicAttendanceListPage> => {
  const { data, error } = await userDb(token).rpc('list_academic_attendance_sessions_v2', {
    p_institute_id: instituteId, ...(query.batch_id ? { p_batch_id: query.batch_id } : {}),
    ...(query.subject_id ? { p_subject_id: query.subject_id } : {}),
    ...(query.attendance_type ? { p_attendance_type: query.attendance_type } : {}),
    ...(query.from_date ? { p_from_date: query.from_date } : {}),
    ...(query.to_date ? { p_to_date: query.to_date } : {}), ...(query.status ? { p_status: query.status } : {}),
    p_limit: query.limit, p_offset: query.offset,
  });
  if (error) mapAttendanceError(error);
  return data as unknown as AcademicAttendanceListPage;
};

export const listEvents = async (token: string, instituteId: string, sessionId: string): Promise<AcademicAttendanceEventsPage> => {
  const { data, error, count } = await userDb(token).from('academic_attendance_events')
    .select('*', { count: 'exact' }).eq('institute_id', instituteId).eq('attendance_session_id', sessionId)
    .order('created_at', { ascending: true }).order('id', { ascending: true });
  if (error) mapAttendanceError(error);
  return { events: (data ?? []) as unknown as Record<string, unknown>[], total: count ?? 0 };
};

export const studentHistory = async (token: string, instituteId: string, studentId: string, query: AttendanceHistoryQuery) => {
  const { data, error } = await userDb(token).rpc('get_student_academic_attendance_history', {
    p_institute_id: instituteId, p_student_id: studentId,
    p_attendance_type: query.attendance_type ?? 'lecture',
    ...(query.from_date ? { p_from_date: query.from_date } : {}),
    ...(query.to_date ? { p_to_date: query.to_date } : {}), p_limit: query.limit, p_offset: query.offset,
  });
  if (error) mapAttendanceError(error);
  return data;
};

export const summary = async (
  token: string, instituteId: string, filters: AttendanceSummaryQuery & { batch_id?: string; subject_id?: string },
) => {
  const rpcName = filters.attendance_type === 'daily' ? 'get_academic_daily_attendance_summary' : 'get_academic_attendance_summary';
  const { data, error } = filters.attendance_type === 'daily'
    ? await userDb(token).rpc(rpcName, {
      p_institute_id: instituteId, ...(filters.batch_id ? { p_batch_id: filters.batch_id } : {}),
      ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
      ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
    })
    : await userDb(token).rpc(rpcName, {
    p_institute_id: instituteId, ...(filters.batch_id ? { p_batch_id: filters.batch_id } : {}),
    ...(filters.subject_id ? { p_subject_id: filters.subject_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
  });
  if (error) mapAttendanceError(error);
  return data;
};
