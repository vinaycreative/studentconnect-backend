import { userDb } from '../../../config/db.js';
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
