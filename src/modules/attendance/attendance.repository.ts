import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateAttendanceSessionInput,
  ListSessionsQuery,
  StudentAttendanceQuery,
} from './attendance.schema.js';

export interface AttendanceSessionRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  batch_id: string;
  session_date: string;
  title: string;
  qr_code_token: string | null;
  qr_expires_at: string | null;
  status: 'active' | 'closed';
  created_by: string | null;
  created_at: string;
  updated_at: string;
  batch?: {
    id: string;
    name: string;
    code: string | null;
  };
}

export interface AttendanceRecordItem {
  id: string;
  institute_id: string;
  session_id: string;
  student_id: string;
  batch_id: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  check_in_time: string;
  method: 'qr_scan' | 'manual' | 'rfid' | 'biometric';
  remarks: string | null;
  marked_by: string | null;
  created_at: string;
  updated_at: string;
  student?: {
    id: string;
    admission_number: string;
    first_name: string;
    last_name: string;
  };
  session?: AttendanceSessionRecord;
}

export function createAttendanceRepository(db: SupabaseClient) {
  return {
    async createSession(
      instituteId: string,
      input: CreateAttendanceSessionInput,
      qrToken: string,
      qrExpiresAt: string,
      createdBy?: string,
    ): Promise<AttendanceSessionRecord> {
      const { data, error } = await db
        .from('attendance_sessions')
        .insert({
          institute_id: instituteId,
          branch_id: input.branchId ?? null,
          batch_id: input.batchId,
          session_date: input.sessionDate ?? new Date().toISOString().slice(0, 10),
          title: input.title,
          qr_code_token: qrToken,
          qr_expires_at: qrExpiresAt,
          status: 'active',
          created_by: createdBy ?? null,
        })
        .select('*, batch:batches(id, name, code)')
        .single();

      if (error) throw error;
      return data as AttendanceSessionRecord;
    },

    async listSessions(
      instituteId: string,
      query: ListSessionsQuery,
    ): Promise<{ sessions: AttendanceSessionRecord[]; total: number }> {
      const offset = (query.page - 1) * query.limit;

      let baseQuery = db
        .from('attendance_sessions')
        .select('*, batch:batches(id, name, code)', { count: 'exact' })
        .eq('institute_id', instituteId);

      if (query.batchId) baseQuery = baseQuery.eq('batch_id', query.batchId);
      if (query.date) baseQuery = baseQuery.eq('session_date', query.date);

      const { data, error, count } = await baseQuery
        .order('session_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(offset, offset + query.limit - 1);

      if (error) throw error;

      return {
        sessions: (data ?? []) as AttendanceSessionRecord[],
        total: count ?? 0,
      };
    },

    async getSessionById(instituteId: string, id: string): Promise<AttendanceSessionRecord | null> {
      const { data, error } = await db
        .from('attendance_sessions')
        .select('*, batch:batches(id, name, code)')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as AttendanceSessionRecord) ?? null;
    },

    async getSessionByQrToken(
      instituteId: string,
      qrToken: string,
    ): Promise<AttendanceSessionRecord | null> {
      const { data, error } = await db
        .from('attendance_sessions')
        .select('*, batch:batches(id, name, code)')
        .eq('institute_id', instituteId)
        .eq('qr_code_token', qrToken)
        .maybeSingle();

      if (error) throw error;
      return (data as AttendanceSessionRecord) ?? null;
    },

    async updateSessionQr(
      sessionId: string,
      qrToken: string,
      qrExpiresAt: string,
    ): Promise<void> {
      const { error } = await db
        .from('attendance_sessions')
        .update({
          qr_code_token: qrToken,
          qr_expires_at: qrExpiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sessionId);

      if (error) throw error;
    },

    async closeSession(sessionId: string): Promise<void> {
      const { error } = await db
        .from('attendance_sessions')
        .update({
          status: 'closed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', sessionId);

      if (error) throw error;
    },

    async upsertAttendanceRecord(
      instituteId: string,
      sessionId: string,
      studentId: string,
      batchId: string,
      status: 'present' | 'absent' | 'late' | 'excused',
      method: 'qr_scan' | 'manual' | 'rfid' | 'biometric',
      remarks?: string,
      markedBy?: string,
    ): Promise<AttendanceRecordItem> {
      const { data, error } = await db
        .from('attendance_records')
        .upsert(
          {
            institute_id: instituteId,
            session_id: sessionId,
            student_id: studentId,
            batch_id: batchId,
            status,
            method,
            remarks: remarks ?? null,
            marked_by: markedBy ?? null,
            check_in_time: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'institute_id, session_id, student_id' },
        )
        .select('*, student:students(id, admission_number, first_name, last_name)')
        .single();

      if (error) throw error;
      return data as AttendanceRecordItem;
    },

    async bulkUpsertAttendanceRecords(
      records: {
        institute_id: string;
        session_id: string;
        student_id: string;
        batch_id: string;
        status: 'present' | 'absent' | 'late' | 'excused';
        method: 'qr_scan' | 'manual' | 'rfid' | 'biometric';
        remarks?: string;
        marked_by?: string;
      }[],
    ): Promise<AttendanceRecordItem[]> {
      const payload = records.map((r) => ({
        ...r,
        remarks: r.remarks ?? null,
        marked_by: r.marked_by ?? null,
        check_in_time: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));

      const { data, error } = await db
        .from('attendance_records')
        .upsert(payload, { onConflict: 'institute_id, session_id, student_id' })
        .select('*');

      if (error) throw error;
      return (data ?? []) as AttendanceRecordItem[];
    },

    async getSessionRecords(
      instituteId: string,
      sessionId: string,
    ): Promise<AttendanceRecordItem[]> {
      const { data, error } = await db
        .from('attendance_records')
        .select('*, student:students(id, admission_number, first_name, last_name)')
        .eq('institute_id', instituteId)
        .eq('session_id', sessionId)
        .order('check_in_time', { ascending: false });

      if (error) throw error;
      return (data ?? []) as AttendanceRecordItem[];
    },

    async getStudentAttendanceRecords(
      instituteId: string,
      studentId: string,
      query: StudentAttendanceQuery,
    ): Promise<AttendanceRecordItem[]> {
      let q = db
        .from('attendance_records')
        .select('*, session:attendance_sessions(id, title, session_date)')
        .eq('institute_id', instituteId)
        .eq('student_id', studentId);

      if (query.batchId) q = q.eq('batch_id', query.batchId);
      if (query.startDate) q = q.gte('check_in_time', query.startDate);
      if (query.endDate) q = q.lte('check_in_time', query.endDate);

      const { data, error } = await q.order('check_in_time', { ascending: false });
      if (error) throw error;
      return (data ?? []) as AttendanceRecordItem[];
    },

    async getBatchAttendanceRecords(
      instituteId: string,
      batchId: string,
      startDate?: string,
      endDate?: string,
    ): Promise<AttendanceRecordItem[]> {
      let q = db
        .from('attendance_records')
        .select('*, student:students(id, admission_number, first_name, last_name)')
        .eq('institute_id', instituteId)
        .eq('batch_id', batchId);

      if (startDate) q = q.gte('check_in_time', startDate);
      if (endDate) q = q.lte('check_in_time', endDate);

      const { data, error } = await q.order('check_in_time', { ascending: false });
      if (error) throw error;
      return (data ?? []) as AttendanceRecordItem[];
    },

    async getStudentByUserId(userId: string): Promise<{ id: string; institute_id: string } | null> {
      const { data, error } = await db
        .from('students')
        .select('id, institute_id')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return data ?? null;
    },
  };
}

export type AttendanceRepository = ReturnType<typeof createAttendanceRepository>;
