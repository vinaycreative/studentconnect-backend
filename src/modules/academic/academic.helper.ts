import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import type { InstituteContext } from '../../shared/express.d.js';
import { isValidIsoCalendarDate, sanitizeSearch } from '../../utils/validation.js';

export { isValidIsoCalendarDate, sanitizeSearch };

export const formatMoney = (value: number | string): string => Number(value).toFixed(2);

export interface AcademicBranchSummaryRow {
  id: string;
  code: string;
  name: string;
  is_default: boolean;
  status: string;
}

export interface AcademicCourseSummaryRow {
  id: string;
  code: string;
  name: string;
  status: string;
}

export interface AcademicSessionSummaryRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
}

export interface AcademicSubjectSummaryRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: string;
}

export interface AcademicBatchSummaryRow {
  id: string;
  branch_id: string;
  course_id: string;
  code: string;
  name: string;
  status: string;
}

export const assertInstituteActive = (context: InstituteContext, message: string): void => {
  if (context.instituteStatus !== 'active') {
    throw new AppError(409, 'INSTITUTE_NOT_ACTIVE', message);
  }
};

export const assertAllBranchAccess = (context: InstituteContext, message: string): void => {
  if (!context.isOwner && context.branchAccessType !== 'all') {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', message);
  }
};

export const fetchAcademicBranchSummaries = async (
  accessToken: string,
  instituteId: string,
  options: { branchIds?: string[]; includeAssignmentScope?: boolean } = {},
): Promise<AcademicBranchSummaryRow[]> => {
  if (options.branchIds && options.branchIds.length === 0) return [];
  const { data, error } = await userDb(accessToken).rpc('list_academic_branch_summaries', {
    p_institute_id: instituteId,
    p_branch_ids: options.branchIds,
    p_include_assignment_scope: options.includeAssignmentScope ?? false,
  });

  if (error) mapAcademicPgError(error);
  return (data ?? []) as unknown as AcademicBranchSummaryRow[];
};

export const fetchAcademicCourseSummaries = async (
  accessToken: string,
  instituteId: string,
  courseIds: string[],
): Promise<AcademicCourseSummaryRow[]> => {
  if (courseIds.length === 0) return [];
  const { data, error } = await userDb(accessToken).rpc('list_academic_course_summaries', {
    p_institute_id: instituteId,
    p_course_ids: courseIds,
  });

  if (error) mapAcademicPgError(error);
  return (data ?? []) as unknown as AcademicCourseSummaryRow[];
};

export const fetchAcademicSessionSummaries = async (
  accessToken: string,
  instituteId: string,
  sessionIds: string[],
): Promise<AcademicSessionSummaryRow[]> => {
  if (sessionIds.length === 0) return [];
  const { data, error } = await userDb(accessToken).rpc('list_academic_session_summaries', {
    p_institute_id: instituteId,
    p_session_ids: sessionIds,
  });

  if (error) mapAcademicPgError(error);
  return (data ?? []) as unknown as AcademicSessionSummaryRow[];
};

export const fetchAcademicSubjectSummaries = async (
  accessToken: string,
  instituteId: string,
  subjectIds: string[],
): Promise<AcademicSubjectSummaryRow[]> => {
  if (subjectIds.length === 0) return [];
  const { data, error } = await userDb(accessToken).rpc('list_academic_subject_summaries', {
    p_institute_id: instituteId,
    p_subject_ids: subjectIds,
  });

  if (error) mapAcademicPgError(error);
  return (data ?? []) as unknown as AcademicSubjectSummaryRow[];
};

export const fetchAcademicBatchSummaries = async (
  accessToken: string,
  instituteId: string,
  filters: { batchIds?: string[]; branchId?: string; courseId?: string } = {},
): Promise<AcademicBatchSummaryRow[]> => {
  if (filters.batchIds && filters.batchIds.length === 0) return [];
  const { data, error } = await userDb(accessToken).rpc('list_academic_batch_summaries', {
    p_institute_id: instituteId,
    p_batch_ids: filters.batchIds,
    p_branch_id: filters.branchId,
    p_course_id: filters.courseId,
  });

  if (error) mapAcademicPgError(error);
  return (data ?? []) as unknown as AcademicBatchSummaryRow[];
};

export const fetchBranchStatus = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<{ id: string; status: string } | null> => {
  const rows = await fetchAcademicBranchSummaries(accessToken, instituteId, {
    branchIds: [branchId],
    includeAssignmentScope: false,
  });
  const match = rows.find((r) => r.id === branchId);
  return match ? { id: match.id, status: match.status } : null;
};

export const mapAcademicPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  const matchTable = (
    entries: ReadonlyArray<readonly [string, number, string, string]>,
  ): void => {
    for (const [needle, status, code, message] of entries) {
      if (msg.includes(needle)) {
        throw new AppError(status, code, message);
      }
    }
  };

  if (error.code === 'P0002') {
    matchTable([
      ['SESSION_NOT_FOUND', 404, 'SESSION_NOT_FOUND', 'Academic session not found in this institute'],
      ['COURSE_SUBJECT_NOT_FOUND', 404, 'COURSE_SUBJECT_NOT_FOUND', 'Subject is not assigned to this course'],
      ['PROFESSOR_SUBJECT_NOT_FOUND', 404, 'PROFESSOR_SUBJECT_NOT_FOUND', 'Subject expertise is not assigned to this professor'],
      ['COURSE_NOT_FOUND', 404, 'COURSE_NOT_FOUND', 'Course not found in this institute'],
      ['SUBJECT_NOT_FOUND', 404, 'SUBJECT_NOT_FOUND', 'Subject not found in this institute'],
      ['BATCH_NOT_FOUND', 404, 'BATCH_NOT_FOUND', 'Batch not found in this institute'],
      ['CLASSROOM_NOT_FOUND', 404, 'CLASSROOM_NOT_FOUND', 'Classroom not found in this institute'],
      ['BRANCH_NOT_FOUND', 404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute'],
      ['PROFESSOR_NOT_FOUND', 404, 'PROFESSOR_NOT_FOUND', 'Professor not found in this institute'],
      ['ACADEMIC_ASSIGNMENT_NOT_FOUND', 404, 'ACADEMIC_ASSIGNMENT_NOT_FOUND', 'Academic assignment not found in this institute'],
      ['ASSIGNMENT_NOT_FOUND', 404, 'ASSIGNMENT_NOT_FOUND', 'Teaching assignment not found in this institute'],
      ['SUBMISSION_NOT_FOUND', 404, 'SUBMISSION_NOT_FOUND', 'Assignment submission not found in this institute'],
      ['ENROLLMENT_NOT_FOUND', 404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found in this institute'],
      ['STUDENT_NOT_FOUND', 404, 'STUDENT_NOT_FOUND', 'Student not found in this institute'],
      ['TIMETABLE_NOT_FOUND', 404, 'TIMETABLE_NOT_FOUND', 'Timetable not found in this institute'],
      ['LECTURE_NOT_FOUND', 404, 'LECTURE_NOT_FOUND', 'Lecture not found in this institute'],
      ['HOLIDAY_NOT_FOUND', 404, 'HOLIDAY_NOT_FOUND', 'Holiday not found in this institute'],
      ['EXAM_NOT_FOUND', 404, 'EXAM_NOT_FOUND', 'Academic examination not found in this institute'],
      ['EXAM_PAPER_NOT_FOUND', 404, 'EXAM_PAPER_NOT_FOUND', 'Examination paper not found in this examination'],
      ['STUDENT_NOT_IN_EXAM_ROSTER', 404, 'STUDENT_NOT_IN_EXAM_ROSTER', 'Enrollment is not in the examination roster for this paper'],
      ['EXAM_RESULT_NOT_FOUND', 404, 'EXAM_RESULT_NOT_FOUND', 'Examination result record not found'],
    ]);
    throw new AppError(404, 'NOT_FOUND', 'Academic resource not found');
  }

  if (error.code === '42501') {
    matchTable([
      ['BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch or scope'],
      ['SUBSCRIPTION_REQUIRED', 403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to perform this business operation'],
      ['ENTITLEMENT_LIMIT_EXCEEDED', 403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'Subscription academic resource limit reached for this institute'],
      ['ENTITLEMENT_DISABLED', 403, 'ENTITLEMENT_DISABLED', 'Your active subscription does not include the required academic entitlement'],
      ['INSTITUTE_NOT_ACTIVE', 409, 'INSTITUTE_NOT_ACTIVE', 'Institute must be active to manage academic configuration'],
      ['IMMUTABLE_IDENTIFIER', 403, 'IMMUTABLE_IDENTIFIER', 'Protected academic identifiers cannot be changed'],
      ['PROFESSOR_ASSIGNMENT_REQUIRED', 403, 'PROFESSOR_ASSIGNMENT_REQUIRED', 'Professor must have an active teaching assignment for this batch and subject'],
      ['ENROLLMENT_NOT_ELIGIBLE', 403, 'ENROLLMENT_NOT_ELIGIBLE', 'Enrollment is not eligible for this assignment'],
      ['EXAM_SCOPE_DENIED', 403, 'EXAM_SCOPE_DENIED', 'You do not have access to all participating examination batches'],
      ['PROFESSOR_BATCH_SCOPE_DENIED', 403, 'PROFESSOR_BATCH_SCOPE_DENIED', 'Professor must have an effective teaching assignment for each participating batch'],
      ['PROFESSOR_SUBJECT_SCOPE_DENIED', 403, 'PROFESSOR_SUBJECT_SCOPE_DENIED', 'Professor must have an active teaching assignment matching this paper subject'],
    ]);
    throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to perform this operation');
  }

  if (error.code === '23505') {
    matchTable([
      ['uq_academic_sessions_institute_id_name', 409, 'SESSION_NAME_CONFLICT', 'An academic session with this name already exists in this institute'],
      ['pk_academic_course_subjects', 409, 'COURSE_SUBJECT_ALREADY_ASSIGNED', 'This subject is already assigned to the course'],
      ['pk_academic_professor_subjects', 409, 'PROFESSOR_SUBJECT_ALREADY_ASSIGNED', 'This subject expertise is already assigned to the professor'],
      ['uq_academic_courses_institute_id_code', 409, 'COURSE_CONFLICT', 'Course code conflict in this institute'],
      ['COURSE_CODE_ALLOCATION_FAILED', 409, 'COURSE_CONFLICT', 'Course code conflict in this institute'],
      ['uq_academic_subjects_institute_id_code', 409, 'SUBJECT_CONFLICT', 'Subject code conflict in this institute'],
      ['SUBJECT_CODE_ALLOCATION_FAILED', 409, 'SUBJECT_CONFLICT', 'Subject code conflict in this institute'],
      ['uq_academic_batches_institute_id_code', 409, 'BATCH_CONFLICT', 'Batch code conflict in this institute'],
      ['BATCH_CODE_ALLOCATION_FAILED', 409, 'BATCH_CONFLICT', 'Batch code conflict in this institute'],
      ['uq_institute_classrooms_institute_branch_code', 409, 'CLASSROOM_CONFLICT', 'Classroom code conflict in this branch'],
      ['CLASSROOM_CODE_ALLOCATION_FAILED', 409, 'CLASSROOM_CONFLICT', 'Classroom code conflict in this branch'],
      ['uq_academic_student_assignment_submissions_assignment_enrollment', 409, 'SUBMISSION_ALREADY_EXISTS', 'A submission already exists for this assignment and enrollment'],
      ['SUBMISSION_ALREADY_EXISTS', 409, 'SUBMISSION_ALREADY_EXISTS', 'A submission already exists for this assignment and enrollment'],
      ['DUPLICATE_EXAM_BATCH', 409, 'DUPLICATE_EXAM_BATCH', 'A batch can only participate once in an examination'],
      ['DUPLICATE_RESULT_ENTRY', 409, 'DUPLICATE_RESULT_ENTRY', 'Duplicate result entry in request'],
    ]);
    throw new AppError(409, 'CONFLICT', 'Academic resource conflict');
  }

  if (error.code === '23P01') {
    matchTable([
      ['SCHEDULE_CONFLICT', 409, 'SCHEDULE_CONFLICT', 'Batch, professor, or classroom is already scheduled at this time'],
      ['excl_academic_prof_batch_assign_with_subject', 409, 'ASSIGNMENT_OVERLAP', 'Professor already has an overlapping active teaching assignment for this batch and subject'],
      ['excl_academic_prof_batch_assign_without_subject', 409, 'ASSIGNMENT_OVERLAP', 'Professor already has an overlapping active teaching assignment for this batch'],
    ]);
    throw new AppError(409, 'ASSIGNMENT_OVERLAP', 'Overlapping active teaching assignment');
  }

  if (error.code === '23514') {
    matchTable([
      ['SESSION_ARCHIVED', 409, 'SESSION_ARCHIVED', 'Archived academic sessions cannot be modified'],
      ['SESSION_ALREADY_ARCHIVED', 409, 'SESSION_ALREADY_ARCHIVED', 'Academic session is already archived'],
      ['SESSION_COMPLETED', 409, 'SESSION_COMPLETED', 'Completed academic sessions cannot transition to active or upcoming'],
      ['SESSION_ALREADY_COMPLETED', 409, 'SESSION_ALREADY_COMPLETED', 'Academic session is already completed'],
      ['SESSION_ALREADY_ACTIVE', 409, 'SESSION_ALREADY_ACTIVE', 'Academic session is already active'],
      ['SESSION_NOT_ASSIGNABLE', 409, 'SESSION_NOT_ASSIGNABLE', 'Batches cannot be assigned to a completed or archived academic session'],
      ['COURSE_ARCHIVED', 409, 'COURSE_ARCHIVED', 'Archived courses cannot be modified'],
      ['COURSE_ALREADY_ARCHIVED', 409, 'COURSE_ALREADY_ARCHIVED', 'Course is already archived'],
      ['COURSE_ALREADY_INACTIVE', 409, 'COURSE_ALREADY_INACTIVE', 'Course is already inactive'],
      ['COURSE_ALREADY_ACTIVE', 409, 'COURSE_ALREADY_ACTIVE', 'Course is already active'],
      ['COURSE_NOT_ACTIVE', 409, 'COURSE_NOT_ACTIVE', 'Batches can only be created for an active course'],
      ['COURSE_NOT_AVAILABLE_AT_BRANCH', 409, 'COURSE_NOT_AVAILABLE_AT_BRANCH', 'Course is not available at the selected branch'],
      ['SUBJECT_ARCHIVED', 409, 'SUBJECT_ARCHIVED', 'Archived subjects cannot be modified'],
      ['SUBJECT_ALREADY_ARCHIVED', 409, 'SUBJECT_ALREADY_ARCHIVED', 'Subject is already archived'],
      ['SUBJECT_ALREADY_INACTIVE', 409, 'SUBJECT_ALREADY_INACTIVE', 'Subject is already inactive'],
      ['SUBJECT_ALREADY_ACTIVE', 409, 'SUBJECT_ALREADY_ACTIVE', 'Subject is already active'],
      ['SUBJECT_NOT_ACTIVE', 409, 'SUBJECT_NOT_ACTIVE', 'Only active subjects can be assigned'],
      ['SUBJECT_NOT_IN_BATCH_COURSE', 409, 'SUBJECT_NOT_IN_BATCH_COURSE', 'Specified subject does not belong to the batch course'],
      ['PROFESSOR_NOT_ACTIVE', 409, 'PROFESSOR_NOT_ACTIVE', 'Operation requires an active professor'],
      ['PROFESSOR_ARCHIVED', 409, 'PROFESSOR_ARCHIVED', 'Archived professors cannot be modified'],
      ['MEMBER_NOT_ACTIVE', 409, 'MEMBER_NOT_ACTIVE', 'Professor member account must be active'],
      ['BATCH_ARCHIVED', 409, 'BATCH_ARCHIVED', 'Archived batches cannot be modified'],
      ['BATCH_ALREADY_ARCHIVED', 409, 'BATCH_ALREADY_ARCHIVED', 'Batch is already archived'],
      ['BATCH_COMPLETED', 409, 'BATCH_COMPLETED', 'Completed batches cannot be modified and can only be archived'],
      ['BATCH_ALREADY_COMPLETED', 409, 'BATCH_ALREADY_COMPLETED', 'Batch is already completed'],
      ['BATCH_CANCELLED', 409, 'BATCH_CANCELLED', 'Cancelled batches cannot be modified and can only be archived'],
      ['BATCH_ALREADY_CANCELLED', 409, 'BATCH_ALREADY_CANCELLED', 'Batch is already cancelled'],
      ['BATCH_ALREADY_ACTIVE', 409, 'BATCH_ALREADY_ACTIVE', 'Batch is already active'],
      ['BATCH_NOT_ACTIVE', 409, 'BATCH_NOT_ACTIVE', 'Only active batches can be marked completed'],
      ['BATCH_NOT_ASSIGNABLE', 409, 'BATCH_NOT_ASSIGNABLE', 'Cannot assign to completed, cancelled, or archived batches'],
      ['BATCH_CAPACITY_BELOW_OCCUPANCY', 409, 'BATCH_CAPACITY_BELOW_OCCUPANCY', 'Batch capacity cannot be reduced below current effective occupancy'],
      ['BATCH_CAPACITY_EXCEEDED', 409, 'BATCH_CAPACITY_EXCEEDED', 'Batch capacity would be exceeded'],
      ['ASSIGNMENT_COMPLETED', 409, 'ASSIGNMENT_COMPLETED', 'Completed teaching assignments cannot be modified'],
      ['ASSIGNMENT_CANCELLED', 409, 'ASSIGNMENT_CANCELLED', 'Cancelled teaching assignments cannot be modified'],
      ['TIMETABLE_ARCHIVED', 409, 'TIMETABLE_ARCHIVED', 'Archived timetables cannot be modified'],
      ['INVALID_HOLIDAY', 400, 'VALIDATION_ERROR', 'Holiday name and inclusive date range are invalid'],
      ['TIMETABLE_NOT_ACTIVE', 409, 'TIMETABLE_NOT_ACTIVE', 'Only active timetables can be edited or generated'],
      ['TIMETABLE_NOT_INACTIVE', 409, 'TIMETABLE_NOT_INACTIVE', 'Only inactive timetables can be reactivated'],
      ['LECTURE_NOT_CANCELLABLE', 409, 'LECTURE_NOT_CANCELLABLE', 'Only scheduled or in-progress lectures can be cancelled'],
      ['LECTURE_NOT_SCHEDULED', 409, 'LECTURE_NOT_SCHEDULED', 'Only scheduled lectures can be started'],
      ['LECTURE_NOT_IN_PROGRESS', 409, 'LECTURE_NOT_IN_PROGRESS', 'Only in-progress lectures can be completed'],
      ['LECTURE_NOT_RESCHEDULABLE', 409, 'LECTURE_NOT_RESCHEDULABLE', 'Only future scheduled lectures can be rescheduled or substituted'],
      ['ASSIGNMENT_ALREADY_INACTIVE', 409, 'ASSIGNMENT_ALREADY_INACTIVE', 'Teaching assignment is already inactive'],
      ['ASSIGNMENT_ALREADY_ACTIVE', 409, 'ASSIGNMENT_ALREADY_ACTIVE', 'Teaching assignment is already active'],
      ['INVALID_ASSIGNMENT_STATUS', 400, 'VALIDATION_ERROR', 'New teaching assignments must start as active or inactive'],
      ['CLASSROOM_ARCHIVED', 409, 'CLASSROOM_ARCHIVED', 'Archived classrooms cannot be modified'],
      ['CLASSROOM_ALREADY_ARCHIVED', 409, 'CLASSROOM_ALREADY_ARCHIVED', 'Classroom is already archived'],
      ['CLASSROOM_ALREADY_INACTIVE', 409, 'CLASSROOM_ALREADY_INACTIVE', 'Classroom is already inactive'],
      ['CLASSROOM_ALREADY_ACTIVE', 409, 'CLASSROOM_ALREADY_ACTIVE', 'Classroom is already active'],
      ['PROFESSOR_ASSIGNMENT_REQUIRED', 409, 'PROFESSOR_ASSIGNMENT_REQUIRED', 'Professor must have an active teaching assignment for this batch and subject'],
      ['CLASSROOM_NOT_AVAILABLE', 409, 'CLASSROOM_NOT_AVAILABLE', 'Classroom must be active and belong to the batch branch'],
      ['SUBJECT_NOT_IN_BATCH_COURSE', 409, 'SUBJECT_NOT_IN_BATCH_COURSE', 'Specified subject does not belong to the batch course'],
      ['BATCH_NOT_ASSIGNABLE', 409, 'BATCH_NOT_ASSIGNABLE', 'Cannot schedule lectures for completed, cancelled, or archived batches'],
      ['BATCH_BRANCH_NOT_ACTIVE', 409, 'BATCH_BRANCH_NOT_ACTIVE', 'Scheduling is unavailable for batches at inactive branches'],
      ['CANCELLATION_REASON_REQUIRED', 400, 'VALIDATION_ERROR', 'Cancellation reason is required'],
      ['SUBSTITUTION_REASON_REQUIRED', 400, 'VALIDATION_ERROR', 'Substitution reason is required'],
      ['CLASSROOM_NOT_ACTIVE', 409, 'CLASSROOM_NOT_ACTIVE', 'Inactive and archived classrooms cannot be used for lecture scheduling'],
      ['BRANCH_ARCHIVED', 409, 'BRANCH_ARCHIVED', 'Cannot modify resources belonging to an archived branch'],
      ['BRANCH_NOT_ACTIVE', 409, 'BRANCH_NOT_ACTIVE', 'This operation requires an active branch'],
      ['ASSIGNMENT_MUST_BE_DRAFT', 409, 'ASSIGNMENT_MUST_BE_DRAFT', 'Only draft assignments can be edited'],
      ['ASSIGNMENT_TARGETS_LOCKED', 409, 'ASSIGNMENT_TARGETS_LOCKED', 'Assignment audience is locked in its current lifecycle state'],
      ['PUBLISHED_BATCH_TARGETS_LOCKED', 409, 'PUBLISHED_BATCH_TARGETS_LOCKED', 'Published assignments may only add individual enrollment targets'],
      ['ASSIGNMENT_TARGET_REQUIRED', 409, 'ASSIGNMENT_TARGET_REQUIRED', 'At least one audience target is required before publishing'],
      ['ASSIGNMENT_TARGET_NOT_ELIGIBLE', 409, 'ASSIGNMENT_TARGET_NOT_ELIGIBLE', 'Assignment contains a batch or enrollment that is no longer eligible'],
      ['INVALID_ASSIGNMENT_TRANSITION', 409, 'INVALID_ASSIGNMENT_TRANSITION', 'Assignment cannot transition from its current status'],
      ['ASSIGNMENT_NOT_OPEN', 409, 'ASSIGNMENT_NOT_OPEN', 'Assignment is not open for submissions'],
      ['SUBMISSION_MODE_MISMATCH', 409, 'SUBMISSION_MODE_MISMATCH', 'Submission type does not match assignment settings'],
      ['SUBMISSION_CONTENT_REQUIRED', 400, 'SUBMISSION_CONTENT_REQUIRED', 'Online submissions require text or an attachment'],
      ['INVALID_MARKS', 400, 'INVALID_MARKS', 'Marks must be nonnegative and no greater than maximum marks'],
      ['UNGRADED_ASSIGNMENT', 409, 'UNGRADED_ASSIGNMENT', 'Marks cannot be recorded for an ungraded assignment'],
      ['FILE_NOT_AVAILABLE', 400, 'FILE_NOT_AVAILABLE', 'Attachment must reference an available private file in this institute'],
      ['BATCH_ASSIGNMENT_MISMATCH', 400, 'BATCH_ASSIGNMENT_MISMATCH', 'Batch assignment must belong to the selected enrollment'],
      ['EXAM_BATCHES_REQUIRED', 409, 'EXAM_BATCHES_REQUIRED', 'Add at least one participating batch before scheduling the examination'],
      ['EXAM_BATCH_INVALID', 400, 'EXAM_BATCH_INVALID', 'Batch is not eligible for examination participation'],
      ['EXAM_PAPERS_REQUIRED', 409, 'EXAM_PAPERS_REQUIRED', 'Add at least one paper before scheduling the examination'],
      ['EXAM_PAPER_TIME_REQUIRED', 400, 'EXAM_PAPER_TIME_REQUIRED', 'Every paper needs a start and end time before scheduling'],
      ['EXAM_SUBJECT_COURSE_MISMATCH', 400, 'EXAM_SUBJECT_COURSE_MISMATCH', 'Each paper subject must be assigned to every participating batch course'],
      ['EXAM_SUBJECT_INVALID', 400, 'EXAM_SUBJECT_INVALID', 'Paper subject must be active in this institute'],
      ['EXAM_PAPER_OUTSIDE_PERIOD', 400, 'EXAM_PAPER_OUTSIDE_PERIOD', 'Paper schedule must fall within the examination date range in institute time'],
      ['EXAM_PAPER_TIME_INVALID', 400, 'EXAM_PAPER_TIME_INVALID', 'Paper end time must be after its start time'],
      ['EXAM_MARKS_INVALID', 400, 'EXAM_MARKS_INVALID', 'Paper marks and passing marks are invalid'],
      ['MARKS_NOT_ALLOWED_FOR_STATUS', 400, 'MARKS_NOT_ALLOWED_FOR_STATUS', 'Marks cannot be set unless attendance_status is present'],
      ['EXAM_ROSTER_EMPTY', 409, 'EXAM_ROSTER_EMPTY', 'Cannot publish results for an examination with an empty roster'],
      ['EXAM_RESULTS_INCOMPLETE', 409, 'EXAM_RESULTS_INCOMPLETE', 'All roster rows must have resolved attendance and marks before completing this operation'],
    ]);
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid academic lifecycle or constraint state');
  }

  if (error.code === '22023' || error.code === '22P02') {
    matchTable([
      ['INVALID_SESSION_DATES', 400, 'VALIDATION_ERROR', 'end_date cannot precede start_date'],
      ['INVALID_SESSION_NAME', 400, 'VALIDATION_ERROR', 'Session name cannot be empty'],
      ['INVALID_COURSE_NAME', 400, 'VALIDATION_ERROR', 'Course name cannot be empty'],
      ['INVALID_BASE_FEE', 400, 'VALIDATION_ERROR', 'base_fee must be nonnegative'],
      ['INVALID_DURATION', 400, 'VALIDATION_ERROR', 'duration_value and duration_unit must be provided together with valid positive duration'],
      ['INVALID_AVAILABILITY_TYPE', 400, 'VALIDATION_ERROR', 'branch_availability_type must be all or selected'],
      ['COURSE_BRANCHES_REQUIRED', 400, 'VALIDATION_ERROR', 'Explicit branches list is required when switching availability to selected'],
      ['DUPLICATE_BRANCH_ASSIGNMENT', 400, 'VALIDATION_ERROR', 'Duplicate branch_id in branches'],
      ['INVALID_FEE_OVERRIDE', 400, 'VALIDATION_ERROR', 'fee_override must be nonnegative'],
      ['INVALID_SUBJECT_NAME', 400, 'VALIDATION_ERROR', 'Subject name cannot be empty'],
      ['DUPLICATE_COURSE_SUBJECT', 400, 'VALIDATION_ERROR', 'Duplicate subject_id in subjects'],
      ['INVALID_SORT_ORDER', 400, 'VALIDATION_ERROR', 'sort_order must be a nonnegative integer'],
      ['INVALID_BRANCH_ID', 400, 'VALIDATION_ERROR', 'Invalid branch_id'],
      ['INVALID_COURSE_ID', 400, 'VALIDATION_ERROR', 'Invalid course_id'],
      ['INVALID_PROFESSOR_ID', 400, 'VALIDATION_ERROR', 'Invalid professor_id'],
      ['INVALID_BATCH_ID', 400, 'VALIDATION_ERROR', 'Invalid batch_id'],
      ['INVALID_ASSIGNMENT_DATES', 400, 'VALIDATION_ERROR', 'end_date cannot precede start_date'],
      ['INVALID_BATCH_NAME', 400, 'VALIDATION_ERROR', 'Batch name cannot be empty'],
      ['INVALID_BATCH_CAPACITY', 400, 'VALIDATION_ERROR', 'Batch capacity must be a positive integer'],
      ['INVALID_BATCH_DATES', 400, 'VALIDATION_ERROR', 'end_date cannot precede start_date'],
      ['INVALID_BATCH_STATUS', 400, 'VALIDATION_ERROR', 'New batches must start as upcoming or active'],
      ['INVALID_CLASSROOM_NAME', 400, 'VALIDATION_ERROR', 'Classroom name cannot be empty'],
      ['INVALID_CLASSROOM_CAPACITY', 400, 'VALIDATION_ERROR', 'Classroom capacity must be a positive integer'],
      ['INVALID_CLASSROOM_AMENITIES', 400, 'VALIDATION_ERROR', 'Classroom amenities do not match the approved schema'],
      ['EXAM_NAME_INVALID', 400, 'VALIDATION_ERROR', 'Examination name is required and must be at most 200 characters'],
      ['EXAM_FIELDS_INVALID', 400, 'VALIDATION_ERROR', 'Examination request contains unsupported or missing fields'],
      ['EXAM_TYPE_INVALID', 400, 'VALIDATION_ERROR', 'Exam type is not supported'],
      ['EXAM_DATE_RANGE_INVALID', 400, 'VALIDATION_ERROR', 'Examination end date cannot precede its start date'],
      ['EXAM_BATCHES_INVALID', 400, 'VALIDATION_ERROR', 'Participating batches must be a list of valid batch IDs'],
      ['EXAM_BATCH_INVALID', 400, 'EXAM_BATCH_INVALID', 'Batch is not eligible for examination participation'],
      ['EXAM_PAPERS_INVALID', 400, 'VALIDATION_ERROR', 'Papers must be a list of at most 100 papers'],
      ['EXAM_PAPER_TITLE_INVALID', 400, 'VALIDATION_ERROR', 'Paper title is required and must be at most 200 characters'],
      ['EXAM_PAPER_TIME_REQUIRED', 400, 'EXAM_PAPER_TIME_REQUIRED', 'Every paper needs a start and end time before scheduling'],
      ['EXAM_PAPER_TIME_INVALID', 400, 'EXAM_PAPER_TIME_INVALID', 'Paper end time must be after its start time'],
      ['EXAM_PAPER_OUTSIDE_PERIOD', 400, 'EXAM_PAPER_OUTSIDE_PERIOD', 'Paper schedule must fall within the examination date range in institute time'],
      ['EXAM_MARKS_INVALID', 400, 'EXAM_MARKS_INVALID', 'Paper marks and passing marks are invalid'],
      ['MARKS_NOT_ALLOWED_FOR_STATUS', 400, 'MARKS_NOT_ALLOWED_FOR_STATUS', 'Marks cannot be set unless attendance_status is present'],
      ['EXAM_ROSTER_EMPTY', 409, 'EXAM_ROSTER_EMPTY', 'Cannot publish results for an examination with an empty roster'],
      ['EXAM_RESULTS_INCOMPLETE', 409, 'EXAM_RESULTS_INCOMPLETE', 'All roster rows must have resolved attendance and marks before completing this operation'],
      ['EXAM_SUBJECT_INVALID', 400, 'EXAM_SUBJECT_INVALID', 'Paper subject must be active in this institute'],
      ['EXAM_ACTION_INVALID', 400, 'EXAM_ACTION_INVALID', 'Examination action is not supported'],
      ['EXAM_RESULT_ACTION_INVALID', 400, 'EXAM_RESULT_ACTION_INVALID', 'Examination result action is not supported'],
      ['EXAM_RESULT_ENTRIES_INVALID', 400, 'EXAM_RESULT_ENTRIES_INVALID', 'Result entries payload is invalid'],
      ['EXAM_RESULT_STATUS_INVALID', 400, 'EXAM_RESULT_STATUS_INVALID', 'Result attendance_status is invalid'],
      ['INVALID_MARKS', 400, 'INVALID_MARKS', 'Marks must be nonnegative, have at most 2 decimal places, and not exceed maximum marks'],
      ['CORRECTION_REASON_REQUIRED', 400, 'CORRECTION_REASON_REQUIRED', 'A reason is required to correct published examination results'],
      ['INVALID_DATE_RANGE', 400, 'INVALID_DATE_RANGE', 'to_date must be on or after from_date'],
      ['PAGINATION_INVALID', 400, 'PAGINATION_INVALID', 'Pagination limit or offset is out of bounds'],
    ]);
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid academic input');
  }

  if (error.code === '55000') {
    matchTable([
      ['EXAM_IMMUTABLE', 409, 'EXAM_IMMUTABLE', 'Scheduled examination metadata, batches, and papers cannot be changed'],
      ['EXAM_TRANSITION_INVALID', 409, 'EXAM_TRANSITION_INVALID', 'Examination cannot transition from its current lifecycle state'],
      ['EXAM_NOT_GRADABLE', 409, 'EXAM_NOT_GRADABLE', 'Marks can only be entered for in-progress or completed examinations'],
      ['EXAM_NOT_COMPLETED', 409, 'EXAM_NOT_COMPLETED', 'Only completed examinations can have results published'],
      ['EXAM_RESULTS_ALREADY_PUBLISHED', 409, 'EXAM_RESULTS_ALREADY_PUBLISHED', 'Examination results have already been published'],
      ['EXAM_RESULTS_NOT_PUBLISHED', 409, 'EXAM_RESULTS_NOT_PUBLISHED', 'Corrections require published examination results'],
      ['EXAM_RESULT_IDENTITY_IMMUTABLE', 409, 'EXAM_RESULT_IDENTITY_IMMUTABLE', 'Examination result identity fields cannot be changed'],
      ['EXAM_RESULT_EVENT_IMMUTABLE', 409, 'EXAM_RESULT_EVENT_IMMUTABLE', 'Examination result audit events are immutable'],
      ['PUBLIC_PHOTO_STORAGE_UNAVAILABLE', 409, 'PUBLIC_PHOTO_STORAGE_UNAVAILABLE', 'Public student photo delivery is unavailable'],
      ['EXTERNAL_ACHIEVEMENT_NOT_VERIFIABLE', 409, 'EXTERNAL_ACHIEVEMENT_NOT_VERIFIABLE', 'Only pending external achievements can be verified'],
      ['EXTERNAL_ACHIEVEMENT_NOT_APPROVED', 409, 'EXTERNAL_ACHIEVEMENT_NOT_APPROVED', 'A verified and approved external achievement is required'],
    ]);
    throw new AppError(409, 'INVALID_EXAM_STATE', 'Examination cannot be changed in its current state');
  }

  throw error;
};
