import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import type { InstituteContext } from '../../shared/express.d.js';

export const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

export const sanitizeSearch = (raw: string): string =>
  raw
    .replace(/[%_\\]/g, (ch) => `\\${ch}`)
    .replace(/[(),."]/g, ' ')
    .trim();

export const formatMoney = (value: number | string): string => Number(value).toFixed(2);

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

export const fetchBranchStatus = async (
  accessToken: string,
  instituteId: string,
  branchId: string,
): Promise<{ id: string; status: string } | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_branches')
    .select('id, status')
    .eq('institute_id', instituteId)
    .eq('id', branchId)
    .maybeSingle();

  if (error) throw error;
  return data;
};

export const mapAcademicPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';

  if (error.code === 'P0002') {
    if (msg.includes('SESSION_NOT_FOUND')) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Academic session not found in this institute');
    }
    if (msg.includes('COURSE_SUBJECT_NOT_FOUND')) {
      throw new AppError(
        404,
        'COURSE_SUBJECT_NOT_FOUND',
        'Subject is not assigned to this course',
      );
    }
    if (msg.includes('COURSE_NOT_FOUND')) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found in this institute');
    }
    if (msg.includes('SUBJECT_NOT_FOUND')) {
      throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Subject not found in this institute');
    }
    if (msg.includes('BRANCH_NOT_FOUND')) {
      throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
    }
    throw new AppError(404, 'NOT_FOUND', 'Academic resource not found');
  }

  if (error.code === '42501') {
    if (msg.includes('BRANCH_ACCESS_DENIED')) {
      throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch or scope');
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      throw new AppError(
        403,
        'ENTITLEMENT_DISABLED',
        'Your active subscription does not include academic.enabled',
      );
    }
    if (msg.includes('INSTITUTE_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to manage academic configuration',
      );
    }
    throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to perform this operation');
  }

  if (error.code === '23505') {
    if (msg.includes('uq_academic_sessions_institute_id_name')) {
      throw new AppError(
        409,
        'SESSION_NAME_CONFLICT',
        'An academic session with this name already exists in this institute',
      );
    }
    if (msg.includes('pk_academic_course_subjects')) {
      throw new AppError(
        409,
        'COURSE_SUBJECT_ALREADY_ASSIGNED',
        'This subject is already assigned to the course',
      );
    }
    if (
      msg.includes('uq_academic_courses_institute_id_code') ||
      msg.includes('COURSE_CODE_ALLOCATION_FAILED')
    ) {
      throw new AppError(409, 'COURSE_CONFLICT', 'Course code conflict in this institute');
    }
    if (
      msg.includes('uq_academic_subjects_institute_id_code') ||
      msg.includes('SUBJECT_CODE_ALLOCATION_FAILED')
    ) {
      throw new AppError(409, 'SUBJECT_CONFLICT', 'Subject code conflict in this institute');
    }
    throw new AppError(409, 'CONFLICT', 'Academic resource conflict');
  }

  if (error.code === '23514') {
    if (msg.includes('SESSION_ARCHIVED')) {
      throw new AppError(409, 'SESSION_ARCHIVED', 'Archived academic sessions cannot be modified');
    }
    if (msg.includes('SESSION_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'SESSION_ALREADY_ARCHIVED', 'Academic session is already archived');
    }
    if (msg.includes('SESSION_COMPLETED')) {
      throw new AppError(
        409,
        'SESSION_COMPLETED',
        'Completed academic sessions cannot transition to active or upcoming',
      );
    }
    if (msg.includes('SESSION_ALREADY_COMPLETED')) {
      throw new AppError(409, 'SESSION_ALREADY_COMPLETED', 'Academic session is already completed');
    }
    if (msg.includes('SESSION_ALREADY_ACTIVE')) {
      throw new AppError(409, 'SESSION_ALREADY_ACTIVE', 'Academic session is already active');
    }
    if (msg.includes('COURSE_ARCHIVED')) {
      throw new AppError(409, 'COURSE_ARCHIVED', 'Archived courses cannot be modified');
    }
    if (msg.includes('COURSE_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'COURSE_ALREADY_ARCHIVED', 'Course is already archived');
    }
    if (msg.includes('COURSE_ALREADY_INACTIVE')) {
      throw new AppError(409, 'COURSE_ALREADY_INACTIVE', 'Course is already inactive');
    }
    if (msg.includes('COURSE_ALREADY_ACTIVE')) {
      throw new AppError(409, 'COURSE_ALREADY_ACTIVE', 'Course is already active');
    }
    if (msg.includes('SUBJECT_ARCHIVED')) {
      throw new AppError(409, 'SUBJECT_ARCHIVED', 'Archived subjects cannot be modified');
    }
    if (msg.includes('SUBJECT_ALREADY_ARCHIVED')) {
      throw new AppError(409, 'SUBJECT_ALREADY_ARCHIVED', 'Subject is already archived');
    }
    if (msg.includes('SUBJECT_ALREADY_INACTIVE')) {
      throw new AppError(409, 'SUBJECT_ALREADY_INACTIVE', 'Subject is already inactive');
    }
    if (msg.includes('SUBJECT_ALREADY_ACTIVE')) {
      throw new AppError(409, 'SUBJECT_ALREADY_ACTIVE', 'Subject is already active');
    }
    if (msg.includes('BRANCH_NOT_ACTIVE')) {
      throw new AppError(409, 'BRANCH_NOT_ACTIVE', 'Course branch operations require an active branch');
    }
    if (msg.includes('SUBJECT_NOT_ACTIVE')) {
      throw new AppError(
        409,
        'SUBJECT_NOT_ACTIVE',
        'Only active subjects can be assigned to a course',
      );
    }
    if (msg.includes('COURSE_NOT_AVAILABLE_AT_BRANCH')) {
      throw new AppError(
        409,
        'COURSE_NOT_AVAILABLE_AT_BRANCH',
        'Course is not assigned to this branch',
      );
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid academic lifecycle or constraint state');
  }

  if (error.code === '22023' || error.code === '22P02') {
    if (msg.includes('INVALID_SESSION_DATES')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'end_date cannot precede start_date');
    }
    if (msg.includes('INVALID_SESSION_NAME')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Session name cannot be empty');
    }
    if (msg.includes('INVALID_COURSE_NAME')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Course name cannot be empty');
    }
    if (msg.includes('INVALID_BASE_FEE')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'base_fee must be nonnegative');
    }
    if (msg.includes('INVALID_DURATION')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'duration_value and duration_unit must be provided together with valid positive duration',
      );
    }
    if (msg.includes('INVALID_AVAILABILITY_TYPE')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'branch_availability_type must be all or selected',
      );
    }
    if (msg.includes('COURSE_BRANCHES_REQUIRED')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Explicit branches list is required when switching availability to selected',
      );
    }
    if (msg.includes('DUPLICATE_BRANCH_ASSIGNMENT')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Duplicate branch_id in branches');
    }
    if (msg.includes('INVALID_FEE_OVERRIDE')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'fee_override must be nonnegative');
    }
    if (msg.includes('INVALID_SUBJECT_NAME')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Subject name cannot be empty');
    }
    if (msg.includes('DUPLICATE_COURSE_SUBJECT')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Duplicate subject_id in subjects');
    }
    if (msg.includes('INVALID_SORT_ORDER')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'sort_order must be a nonnegative integer');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid academic input');
  }

  throw error;
};
