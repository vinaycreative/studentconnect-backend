import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createAcademicAttendanceRouter } from '../src/modules/academic/attendance/attendance.routes.js';
import type { AcademicAttendanceService } from '../src/modules/academic/attendance/attendance.service.js';
import {
  attendanceHistoryQuerySchema, attendanceSummaryQuerySchema, bulkMarkAttendanceSchema,
  correctAttendanceSchema, listAttendanceSessionsSchema, markAttendanceSchema,
  markAttendanceStatusSchema, reopenAttendanceSchema,
} from '../src/modules/academic/attendance/attendance.schema.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const instituteId = '2ea975ae-274d-4a8a-84f1-2f9ee5b6f8a1';
const batchId = '20d07565-ef95-47de-8aaa-4cd1204f665b';
const assignmentId = '4b2368a3-7521-4c15-bd70-5c34f5ce6670';
const sessionId = '550899cc-9ce8-4c41-b7f8-58e8547833a3';
const makeService = () => ({
  createSession: vi.fn(), createDailySession: vi.fn(), listSessions: vi.fn(), getSession: vi.fn(), getRoster: vi.fn(),
  markOne: vi.fn(), markBulk: vi.fn(), finalize: vi.fn(), reopen: vi.fn(), correct: vi.fn(),
  listEvents: vi.fn(), studentHistory: vi.fn(), summary: vi.fn(),
}) as unknown as AcademicAttendanceService;

const appFor = (service: AcademicAttendanceService) => {
  const auth: RequestHandler = (req, _res, next) => {
    req.instituteAuth = { accessToken: 'test-token' } as NonNullable<typeof req.instituteAuth>;
    next();
  };
  const context: RequestHandler = (req, _res, next) => {
    const memberId = '65e0d377-404a-44b7-93be-0c3c07e8ef38';
    req.instituteContext = {
      instituteId, memberId, branchAccessType: 'all', isOwner: true, instituteStatus: 'active',
    } satisfies InstituteContext;
    req.instituteRbac = { instituteId, memberId, isOwner: true, roles: [], permissions: [
      'academic.attendance.read', 'academic.attendance.manage', 'academic.attendance.correct',
    ] };
    next();
  };
  const pass: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use('/v1/institutes/:instituteId', createAcademicAttendanceRouter({
    service, authMiddleware: auth, contextMiddleware: context,
    subscriptionMiddleware: pass, featureMiddleware: pass,
  }));
  app.use(errorHandler);
  return app;
};

describe('BE-05/BE-08 academic attendance validation and API wiring', () => {
  it('validates mark, bulk, correction, and reopen payloads', () => {
    expect(markAttendanceSchema.parse({ batch_assignment_id: assignmentId, status: 'late' }).status).toBe('late');
    expect(markAttendanceStatusSchema.parse({ status: 'excused' })).toEqual({ status: 'excused' });
    expect(() => markAttendanceStatusSchema.parse({ status: 'present', batch_assignment_id: assignmentId })).toThrow();
    expect(() => bulkMarkAttendanceSchema.parse({ records: [
      { batch_assignment_id: assignmentId, status: 'present' },
      { batch_assignment_id: assignmentId, status: 'absent' },
    ] })).toThrow();
    expect(correctAttendanceSchema.parse({ record_id: sessionId, status: 'absent', reason: 'Verified with teacher' }).reason)
      .toBe('Verified with teacher');
    expect(() => correctAttendanceSchema.parse({ record_id: sessionId, status: 'absent', reason: ' ' })).toThrow();
    expect(reopenAttendanceSchema.parse({ reason: 'Data correction' }).reason).toBe('Data correction');
  });

  it('validates date filters, status filters, and pagination', () => {
    expect(listAttendanceSessionsSchema.parse({ from_date: '2027-01-01', to_date: '2027-01-31', limit: '25' }).limit).toBe(25);
    expect(attendanceHistoryQuerySchema.parse({ from_date: '2027-02-01' }).offset).toBe(0);
    expect(attendanceSummaryQuerySchema.parse({ to_date: '2027-02-28' }).to_date).toBe('2027-02-28');
    expect(() => listAttendanceSessionsSchema.parse({ status: 'open' })).toThrow();
    expect(() => attendanceHistoryQuerySchema.parse({ from_date: '2027-02-30' })).toThrow();
    expect(() => attendanceSummaryQuerySchema.parse({ from_date: '2027-03-02', to_date: '2027-03-01' })).toThrow();
    expect(listAttendanceSessionsSchema.parse({ attendance_type: 'daily' }).attendance_type).toBe('daily');
    expect(() => listAttendanceSessionsSchema.parse({ attendance_type: 'daily', subject_id: sessionId })).toThrow();
    expect(attendanceHistoryQuerySchema.parse({}).attendance_type).toBe('lecture');
    expect(attendanceSummaryQuerySchema.parse({ attendance_type: 'daily' }).attendance_type).toBe('daily');
  });

  it('creates or retrieves a daily session for an explicit institute-local date', async () => {
    const service = makeService();
    vi.mocked(service.createDailySession).mockResolvedValue({
      created: true, session: { id: sessionId },
    } as never);
    const response = await request(appFor(service))
      .post(`/v1/institutes/${instituteId}/batches/${batchId}/daily-attendance-sessions`)
      .send({ attendance_date: '2026-12-16' }).expect(201);
    expect(response.body.data.session.id).toBe(sessionId);
    expect(service.createDailySession).toHaveBeenCalledWith(
      'test-token', expect.objectContaining({ instituteId }), batchId, { attendance_date: '2026-12-16' },
    );
    vi.mocked(service.createDailySession).mockResolvedValue({
      created: false, session: { id: sessionId },
    } as never);
    await request(appFor(service))
      .post(`/v1/institutes/${instituteId}/batches/${batchId}/daily-attendance-sessions`)
      .send({ attendance_date: '2026-12-16' }).expect(200);
    await request(appFor(service))
      .post(`/v1/institutes/${instituteId}/batches/${batchId}/daily-attendance-sessions`)
      .send({ attendance_date: '2026-02-30' }).expect(400);
  });

  it('takes the individual student identifier from the route and validates only status fields in the body', async () => {
    const service = makeService();
    vi.mocked(service.markOne).mockResolvedValue({ records: [] } as never);
    const response = await request(appFor(service))
      .put(`/v1/institutes/${instituteId}/attendance-sessions/${sessionId}/records/${assignmentId}`)
      .send({ status: 'present' }).expect(200);
    expect(response.body.data).toEqual({ records: [] });
    expect(service.markOne).toHaveBeenCalledWith(
      'test-token', expect.objectContaining({ instituteId }), sessionId,
      { status: 'present', batch_assignment_id: assignmentId },
    );
    await request(appFor(service))
      .put(`/v1/institutes/${instituteId}/attendance-sessions/${sessionId}/records/${assignmentId}`)
      .send({ status: 'present', batch_assignment_id: 'invalid' }).expect(400);
  });
});
