import { randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors.js';
import type { AttendanceRepository } from './attendance.repository.js';
import type {
  CreateAttendanceSessionInput,
  ListSessionsQuery,
  MarkBatchAttendanceInput,
  QrCheckInInput,
  StudentAttendanceQuery,
} from './attendance.schema.js';

export function createAttendanceService(repo: AttendanceRepository) {
  function generateQrToken(): string {
    return `ATT-${Date.now().toString(36)}-${randomBytes(16).toString('hex')}`;
  }

  function calculateExpiry(minutes: number): string {
    return new Date(Date.now() + minutes * 60 * 1000).toISOString();
  }

  return {
    async createSession(
      instituteId: string,
      input: CreateAttendanceSessionInput,
      createdBy?: string,
    ) {
      const qrToken = generateQrToken();
      const qrExpiresAt = calculateExpiry(input.qrExpiryMinutes ?? 30);

      try {
        return await repo.createSession(instituteId, input, qrToken, qrExpiresAt, createdBy);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_batch_date_title') || message.includes('unique constraint')) {
          throw new AppError(
            409,
            'SESSION_CONFLICT',
            `An attendance session titled '${input.title}' already exists for this batch on ${input.sessionDate ?? 'today'}`,
          );
        }
        throw new AppError(500, 'SESSION_CREATION_FAILED', `Failed to create attendance session: ${message}`);
      }
    },

    async listSessions(instituteId: string, query: ListSessionsQuery) {
      const { sessions, total } = await repo.listSessions(instituteId, query);
      return {
        sessions,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    },

    async getSession(instituteId: string, sessionId: string) {
      const session = await repo.getSessionById(instituteId, sessionId);
      if (!session) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');
      }

      const records = await repo.getSessionRecords(instituteId, sessionId);

      const presentCount = records.filter((r) => r.status === 'present').length;
      const lateCount = records.filter((r) => r.status === 'late').length;
      const absentCount = records.filter((r) => r.status === 'absent').length;
      const excusedCount = records.filter((r) => r.status === 'excused').length;

      return {
        ...session,
        summary: {
          totalMarked: records.length,
          presentCount,
          lateCount,
          absentCount,
          excusedCount,
        },
        records,
      };
    },

    async rotateQr(instituteId: string, sessionId: string, expiryMinutes = 15) {
      const session = await repo.getSessionById(instituteId, sessionId);
      if (!session) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');
      }

      if (session.status === 'closed') {
        throw new AppError(400, 'SESSION_CLOSED', 'Cannot rotate QR for a closed session');
      }

      const newQrToken = generateQrToken();
      const newExpiresAt = calculateExpiry(expiryMinutes);

      await repo.updateSessionQr(sessionId, newQrToken, newExpiresAt);

      return {
        qrCodeToken: newQrToken,
        qrExpiresAt: newExpiresAt,
      };
    },

    async closeSession(instituteId: string, sessionId: string) {
      const session = await repo.getSessionById(instituteId, sessionId);
      if (!session) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');
      }

      await repo.closeSession(sessionId);
      return { ...session, status: 'closed' };
    },

    async checkIn(
      instituteId: string,
      input: QrCheckInInput,
      caller?: { userId?: string; role?: string },
    ) {
      const session = await repo.getSessionByQrToken(instituteId, input.qrToken);
      if (!session) {
        throw new AppError(404, 'INVALID_QR_TOKEN', 'Invalid or unknown QR code');
      }

      if (session.status === 'closed') {
        throw new AppError(400, 'SESSION_CLOSED', 'This attendance session is closed');
      }

      if (session.qr_expires_at && new Date() > new Date(session.qr_expires_at)) {
        throw new AppError(
          400,
          'QR_TOKEN_EXPIRED',
          'QR code has expired. Please ask the instructor for an updated QR code.',
        );
      }

      let studentId = input.studentId;

      // If student is self checking-in via portal
      if (!studentId && caller?.userId) {
        const student = await repo.getStudentByUserId(caller.userId);
        if (student && student.institute_id === instituteId) {
          studentId = student.id;
        }
      }

      if (!studentId) {
        throw new AppError(400, 'STUDENT_REQUIRED', 'Student ID is required for check-in');
      }

      const record = await repo.upsertAttendanceRecord(
        instituteId,
        session.id,
        studentId,
        session.batch_id,
        'present',
        'qr_scan',
        'Checked in via dynamic QR code',
        caller?.userId,
      );

      return record;
    },

    async markBatch(
      instituteId: string,
      sessionId: string,
      input: MarkBatchAttendanceInput,
      markedBy?: string,
    ) {
      const session = await repo.getSessionById(instituteId, sessionId);
      if (!session) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');
      }

      if (session.status === 'closed') {
        throw new AppError(400, 'SESSION_CLOSED', 'Cannot mark attendance for a closed session');
      }

      const recordsToUpsert = input.records.map((r) => ({
        institute_id: instituteId,
        session_id: sessionId,
        student_id: r.studentId,
        batch_id: session.batch_id,
        status: r.status,
        method: 'manual' as const,
        remarks: r.remarks,
        marked_by: markedBy,
      }));

      return repo.bulkUpsertAttendanceRecords(recordsToUpsert);
    },

    async getStudentAttendance(
      instituteId: string,
      studentId: string,
      query: StudentAttendanceQuery,
    ) {
      const records = await repo.getStudentAttendanceRecords(instituteId, studentId, query);

      const totalSessions = records.length;
      const presentCount = records.filter((r) => r.status === 'present').length;
      const lateCount = records.filter((r) => r.status === 'late').length;
      const absentCount = records.filter((r) => r.status === 'absent').length;
      const excusedCount = records.filter((r) => r.status === 'excused').length;

      const effectivePresent = presentCount + lateCount;
      const attendancePercentage =
        totalSessions > 0 ? Number(((effectivePresent / totalSessions) * 100).toFixed(1)) : 100;

      return {
        studentId,
        summary: {
          totalSessions,
          presentCount,
          lateCount,
          absentCount,
          excusedCount,
          attendancePercentage,
        },
        records,
      };
    },

    async getBatchReport(
      instituteId: string,
      batchId: string,
      startDate?: string,
      endDate?: string,
    ) {
      const records = await repo.getBatchAttendanceRecords(instituteId, batchId, startDate, endDate);

      // Group records by student
      const studentMap = new Map<
        string,
        {
          studentId: string;
          admissionNumber: string;
          fullName: string;
          total: number;
          present: number;
          late: number;
          absent: number;
        }
      >();

      for (const r of records) {
        const sid = r.student_id;
        if (!studentMap.has(sid)) {
          studentMap.set(sid, {
            studentId: sid,
            admissionNumber: r.student?.admission_number ?? '',
            fullName: `${r.student?.first_name ?? ''} ${r.student?.last_name ?? ''}`.trim(),
            total: 0,
            present: 0,
            late: 0,
            absent: 0,
          });
        }
        const st = studentMap.get(sid)!;
        st.total += 1;
        if (r.status === 'present') st.present += 1;
        else if (r.status === 'late') st.late += 1;
        else if (r.status === 'absent') st.absent += 1;
      }

      const studentSummaries = Array.from(studentMap.values()).map((s) => ({
        ...s,
        percentage: s.total > 0 ? Number((((s.present + s.late) / s.total) * 100).toFixed(1)) : 100,
      }));

      const overallPercentage =
        studentSummaries.length > 0
          ? Number(
              (
                studentSummaries.reduce((sum, s) => sum + s.percentage, 0) / studentSummaries.length
              ).toFixed(1),
            )
          : 100;

      return {
        batchId,
        dateRange: { startDate: startDate ?? null, endDate: endDate ?? null },
        totalRecords: records.length,
        totalStudents: studentSummaries.length,
        overallAveragePercentage: overallPercentage,
        students: studentSummaries,
      };
    },
  };
}

export type AttendanceService = ReturnType<typeof createAttendanceService>;
