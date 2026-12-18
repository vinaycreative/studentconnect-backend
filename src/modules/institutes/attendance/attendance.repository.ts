import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import type {
  CheckInInput,
  CheckOutInput,
  CorrectVisitInput,
  FeeDecisionInput,
  ListOnPremisesQuery,
  ListVisitsQuery,
  ManualVisitInput,
  StudentVisitsQuery,
} from './attendance.schema.js';
import type {
  InstituteAttendanceVisit, InstituteAttendanceVisitEvent, PaginatedInstituteAttendanceVisits,
  InstituteAttendanceScanResult,
} from './attendance.types.js';

const mapAttendanceError = (error: { code?: string; message?: string; details?: string }): never => {
  const message = error.message ?? '';
  const errors: Array<[string, number, string, string]> = [
    ['CARD_TOKEN_NOT_RESOLVED', 404, 'CARD_NOT_FOUND', 'No active student ID card matches this identifier'],
    ['CARD_ACCESS_DENIED', 403, 'PERMISSION_DENIED', 'You do not have permission to resolve this student ID card'],
    ['ATTENDANCE_ACCESS_DENIED', 403, 'PERMISSION_DENIED', 'You do not have permission to access institute attendance'],
    ['ATTENDANCE_BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch'],
    ['ATTENDANCE_BRANCH_NOT_FOUND', 404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute'],
    ['ATTENDANCE_BRANCH_INACTIVE', 409, 'BRANCH_INACTIVE', 'Attendance cannot be recorded at an inactive branch'],
    ['ATTENDANCE_STUDENT_INELIGIBLE', 409, 'STUDENT_NOT_ELIGIBLE', 'Student must have an active profile and an active enrollment'],
    ['ATTENDANCE_VISIT_ALREADY_OPEN', 409, 'VISIT_ALREADY_OPEN', 'Student already has an open visit for this institute-local date'],
    ['ATTENDANCE_VISIT_OVERLAP', 409, 'VISIT_TIME_OVERLAP', 'Visit time overlaps another recorded visit'],
    ['ATTENDANCE_OPEN_VISIT_NOT_FOUND', 409, 'OPEN_VISIT_NOT_FOUND', 'Student has no open visit at this branch'],
    ['ATTENDANCE_VISIT_BRANCH_MISMATCH', 409, 'VISIT_BRANCH_MISMATCH', 'Open visit belongs to a different branch'],
    ['ATTENDANCE_VISIT_NOT_FOUND', 404, 'VISIT_NOT_FOUND', 'Attendance visit not found in this institute'],
    ['ATTENDANCE_VISIT_VOIDED', 409, 'VISIT_VOIDED', 'A voided attendance visit cannot be changed'],
    ['ATTENDANCE_REOPEN_NOT_ALLOWED', 409, 'VISIT_REOPEN_NOT_ALLOWED', 'Attendance correction cannot reopen a closed visit'],
    ['ATTENDANCE_INVALID_TIME_RANGE', 400, 'VALIDATION_ERROR', 'Attendance timestamps are invalid'],
    ['ATTENDANCE_INVALID_PAYLOAD', 400, 'VALIDATION_ERROR', 'Attendance request is invalid'],
    ['ATTENDANCE_CARD_INVALID', 404, 'CARD_INVALID', 'The student ID card is invalid, revoked, or replaced'],
    ['ATTENDANCE_STUDENT_INACTIVE', 409, 'STUDENT_INACTIVE', 'The student profile is inactive or archived'],
    ['ATTENDANCE_LECTURE_NOT_FOUND', 404, 'LECTURE_NOT_FOUND', 'Lecture not found in this institute'],
    ['ATTENDANCE_LECTURE_BRANCH_MISMATCH', 409, 'BRANCH_MISMATCH', 'Lecture is not assigned to the scanned branch'],
    ['ATTENDANCE_LECTURE_DATE_MISMATCH', 409, 'LECTURE_DATE_MISMATCH', 'Lecture is not scheduled for the attendance date'],
    ['ATTENDANCE_LECTURE_CANCELLED', 409, 'LECTURE_CANCELLED', 'Cancelled lectures cannot receive attendance'],
    ['ATTENDANCE_LECTURE_NOT_MARKABLE', 409, 'ATTENDANCE_WINDOW_RESTRICTED', 'Lecture must be in progress or completed before attendance can be recorded'],
    ['ATTENDANCE_ENROLLMENT_MISMATCH', 409, 'ENROLLMENT_MISMATCH', 'Student does not have an active effective enrollment for this lecture'],
    ['ATTENDANCE_BATCH_MISMATCH', 409, 'BATCH_MISMATCH', 'Student does not have an active effective allocation to this lecture batch'],
    ['ATTENDANCE_SESSION_CANCELLED', 409, 'SESSION_CANCELLED', 'Cancelled attendance sessions cannot receive marks'],
    ['ATTENDANCE_IDEMPOTENCY_KEY_REUSE', 409, 'IDEMPOTENCY_KEY_REUSE', 'The fee-decision idempotency key was used for another request'],
  ];
  for (const [needle, status, code, description] of errors) {
    if (message.includes(needle)) throw new AppError(status, code, description);
  }
  if (error.code === '23P01' || error.code === '23505') {
    throw new AppError(409, 'VISIT_TIME_OVERLAP', 'Attendance visit overlaps an existing visit');
  }
  const diagnostics = `${message}\n${error.details ?? ''}`;
  const category = /fetch failed|network error|socket/i.test(diagnostics) ? 'transport_error' : 'unmapped_rpc_error';
  const transportCode = diagnostics.match(/\b(?:ECONNRESET|ECONNREFUSED|EPIPE|EADDRNOTAVAIL|UND_ERR_[A-Z_]+)\b/)?.[0] ?? null;
  logger.error({ rpcCode: error.code || null }, `Unhandled attendance RPC error [${category}${transportCode ? `:${transportCode}` : ''}]`);
  throw new AppError(500, 'ATTENDANCE_OPERATION_FAILED', 'Unable to complete the attendance operation');
};

const manageVisit = async <T>(token: string, instituteId: string, action: string, payload: object): Promise<T> => {
  const { data, error } = await userDb(token).rpc('manage_institute_attendance_visit', {
    p_institute_id: instituteId,
    p_action: action,
    p_payload: payload as Json,
  });
  if (error) mapAttendanceError(error);
  return data as unknown as T;
};

export const checkIn = (token: string, instituteId: string, input: CheckInInput) =>
  manageVisit<InstituteAttendanceScanResult>(token, instituteId, 'check_in', input);

export const checkOut = (token: string, instituteId: string, input: CheckOutInput) =>
  manageVisit<InstituteAttendanceVisit>(token, instituteId, 'check_out', input);

export const createManualVisit = (token: string, instituteId: string, input: ManualVisitInput) =>
  manageVisit<InstituteAttendanceScanResult>(token, instituteId, 'manual', input);

export const recordFeeDecision = (token: string, instituteId: string, input: FeeDecisionInput) =>
  manageVisit<InstituteAttendanceScanResult>(token, instituteId, 'fee_decision', input);

export const correctVisit = (token: string, instituteId: string, visitId: string, input: CorrectVisitInput) =>
  manageVisit<InstituteAttendanceVisit>(token, instituteId, 'correct', { visit_id: visitId, ...input });

const listVisits = async (
  token: string,
  instituteId: string,
  filters: { branch_id?: string; attendance_date?: string; student_id?: string; open_only?: boolean; limit: number; offset: number },
): Promise<PaginatedInstituteAttendanceVisits> => {
  const { data, error } = await userDb(token).rpc('list_institute_attendance_visits', {
    p_institute_id: instituteId,
    ...(filters.branch_id ? { p_branch_id: filters.branch_id } : {}),
    ...(filters.attendance_date ? { p_attendance_date: filters.attendance_date } : {}),
    ...(filters.student_id ? { p_student_id: filters.student_id } : {}),
    p_open_only: filters.open_only ?? false,
    p_limit: filters.limit,
    p_offset: filters.offset,
  });
  if (error) mapAttendanceError(error);
  return data as unknown as PaginatedInstituteAttendanceVisits;
};

export const listDailyVisits = (token: string, instituteId: string, filters: ListVisitsQuery) =>
  listVisits(token, instituteId, filters);

export const listOnPremises = (token: string, instituteId: string, filters: ListOnPremisesQuery) =>
  listVisits(token, instituteId, { ...filters, open_only: true });

export const listStudentVisits = (token: string, instituteId: string, studentId: string, filters: StudentVisitsQuery) =>
  listVisits(token, instituteId, { ...filters, student_id: studentId });

export const listVisitEvents = async (token: string, instituteId: string, visitId: string) => {
  const { data, error } = await userDb(token).from('institute_attendance_visit_events')
    .select('id,institute_id,visit_id,actor_member_id,event_type,reason,before_state,after_state,created_at')
    .eq('institute_id', instituteId).eq('visit_id', visitId)
    .order('created_at', { ascending: true }).order('id', { ascending: true });
  if (error) mapAttendanceError(error);
  return (data ?? []) as InstituteAttendanceVisitEvent[];
};
