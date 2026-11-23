import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAttendanceController } from '../src/modules/attendance/attendance.controller.js';
import { createAttendanceService } from '../src/modules/attendance/attendance.service.js';
import { errorHandler } from '../src/shared/errors.js';
import { requireRole } from '../src/shared/tenant.js';
import type {
  AttendanceRecordItem,
  AttendanceRepository,
  AttendanceSessionRecord,
} from '../src/modules/attendance/attendance.repository.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Attendance Module', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  const validBatchId = 'a0000000-0000-4000-a000-000000000001';
  const validSessionId = 'b0000000-0000-4000-a000-000000000001';
  const validStudentId = 'c0000000-0000-4000-a000-000000000001';
  const validStudentId2 = 'c0000000-0000-4000-a000-000000000002';
  const activeQrToken = 'ATT-test-token-active-1234567890';
  const expiredQrToken = 'ATT-test-token-expired-1234567890';

  function createMockRepo(overrides: Partial<AttendanceRepository> = {}): AttendanceRepository {
    const futureDate = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const pastDate = new Date(Date.now() - 30 * 60 * 1000).toISOString();

    const sessions: AttendanceSessionRecord[] = [
      {
        id: validSessionId,
        institute_id: 'inst-1',
        branch_id: null,
        batch_id: validBatchId,
        session_date: '2026-06-15',
        title: 'Morning Physics Lecture',
        qr_code_token: activeQrToken,
        qr_expires_at: futureDate,
        status: 'active',
        created_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        batch: { id: validBatchId, name: 'Morning Batch A', code: 'MBA' },
      },
      {
        id: 'b0000000-0000-4000-a000-000000000002',
        institute_id: 'inst-1',
        branch_id: null,
        batch_id: validBatchId,
        session_date: '2026-06-14',
        title: 'Expired QR Session',
        qr_code_token: expiredQrToken,
        qr_expires_at: pastDate,
        status: 'active',
        created_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const records: AttendanceRecordItem[] = [
      {
        id: 'rec-1',
        institute_id: 'inst-1',
        session_id: validSessionId,
        student_id: validStudentId,
        batch_id: validBatchId,
        status: 'present',
        check_in_time: '2026-06-15T09:05:00Z',
        method: 'qr_scan',
        remarks: 'Checked in via dynamic QR code',
        marked_by: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        student: { id: validStudentId, admission_number: 'ADM-001', first_name: 'Aarav', last_name: 'Patil' },
      },
      {
        id: 'rec-2',
        institute_id: 'inst-1',
        session_id: validSessionId,
        student_id: validStudentId2,
        batch_id: validBatchId,
        status: 'absent',
        check_in_time: '2026-06-15T09:00:00Z',
        method: 'manual',
        remarks: 'Uninformed absence',
        marked_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        student: { id: validStudentId2, admission_number: 'ADM-002', first_name: 'Priya', last_name: 'Sharma' },
      },
    ];

    return {
      createSession: async (_instId, input, qrToken, qrExpiresAt, createdBy) => ({
        id: 'b0000000-0000-4000-a000-000000000003',
        institute_id: 'inst-1',
        branch_id: input.branchId ?? null,
        batch_id: input.batchId,
        session_date: input.sessionDate ?? '2026-06-15',
        title: input.title,
        qr_code_token: qrToken,
        qr_expires_at: qrExpiresAt,
        status: 'active',
        created_by: createdBy ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      listSessions: async () => ({ sessions, total: sessions.length }),
      getSessionById: async (_instId, id) => sessions.find((s) => s.id === id) ?? null,
      getSessionByQrToken: async (_instId, token) => sessions.find((s) => s.qr_code_token === token) ?? null,
      updateSessionQr: async () => {},
      closeSession: async () => {},
      upsertAttendanceRecord: async (_instId, sessionId, studentId, batchId, status, method, remarks) => ({
        id: 'rec-new',
        institute_id: 'inst-1',
        session_id: sessionId,
        student_id: studentId,
        batch_id: batchId,
        status: status as AttendanceRecordItem['status'],
        method: method as AttendanceRecordItem['method'],
        remarks: remarks ?? null,
        marked_by: null,
        check_in_time: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      bulkUpsertAttendanceRecords: async (items) =>
        items.map((item, idx) => ({
          id: `rec-bulk-${idx}`,
          institute_id: item.institute_id,
          session_id: item.session_id,
          student_id: item.student_id,
          batch_id: item.batch_id,
          status: item.status,
          method: item.method,
          remarks: item.remarks ?? null,
          marked_by: item.marked_by ?? null,
          check_in_time: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })),
      getSessionRecords: async () => records,
      getStudentAttendanceRecords: async () => records.filter((r) => r.student_id === validStudentId),
      getBatchAttendanceRecords: async () => records,
      getStudentByUserId: async () => ({ id: validStudentId, institute_id: 'inst-1' }),
      ...overrides,
    };
  }

  function createTestApp(options: {
    repo?: AttendanceRepository;
    authContext?: AuthContext;
  } = {}) {
    const app = express();
    app.use(express.json());

    app.use((req, _res, next) => {
      if (options.authContext) {
        req.auth = { ...options.authContext };
      }
      next();
    });

    const repo = options.repo ?? createMockRepo();
    const service = createAttendanceService(repo);
    const controller = createAttendanceController(() => service);

    app.post('/v1/attendance/sessions', requireRole(['institute_admin', 'staff', 'teacher']), controller.createSession);
    app.get('/v1/attendance/sessions', controller.listSessions);
    app.get('/v1/attendance/sessions/:id', controller.getSession);
    app.post('/v1/attendance/sessions/:id/qr', requireRole(['institute_admin', 'staff', 'teacher']), controller.rotateQr);
    app.patch('/v1/attendance/sessions/:id/close', requireRole(['institute_admin', 'staff', 'teacher']), controller.closeSession);

    app.post('/v1/attendance/check-in', controller.checkIn);
    app.post('/v1/attendance/sessions/:id/mark-batch', requireRole(['institute_admin', 'staff', 'teacher']), controller.markBatch);

    app.get('/v1/attendance/students/:studentId', controller.getStudentAttendance);
    app.get('/v1/attendance/reports/batch', requireRole(['institute_admin', 'staff', 'teacher']), controller.getBatchReport);

    app.use(errorHandler);
    return app;
  }

  describe('Attendance Sessions & QR Lifecycle API', () => {
    it('creates an attendance session with dynamic QR code', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/attendance/sessions')
        .send({
          batchId: validBatchId,
          title: 'Maths Lecture',
          sessionDate: '2026-06-16',
          qrExpiryMinutes: 45,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.title).toBe('Maths Lecture');
      expect(res.body.data.qr_code_token).toBeDefined();
      expect(res.body.data.qr_expires_at).toBeDefined();
    });

    it('lists sessions for an institute', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get('/v1/attendance/sessions');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data[0].title).toBe('Morning Physics Lecture');
    });

    it('gets session detail with summary attendance counts', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get(`/v1/attendance/sessions/${validSessionId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.summary).toBeDefined();
      expect(res.body.data.summary.totalMarked).toBe(2);
      expect(res.body.data.summary.presentCount).toBe(1);
      expect(res.body.data.summary.absentCount).toBe(1);
    });

    it('rotates QR code token with new expiry timestamp', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app)
        .post(`/v1/attendance/sessions/${validSessionId}/qr`)
        .send({ expiryMinutes: 20 });

      expect(res.status).toBe(200);
      expect(res.body.data.qrCodeToken).toBeDefined();
      expect(res.body.data.qrExpiresAt).toBeDefined();
    });

    it('closes an attendance session', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).patch(`/v1/attendance/sessions/${validSessionId}/close`);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('closed');
    });
  });

  describe('QR Check-in & Manual Marking API', () => {
    it('successfully checks in student using valid active QR token', async () => {
      const app = createTestApp({
        authContext: { userId: 'u-student', email: 'student@inst.com', instituteId: 'inst-1', role: 'student', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/attendance/check-in')
        .send({ qrToken: activeQrToken, studentId: validStudentId });

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('present');
      expect(res.body.data.method).toBe('qr_scan');
    });

    it('rejects expired QR token with 400', async () => {
      const app = createTestApp({
        authContext: { userId: 'u-student', email: 'student@inst.com', instituteId: 'inst-1', role: 'student', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/attendance/check-in')
        .send({ qrToken: expiredQrToken, studentId: validStudentId });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('QR_TOKEN_EXPIRED');
    });

    it('rejects invalid or unknown QR token with 404', async () => {
      const app = createTestApp({
        authContext: { userId: 'u-student', email: 'student@inst.com', instituteId: 'inst-1', role: 'student', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/attendance/check-in')
        .send({ qrToken: 'ATT-invalid-fake-token-999999', studentId: validStudentId });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('INVALID_QR_TOKEN');
    });

    it('allows teacher to bulk mark batch attendance', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app)
        .post(`/v1/attendance/sessions/${validSessionId}/mark-batch`)
        .send({
          records: [
            { studentId: validStudentId, status: 'present' },
            { studentId: validStudentId2, status: 'absent', remarks: 'Medical leave' },
          ],
        });

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(2);
    });
  });

  describe('Student Attendance Records & Batch Reports API', () => {
    it('returns student attendance history and percentage', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get(`/v1/attendance/students/${validStudentId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.studentId).toBe(validStudentId);
      expect(res.body.data.summary.totalSessions).toBe(1);
      expect(res.body.data.summary.presentCount).toBe(1);
      expect(res.body.data.summary.attendancePercentage).toBe(100);
    });

    it('generates batch attendance report with per-student statistics', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get(`/v1/attendance/reports/batch?batchId=${validBatchId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.batchId).toBe(validBatchId);
      expect(res.body.data.totalStudents).toBe(2);
      expect(res.body.data.overallAveragePercentage).toBe(50); // One 100%, one 0%
    });

    it('denies students from accessing batch attendance reports (403)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u-student', email: 'student@inst.com', instituteId: 'inst-1', role: 'student', db: dummyDb },
      });

      const res = await request(app).get(`/v1/attendance/reports/batch?batchId=${validBatchId}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });
  });
});
