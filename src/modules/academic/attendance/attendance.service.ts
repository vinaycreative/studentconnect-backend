import type { InstituteContext } from '../../../shared/express.d.js';
import * as repo from './attendance.repository.js';
import type {
  AttendanceHistoryQuery, AttendanceSummaryQuery, BulkMarkAttendanceInput, CreateDailyAttendanceSessionInput,
  CorrectAttendanceInput, ListAttendanceSessionsQuery, MarkAttendanceInput, ReopenAttendanceInput,
} from './attendance.schema.js';

export const createAcademicAttendanceService = () => ({
  createSession: (token: string, context: InstituteContext, lectureId: string) => repo.createSession(token, context.instituteId, lectureId),
  createDailySession: (token: string, context: InstituteContext, batchId: string, input: CreateDailyAttendanceSessionInput) => repo.createDailySession(token, context.instituteId, batchId, input),
  markOne: (token: string, context: InstituteContext, sessionId: string, input: MarkAttendanceInput) => repo.markOne(token, context.instituteId, sessionId, input),
  markBulk: (token: string, context: InstituteContext, sessionId: string, input: BulkMarkAttendanceInput) => repo.markBulk(token, context.instituteId, sessionId, input),
  finalize: (token: string, context: InstituteContext, sessionId: string) => repo.finalize(token, context.instituteId, sessionId),
  reopen: (token: string, context: InstituteContext, sessionId: string, input: ReopenAttendanceInput) => repo.reopen(token, context.instituteId, sessionId, input),
  correct: (token: string, context: InstituteContext, sessionId: string, input: CorrectAttendanceInput) => repo.correct(token, context.instituteId, sessionId, input),
  getSession: (token: string, context: InstituteContext, sessionId: string) => repo.getSession(token, context.instituteId, sessionId),
  getRoster: (token: string, context: InstituteContext, sessionId: string) => repo.getRoster(token, context.instituteId, sessionId),
  listSessions: (token: string, context: InstituteContext, query: ListAttendanceSessionsQuery) => repo.listSessions(token, context.instituteId, query),
  listEvents: (token: string, context: InstituteContext, sessionId: string) => repo.listEvents(token, context.instituteId, sessionId),
  studentHistory: (token: string, context: InstituteContext, studentId: string, query: AttendanceHistoryQuery) => repo.studentHistory(token, context.instituteId, studentId, query),
  summary: (token: string, context: InstituteContext, filters: AttendanceSummaryQuery & { batch_id?: string; subject_id?: string }) => repo.summary(token, context.instituteId, filters),
});

export type AcademicAttendanceService = ReturnType<typeof createAcademicAttendanceService>;
export const academicAttendanceService = createAcademicAttendanceService();
