import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { BatchAssignmentInput, CreateAdmissionInput, EnrollmentStatusInput, ListEnrollmentsQuery } from './admissions.schema.js';

const fields = 'id,institute_id,student_id,course_id,branch_id,session_id,enquiry_id,enrollment_code,admission_date,start_date,expected_end_date,completed_at,cancelled_at,cancellation_reason,status,notes,admitted_by,idempotency_key,created_at,updated_at';
const mapError = (e: { code?: string; message?: string }): never => {
  const m = e.message ?? '';
  const map: Array<[string, number, string, string]> = [
    ['SUBSCRIPTION_REQUIRED', 403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to perform this business operation'],
    ['ENTITLEMENT_DISABLED', 403, 'ENTITLEMENT_DISABLED', 'The required student or enrollment entitlement is not enabled'],
    ['enrollments.limit', 409, 'ENTITLEMENT_LIMIT_EXCEEDED', 'The enrollment quota has been reached'],
    ['ENTITLEMENT_LIMIT_EXCEEDED', 409, 'ENTITLEMENT_LIMIT_EXCEEDED', 'The active student quota has been reached'],
    ['STUDENT_ACCESS_DENIED', 403, 'STUDENT_ACCESS_DENIED', 'You do not have permission for this enrollment'],
    ['BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch'],
    ['COURSE_NOT_FOUND', 404, 'COURSE_NOT_FOUND', 'Course not found in this institute'],
    ['BRANCH_NOT_FOUND', 404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute'],
    ['STUDENT_NOT_FOUND', 404, 'STUDENT_NOT_FOUND', 'Student not found in this institute'],
    ['ENQUIRY_NOT_FOUND', 404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute'],
    ['BATCH_NOT_FOUND', 404, 'BATCH_NOT_FOUND', 'Batch not found in this institute'],
    ['ENROLLMENT_NOT_FOUND', 404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found in this institute'],
    ['STUDENT_DUPLICATE_SUSPECTED', 409, 'STUDENT_DUPLICATE_SUSPECTED', 'A likely duplicate student profile already exists'],
    ['STUDENT_ARCHIVED', 409, 'STUDENT_ARCHIVED', 'Archived student profiles cannot be admitted'],
    ['STUDENT_PROFILE_REQUIRED', 400, 'STUDENT_PROFILE_REQUIRED', 'Student profile details are required'],
    ['MULTIPLE_PRIMARY_GUARDIANS', 400, 'INVALID_GUARDIANS', 'At most one primary guardian is allowed'],
    ['INVALID_GUARDIANS', 400, 'INVALID_GUARDIANS', 'Guardian details are invalid'],
    ['INVALID_EDUCATION_DETAILS', 400, 'INVALID_EDUCATION_DETAILS', 'Education details are invalid'],
    ['INVALID_NOTIFICATION_PREFERENCES', 400, 'INVALID_NOTIFICATION_PREFERENCES', 'Notification preferences are invalid'],
    ['INVALID_DATE_OF_BIRTH', 400, 'INVALID_DATE_OF_BIRTH', 'Date of birth cannot be in the future'],
    ['chk_students_dob', 400, 'INVALID_DATE_OF_BIRTH', 'Date of birth cannot be in the future'],
    ['DUPLICATE_ACTIVE_ENROLLMENT', 409, 'DUPLICATE_ACTIVE_ENROLLMENT', 'An active enrollment already exists for this student, course, branch and session'],
    ['IDEMPOTENCY_KEY_REUSE', 409, 'IDEMPOTENCY_KEY_REUSE', 'The idempotency key was already used with different admission details'],
    ['COURSE_NOT_AVAILABLE_AT_BRANCH', 409, 'COURSE_NOT_AVAILABLE_AT_BRANCH', 'Course is not available at the selected branch'],
    ['BATCH_INCOMPATIBLE', 409, 'BATCH_INCOMPATIBLE', 'Batch does not match the selected course and branch'],
    ['BATCH_BRANCH_MISMATCH', 409, 'BATCH_BRANCH_MISMATCH', 'Batch does not belong to the selected branch'],
    ['BATCH_SESSION_MISMATCH', 409, 'BATCH_SESSION_MISMATCH', 'Batch session does not match the enrollment session'],
    ['BATCH_ASSIGNMENT_OVERLAP', 409, 'BATCH_ASSIGNMENT_OVERLAP', 'Batch assignment overlaps existing enrollment participation'],
    ['BATCH_ROLL_NUMBER_CONFLICT', 409, 'BATCH_ROLL_NUMBER_CONFLICT', 'Roll number is already used during the selected period'],
    ['ENROLLMENT_NOT_ASSIGNABLE', 409, 'ENROLLMENT_NOT_ASSIGNABLE', 'Enrollment status does not allow batch participation'],
    ['BATCH_CAPACITY_EXCEEDED', 409, 'BATCH_CAPACITY_EXCEEDED', 'Batch capacity would be exceeded'],
    ['BATCH_NOT_ASSIGNABLE', 409, 'BATCH_NOT_ASSIGNABLE', 'Batch is not assignable'],
    ['COURSE_NOT_ACTIVE', 409, 'COURSE_NOT_ACTIVE', 'Only active courses can be used for admission'],
    ['BRANCH_NOT_ACTIVE', 409, 'BRANCH_NOT_ACTIVE', 'Only active branches can be used for admission'],
    ['SESSION_NOT_ASSIGNABLE', 409, 'SESSION_NOT_ASSIGNABLE', 'Session is not assignable'],
    ['COURSE_NOT_IN_ENQUIRY', 409, 'COURSE_NOT_IN_ENQUIRY', 'Selected course is not an interest on this enquiry'],
    ['ENQUIRY_STUDENT_MISMATCH', 409, 'ENQUIRY_STUDENT_MISMATCH', 'Enquiry is linked to a different student'],
    ['IDEMPOTENCY_KEY_REQUIRED', 400, 'IDEMPOTENCY_KEY_REQUIRED', 'An idempotency key is required'],
    ['INVALID_INSTALLMENT_DUE_DATE', 400, 'INVALID_INSTALLMENT_DUE_DATE', 'Installment due dates cannot precede the admission date'],
    ['INVALID_INSTALLMENT', 400, 'INVALID_INSTALLMENT', 'Installment schedule is invalid'],
    ['INSTALLMENTS_DO_NOT_RECONCILE', 400, 'INSTALLMENTS_DO_NOT_RECONCILE', 'Installment amounts must equal the agreed fee'],
    ['INVALID_DISCOUNT', 400, 'INVALID_DISCOUNT', 'Discount cannot exceed the base fee'],
    ['INVALID_SCHOLARSHIP', 400, 'INVALID_SCHOLARSHIP', 'Scholarship amount is invalid'],
    ['INVALID_ADDITIONAL_CHARGE', 400, 'INVALID_ADDITIONAL_CHARGE', 'Additional charges must include a name and positive two-decimal amount'],
    ['NEGATIVE_AGREEMENT', 400, 'NEGATIVE_AGREEMENT', 'Agreement amount cannot be negative'],
    ['AGREEMENT_CALCULATION_MISMATCH', 400, 'AGREEMENT_CALCULATION_MISMATCH', 'Fee agreement calculation is invalid'],
    ['INVALID_ENROLLMENT_DATES', 400, 'INVALID_ENROLLMENT_DATES', 'Enrollment dates are invalid'],
    ['INVALID_ENROLLMENT_STATUS', 400, 'INVALID_ENROLLMENT_STATUS', 'Invalid enrollment status'],
    ['ENROLLMENT_STATUS_TERMINAL', 409, 'ENROLLMENT_STATUS_TERMINAL', 'Completed or cancelled enrollments are terminal'],
    ['CANCELLATION_REASON_REQUIRED', 400, 'CANCELLATION_REASON_REQUIRED', 'Cancellation reason is required'],
    ['ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE', 409, 'ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE', 'Cannot close or change a batch assignment in a way that excludes finalized attendance'],
  ];
  for (const [n, s, c, msg] of map) if (m.includes(n)) throw new AppError(s, c, msg);
  if (e.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The requested enrollment already exists');
  throw new AppError(400, 'ADMISSION_OPERATION_FAILED', 'Unable to complete the admission');
};

export async function createAdmission(token: string, instituteId: string, i: CreateAdmissionInput) { const { data,error } = await userDb(token).rpc('create_student_admission',{p_institute_id:instituteId,p_course_id:i.course_id,p_branch_id:i.branch_id,p_session_id:i.session_id??null,p_enquiry_id:i.enquiry_id??null,p_student_id:i.student_id??null,p_student:i.student??{},p_admission_date:i.admission_date??undefined,p_start_date:i.start_date??null,p_expected_end_date:i.expected_end_date??null,p_notes:i.notes??null,p_idempotency_key:i.idempotency_key,p_discount_type:i.discount_type??null,p_discount_value:i.discount_value,p_scholarship_amount:i.scholarship_amount,p_additional_charges:i.additional_charges,p_installments:i.installments??null,p_batch_id:i.batch_id??null,p_roll_number:i.roll_number??null} as never); if(error) mapError(error); return data; }

type EnrollmentRow = {
  id: string;
  student_id: string;
  course_id: string;
  branch_id: string;
  session_id: string | null;
  status: string;
};

type BatchAssignmentRow = {
  id: string;
  enrollment_id: string;
  batch_id: string;
  roll_number: string | null;
  start_date: string;
  end_date: string | null;
  change_reason: string | null;
  assigned_by: string;
  created_at: string;
};

async function hydrateEnrollments<T extends EnrollmentRow>(
  token: string,
  instituteId: string,
  rows: T[],
  assignmentsByEnrollment?: Map<string, BatchAssignmentRow[]>,
) {
  if (rows.length === 0) return [];
  const db = userDb(token);
  const enrollmentIds = rows.map((r) => r.id);
  const courseIds = [...new Set(rows.map((r) => r.course_id))];
  const branchIds = [...new Set(rows.map((r) => r.branch_id))];
  const sessionIds = [...new Set(rows.map((r) => r.session_id).filter((id): id is string => Boolean(id)))];

  const [coursesRes, branchesRes, sessionsRes, assignmentsRes] = await Promise.all([
    db.from('academic_courses').select('id,code,name,base_fee,status').eq('institute_id', instituteId).in('id', courseIds),
    db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).in('id', branchIds),
    sessionIds.length
      ? db.from('academic_sessions').select('id,name,start_date,end_date,status').eq('institute_id', instituteId).in('id', sessionIds)
      : Promise.resolve({ data: [], error: null }),
    assignmentsByEnrollment
      ? Promise.resolve({ data: [], error: null })
      : db
          .from('student_batch_assignments')
          .select('id,enrollment_id,batch_id,roll_number,start_date,end_date,change_reason,assigned_by,created_at')
          .eq('institute_id', instituteId)
          .in('enrollment_id', enrollmentIds)
          .order('start_date', { ascending: false })
          .order('created_at', { ascending: false }),
  ]);

  for (const r of [coursesRes, branchesRes, sessionsRes, assignmentsRes]) {
    if (r.error) throw r.error;
  }

  const assignmentMap = assignmentsByEnrollment ?? new Map<string, BatchAssignmentRow[]>();
  if (!assignmentsByEnrollment) {
    for (const a of (assignmentsRes.data ?? []) as BatchAssignmentRow[]) {
      assignmentMap.set(a.enrollment_id, [...(assignmentMap.get(a.enrollment_id) ?? []), a]);
    }
  }

  const allAssignments = [...assignmentMap.values()].flat();
  const batchIds = [...new Set(allAssignments.map((a) => a.batch_id))];
  const batchesRes = batchIds.length
    ? await db.from('academic_batches').select('id,code,name,branch_id,course_id,session_id,status').eq('institute_id', instituteId).in('id', batchIds)
    : { data: [], error: null };
  if (batchesRes.error) throw batchesRes.error;

  const courseMap = new Map((coursesRes.data ?? []).map((c) => [c.id, c]));
  const branchMap = new Map((branchesRes.data ?? []).map((b) => [b.id, b]));
  const sessionMap = new Map((sessionsRes.data ?? []).map((s) => [s.id, s]));
  const batchMap = new Map((batchesRes.data ?? []).map((b) => [b.id, b]));
  const today = new Date().toISOString().slice(0, 10);

  return rows.map((row) => {
    const assignments = (assignmentMap.get(row.id) ?? []).map((a) => ({
      ...a,
      batch: batchMap.get(a.batch_id) ?? null,
    }));
    const current =
      row.status === 'active' || row.status === 'on_hold'
        ? assignments.find((a) => a.start_date <= today && (a.end_date === null || a.end_date >= today)) ??
          assignments.find((a) => a.end_date === null || a.end_date >= today) ??
          null
        : null;
    return {
      ...row,
      course: courseMap.get(row.course_id) ?? null,
      branch: branchMap.get(row.branch_id) ?? null,
      session: row.session_id ? sessionMap.get(row.session_id) ?? null : null,
      current_batch_assignment: current,
      batch_assignments: assignments,
    };
  });
}

export async function listEnrollments(token: string, instituteId: string, q: ListEnrollmentsQuery) {
  let query = userDb(token)
    .from('student_enrollments')
    .select(fields, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(q.offset, q.offset + q.limit - 1);
  if (q.student_id) query = query.eq('student_id', q.student_id);
  if (q.course_id) query = query.eq('course_id', q.course_id);
  if (q.branch_id) query = query.eq('branch_id', q.branch_id);
  if (q.session_id) query = query.eq('session_id', q.session_id);
  if (q.status) query = query.eq('status', q.status);
  const { data, count, error } = await query;
  if (error) throw error;
  const enrollments = await hydrateEnrollments(token, instituteId, (data ?? []) as EnrollmentRow[]);
  return { enrollments, total: count ?? 0 };
}

export async function getEnrollment(token: string, instituteId: string, id: string) {
  const { data, error } = await userDb(token)
    .from('student_enrollments')
    .select(fields)
    .eq('institute_id', instituteId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [agreement, assignments] = await Promise.all([
    userDb(token)
      .from('student_fee_agreements')
      .select('id,currency,base_amount,discount_type,discount_value,discount_amount,scholarship_amount,additional_charges,agreed_amount,agreed_by,agreed_at')
      .eq('institute_id', instituteId)
      .eq('enrollment_id', id)
      .maybeSingle(),
    userDb(token)
      .from('student_batch_assignments')
      .select('id,enrollment_id,batch_id,roll_number,start_date,end_date,change_reason,assigned_by,created_at')
      .eq('institute_id', instituteId)
      .eq('enrollment_id', id)
      .order('start_date', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);
  if (agreement.error) throw agreement.error;
  if (assignments.error) throw assignments.error;
  let installments: unknown[] = [];
  if (agreement.data) {
    const r = await userDb(token)
      .from('student_fee_installments')
      .select('id,installment_number,name,amount,due_date,superseded_at')
      .eq('institute_id', instituteId)
      .eq('fee_agreement_id', agreement.data.id)
      .order('installment_number');
    if (r.error) throw r.error;
    installments = r.data ?? [];
  }
  const assignmentMap = new Map<string, BatchAssignmentRow[]>([
    [id, (assignments.data ?? []) as BatchAssignmentRow[]],
  ]);
  const [hydrated] = await hydrateEnrollments(token, instituteId, [data as EnrollmentRow], assignmentMap);
  return {
    ...hydrated,
    fee_agreement_id: agreement.data?.id ?? null,
    fee_agreement: agreement.data,
    installments,
  };
}
export async function assignStudentToBatch(token:string,instituteId:string,enrollmentId:string,input:BatchAssignmentInput){const {data,error}=await userDb(token).rpc('assign_student_to_batch',{p_institute_id:instituteId,p_enrollment_id:enrollmentId,p_batch_id:input.batch_id,p_start_date:input.start_date??undefined,p_roll_number:input.roll_number??undefined,p_change_reason:input.change_reason??undefined,p_branch_id:input.branch_id??undefined});if(error)mapError(error);return data;}
export async function updateEnrollmentStatus(token:string,instituteId:string,enrollmentId:string,input:EnrollmentStatusInput){const {data,error}=await userDb(token).rpc('update_student_enrollment_status',{p_institute_id:instituteId,p_enrollment_id:enrollmentId,p_status:input.status,p_effective_date:input.effective_date??undefined,p_cancellation_reason:input.cancellation_reason??undefined});if(error)mapError(error);return data;}
