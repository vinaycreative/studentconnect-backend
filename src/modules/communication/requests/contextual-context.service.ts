import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { ManualTargetInput } from './contracts.js';
import type { ManualAudienceActor } from './targeting.js';
import { MAX_TARGETS_PER_REQUEST } from './contracts.js';

export type ContextualReference = import('./contracts.js').ContextualReference;

export type ContextualContext = {
  category: 'enquiry' | 'student' | 'fees' | 'attendance' | 'academic' | 'exam';
  variables: Record<string, string | number>;
  template_key?: string;
  targets: ManualTargetInput[];
};

const domainPermission: Record<ContextualReference['resource_type'], string> = {
  enquiry: 'student.enquiries.read', student: 'student.profiles.read', fee_installment: 'student.fees.read',
  batch: 'academic.batches.read', attendance_absence: 'academic.attendance.read', lecture: 'academic.lectures.read',
  holiday: 'academic.timetables.read', assignment: 'academic.assignments.read', examination: 'academic.exams.read',
  published_result: 'academic.exams.read',
};

function assertContextPermission(actor: ManualAudienceActor, type: ContextualReference['resource_type']) {
  if (actor.isOwner) return;
  const readPermission = domainPermission[type];
  const managePermission = readPermission.replace(/\.read$/, '.manage');
  if (!actor.permissions?.includes(readPermission) && !actor.permissions?.includes(managePermission)) {
    throw new AppError(403, 'CONTEXT_PERMISSION_DENIED', 'Permission to access the contextual business resource is required');
  }
}

const invalid = () => new AppError(400, 'CONTEXT_RESOURCE_UNAVAILABLE', 'Context resource is unavailable or no longer eligible');
const mismatch = () => new AppError(400, 'CONTEXT_TARGET_MISMATCH', 'Selected audience does not match the contextual resource');
const dbError = () => new AppError(500, 'CONTEXT_DATABASE_ERROR', 'Unable to resolve contextual communication data');
const matches = (targets: ManualTargetInput[], type: ManualTargetInput['audience_type'], id?: string) =>
  targets.length === 0 || targets.some((target) => target.audience_type === type && (!id || target.student_id === id || target.enquiry_id === id || target.batch_id === id));

const target = (audience_type: ManualTargetInput['audience_type'], id: string): ManualTargetInput => {
  if (audience_type === 'student') return { audience_type, student_id: id };
  if (audience_type === 'enquiry') return { audience_type, enquiry_id: id };
  if (audience_type === 'batch') return { audience_type, batch_id: id };
  if (audience_type === 'branch_students') return { audience_type, branch_id: id };
  throw new Error('Unsupported contextual target');
};

function boundedTargets(values: ManualTargetInput[]) {
  const unique = [...new Map(values.map((value) => [`${value.audience_type}:${value.student_id ?? value.enquiry_id ?? value.batch_id ?? value.branch_id ?? ''}`, value])).values()];
  if (unique.length > MAX_TARGETS_PER_REQUEST) throw new AppError(400, 'CONTEXT_AUDIENCE_LIMIT_EXCEEDED', 'Contextual audience exceeds the existing target limit');
  return unique;
}

export function assertTargetsRemainWithinContext(context: ContextualContext, requested: ManualTargetInput[]) {
  const idOf = (value: ManualTargetInput) => value.student_id ?? value.member_id ?? value.enquiry_id ?? value.batch_id ?? value.course_id ?? value.branch_id ?? '';
  if (requested.some((value) => !context.targets.some((allowed) => allowed.audience_type === value.audience_type && idOf(allowed) === idOf(value)))) throw mismatch();
}

/** Resolve only tenant-owned, currently eligible context. Caller still resolves recipients through the normal audience/eligibility pipeline. */
export async function resolveContextualContext(actor: ManualAudienceActor, reference: ContextualReference, targets: ManualTargetInput[]): Promise<ContextualContext> {
  assertContextPermission(actor, reference.resource_type);
  const instituteId = actor.instituteId;
  const db = adminDb();
  try {
    if (reference.resource_type === 'student') {
      const { data, error } = await db.from('students').select('id,first_name,last_name,status').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || data.status !== 'active') throw invalid();
      if (!matches(targets, 'student', data.id)) throw mismatch();
      const name = [data.first_name, data.last_name].filter(Boolean).join(' ') || 'Student';
      return { category: 'student', targets: [target('student', data.id)], variables: { student_name: name } };
    }

    if (reference.resource_type === 'enquiry') {
      const { data, error } = await db.from('student_enquiries').select('id,student_name,source,status').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || ['converted', 'lost'].includes(data.status)) throw invalid();
      if (!matches(targets, 'enquiry', data.id)) throw mismatch();
      const { data: followup, error: followupError } = await db.from('student_enquiry_followups').select('followup_at').eq('institute_id', instituteId).eq('enquiry_id', data.id).eq('status', 'pending').not('followup_at', 'is', null).order('followup_at', { ascending: true }).limit(1).maybeSingle();
      if (followupError) throw dbError();
      return { category: 'enquiry', template_key: 'enquiry.follow_up_due', targets: [target('enquiry', data.id)], variables: { enquiry_name: data.student_name, enquiry_source: data.source, ...(followup?.followup_at ? { followup_at: followup.followup_at } : {}) } };
    }

    if (reference.resource_type === 'fee_installment') {
      const { data: installment, error } = await db.from('student_fee_installments').select('id,fee_agreement_id,amount,due_date,superseded_at,name').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!installment || installment.superseded_at) throw invalid();
      const [{ data: agreement, error: agreementError }, { data: allocations, error: allocationError }] = await Promise.all([
        db.from('student_fee_agreements').select('id,enrollment_id').eq('institute_id', instituteId).eq('id', installment.fee_agreement_id).maybeSingle(),
        db.from('student_fee_payment_allocations').select('amount,entry_type').eq('institute_id', instituteId).eq('installment_id', reference.resource_id),
      ]);
      if (agreementError || allocationError) throw dbError();
      if (!agreement) throw invalid();
      const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').select('student_id,status').eq('institute_id', instituteId).eq('id', agreement.enrollment_id).maybeSingle();
      if (enrollmentError) throw dbError();
      if (!enrollment || !['active', 'on_hold'].includes(enrollment.status)) throw invalid();
      if (!matches(targets, 'student', enrollment.student_id)) throw mismatch();
      const allocated = (allocations ?? []).reduce((sum, row) => sum + Number(row.amount) * (row.entry_type === 'reversal' ? -1 : 1), 0);
      const outstanding = Math.max(0, Number(installment.amount) - allocated);
      if (outstanding <= 0) throw new AppError(409, 'FEE_INSTALLMENT_SETTLED', 'Fee installment is no longer outstanding');
      return { category: 'fees', template_key: 'fees.installment_reminder_due', targets: [target('student', enrollment.student_id)], variables: { outstanding_amount: outstanding, due_date: installment.due_date, ...(installment.name ? { installment_name: installment.name } : {}) } };
    }

    if (reference.resource_type === 'batch') {
      const { data, error } = await db.from('academic_batches').select('id,name,status,branch_id').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || !['active', 'upcoming'].includes(data.status)) throw invalid();
      if (!matches(targets, 'batch', data.id)) throw mismatch();
      return { category: 'student', targets: [target('batch', data.id)], variables: { batch_name: data.name } };
    }

    if (reference.resource_type === 'attendance_absence') {
      const { data, error } = await db.from('academic_student_attendance').select('id,status,attendance_session_id,batch_assignment_id').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || data.status !== 'absent') throw invalid();
      const [{ data: session, error: sessionError }, { data: assignment, error: assignmentError }] = await Promise.all([
        db.from('academic_attendance_sessions').select('id,status,attendance_date').eq('institute_id', instituteId).eq('id', data.attendance_session_id).maybeSingle(),
        db.from('student_batch_assignments').select('enrollment_id').eq('institute_id', instituteId).eq('id', data.batch_assignment_id).maybeSingle(),
      ]);
      if (sessionError || assignmentError) throw dbError();
      if (!session || session.status !== 'finalized' || !assignment) throw invalid();
      const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').select('student_id').eq('institute_id', instituteId).eq('id', assignment.enrollment_id).maybeSingle();
      if (enrollmentError) throw dbError();
      if (!enrollment || !matches(targets, 'student', enrollment.student_id)) throw mismatch();
      return { category: 'attendance', template_key: 'attendance.absence_finalized', targets: [target('student', enrollment.student_id)], variables: { lecture_date: session.attendance_date } };
    }

    if (reference.resource_type === 'lecture') {
      const { data, error } = await db.from('academic_lectures').select('id,batch_id,starts_at,ends_at,status').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || data.status === 'cancelled') throw invalid();
      if (!matches(targets, 'batch', data.batch_id)) throw mismatch();
      const { data: institute, error: instituteError } = await db.from('institutes').select('timezone').eq('id', instituteId).maybeSingle();
      if (instituteError) throw dbError();
      if (!institute) throw invalid();
      const start = new Date(data.starts_at);
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: institute.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: institute.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start);
      return { category: 'academic', template_key: 'academic.lecture_rescheduled', targets: [target('batch', data.batch_id)], variables: { lecture_date: date, lecture_time: time } };
    }

    if (reference.resource_type === 'holiday') {
      const { data, error } = await db.from('academic_holidays').select('id,name,start_date,end_date,branch_id').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data) throw invalid();
      if (targets.length && (data.branch_id ? !matches(targets, 'branch_students', data.branch_id) : !targets.some((target) => target.audience_type === 'all_students'))) throw mismatch();
      return { category: 'academic', template_key: 'academic.holiday_changed', targets: [data.branch_id ? target('branch_students', data.branch_id) : { audience_type: 'all_students' }], variables: { holiday_name: data.name, holiday_start_date: data.start_date, holiday_end_date: data.end_date } };
    }

    if (reference.resource_type === 'assignment') {
      const { data, error } = await db.from('academic_assignments').select('id,title,due_at,status').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (error) throw dbError();
      if (!data || !['published', 'closed'].includes(data.status)) throw invalid();
      const { data: assignmentTargets, error: targetError } = await db.from('academic_assignment_targets').select('batch_id,enrollment_id').eq('institute_id', instituteId).eq('assignment_id', data.id);
      if (targetError) throw dbError();
      const batchMatch = (assignmentTargets ?? []).some((assignmentTarget) => assignmentTarget.batch_id
        && targets.some((target) => target.audience_type === 'batch' && target.batch_id === assignmentTarget.batch_id));
      const enrollmentIds = (assignmentTargets ?? []).flatMap((assignmentTarget) => assignmentTarget.enrollment_id ? [assignmentTarget.enrollment_id] : []);
      const { data: enrollments, error: enrollmentError } = enrollmentIds.length
        ? await db.from('student_enrollments').select('id,student_id').eq('institute_id', instituteId).in('id', enrollmentIds)
        : { data: [], error: null };
      if (enrollmentError) throw dbError();
      const studentMatch = (enrollments ?? []).some((enrollment) => targets.some((target) => target.audience_type === 'student' && target.student_id === enrollment.student_id));
      const targetMatches = targets.length === 0 || batchMatch || studentMatch;
      if (!targetMatches) throw mismatch();
      const contextualTargets: ManualTargetInput[] = [
        ...(assignmentTargets ?? []).flatMap((assignmentTarget) => assignmentTarget.batch_id ? [target('batch', assignmentTarget.batch_id)] : []),
        ...(enrollments ?? []).map((enrollment) => target('student', enrollment.student_id)),
      ];
      return { category: 'academic', template_key: 'academic.assignment_deadline_changed', targets: boundedTargets(contextualTargets), variables: { assignment_title: data.title, ...(data.due_at ? { due_at: data.due_at } : {}) } };
    }

    if (reference.resource_type === 'published_result') {
      const { data: result, error: resultError } = await db.from('academic_student_exam_results').select('id,exam_subject_id,enrollment_id').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (resultError) throw dbError();
      if (!result) throw invalid();
      const [{ data: examSubject, error: subjectError }, { data: enrollment, error: enrollmentError }] = await Promise.all([
        db.from('academic_exam_subjects').select('exam_id').eq('institute_id', instituteId).eq('id', result.exam_subject_id).maybeSingle(),
        db.from('student_enrollments').select('student_id').eq('institute_id', instituteId).eq('id', result.enrollment_id).maybeSingle(),
      ]);
      if (subjectError || enrollmentError) throw dbError();
      if (!examSubject || !enrollment || !matches(targets, 'student', enrollment.student_id)) throw mismatch();
      const { data: exam, error: examError } = await db.from('academic_exams').select('name,scheduled_at,results_published_at').eq('institute_id', instituteId).eq('id', examSubject.exam_id).maybeSingle();
      if (examError) throw dbError();
      if (!exam?.results_published_at) throw invalid();
      return { category: 'exam', template_key: 'exam.results_published', targets: [target('student', enrollment.student_id)], variables: { exam_name: exam.name, ...(exam.scheduled_at ? { exam_date: exam.scheduled_at.slice(0, 10) } : {}) } };
    }

    if (reference.resource_type === 'examination') {
      const { data: exam, error: examError } = await db.from('academic_exams').select('id,name,status,scheduled_at').eq('institute_id', instituteId).eq('id', reference.resource_id).maybeSingle();
      if (examError) throw dbError();
      if (!exam || exam.status !== 'scheduled') throw invalid();
      const { data: examBatches, error: batchesError } = await db.from('academic_exam_batches').select('batch_id').eq('institute_id', instituteId).eq('exam_id', exam.id);
      if (batchesError) throw dbError();
      if (targets.length && !(examBatches ?? []).some((row) => targets.some((target) => target.audience_type === 'batch' && target.batch_id === row.batch_id))) throw mismatch();
      return { category: 'exam', template_key: 'exam.approaching', targets: boundedTargets((examBatches ?? []).map((row) => target('batch', row.batch_id))), variables: { exam_name: exam.name, ...(exam.scheduled_at ? { exam_date: exam.scheduled_at.slice(0, 10) } : {}) } };
    }

    throw invalid();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw dbError();
  }
}
