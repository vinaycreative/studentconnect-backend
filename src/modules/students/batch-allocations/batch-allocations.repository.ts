import { userDb } from '../../../config/db.js';
import type { BatchStudentsQuery } from './batch-allocations.schema.js';

export async function listBatchStudents(token: string, instituteId: string, batchId: string, q: BatchStudentsQuery) {
  let query = userDb(token).from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date,change_reason,assigned_by,created_at', { count: 'exact' }).eq('institute_id', instituteId).eq('batch_id', batchId).lte('start_date', q.as_of ?? new Date().toISOString().slice(0, 10)).order('roll_number', { ascending: true, nullsFirst: false }).order('id', { ascending: true }).range(q.offset, q.offset + q.limit - 1);
  const asOf = q.as_of ?? new Date().toISOString().slice(0, 10);
  query = query.or(`end_date.is.null,end_date.gte.${asOf}`);
  const { data, count, error } = await query;
  if (error) throw error;
  const assignments = data ?? [];
  const enrollmentIds = assignments.map((a) => a.enrollment_id);
  let enrollments: unknown[] = [];
  if (enrollmentIds.length) {
    const r = await userDb(token).from('student_enrollments').select('id,student_id,course_id,branch_id,session_id,enrollment_code,status').eq('institute_id', instituteId).in('id', enrollmentIds);
    if (r.error) throw r.error;
    enrollments = r.data ?? [];
  }
  const studentIds = (enrollments as Array<{ student_id: string }>).map((e) => e.student_id);
  let students: unknown[] = [];
  if (studentIds.length) {
    const r = await userDb(token).from('students').select('id,student_code,first_name,last_name,email,phone,status').eq('institute_id', instituteId).in('id', studentIds);
    if (r.error) throw r.error;
    students = r.data ?? [];
  }
  const enrollmentMap = new Map((enrollments as Array<{ id: string }>).map((e) => [e.id, e]));
  const studentMap = new Map((students as Array<{ id: string }>).map((s) => [s.id, s]));
  return { students: assignments.map((assignment) => { const enrollment = enrollmentMap.get(assignment.enrollment_id) as { student_id: string } | undefined; return { assignment, enrollment, student: enrollment ? studentMap.get(enrollment.student_id) : undefined }; }), total: count ?? 0 };
}
