import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { adminDb } from '../config/db.js';
import { AppError } from './error.middleware.js';
import { subscriptionsService } from '../modules/platform/subscriptions/index.js';

export async function resolveStudentInstituteContext(authId: string, instituteId: string, requiredFeature?: string) {
  const db = adminDb();
  const [{ data: student, error: studentError }, { data: institute, error: instituteError }] = await Promise.all([
    db.from('students').select('id,student_code,status').eq('institute_id', instituteId).eq('auth_id', authId).maybeSingle(),
    db.from('institutes').select('id,status').eq('id', instituteId).maybeSingle(),
  ]);
  if (studentError || instituteError) throw new AppError(500, 'STUDENT_CONTEXT_LOOKUP_FAILED', 'Unable to resolve student institute context');
  if (!student || !institute) throw new AppError(404, 'STUDENT_MEMBERSHIP_NOT_FOUND', 'Student membership was not found');
  if (student.status !== 'active') throw new AppError(403, 'STUDENT_MEMBERSHIP_RESTRICTED', 'Student access to this institute is restricted');
  if (institute.status !== 'active') throw new AppError(403, 'INSTITUTE_UNAVAILABLE', 'Institute is not available');
  let snapshot;
  try { snapshot = await subscriptionsService.resolveEffectiveForInstitute(instituteId); }
  catch { throw new AppError(503, 'ENTITLEMENT_LOOKUP_FAILED', 'Unable to verify institute Student Portal access'); }
  const accessMode = snapshot?.access_mode ?? (snapshot?.business_operations_enabled ? 'full' : 'denied');
  if (accessMode === 'denied') throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'Student Portal access is currently unavailable for this institute');
  if (accessMode === 'full') {
    const portal = snapshot!.entitlements.find((item) => item.feature_key === 'student_portal.enabled');
    if (!portal?.is_enabled) throw new AppError(403, 'STUDENT_PORTAL_DISABLED', 'Student Portal access is not included in this institute subscription');
    if (requiredFeature && !snapshot!.entitlements.some((item) => item.feature_key === requiredFeature && item.is_enabled)) {
      throw new AppError(403, 'FEATURE_NOT_ENTITLED', `${requiredFeature} is not included in this institute subscription`);
    }
  }
  const restrictionReason = accessMode === 'read_only' ? 'INSTITUTE_SUBSCRIPTION_EXPIRED' as const : null;
  return { instituteId, studentId: student.id, studentCode: student.student_code, accessMode, restrictionReason };
}

export const createRequireStudentInstituteContext = (requiredFeature?: string) => async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const instituteId = z.uuid('Invalid institute ID').parse(req.params.instituteId);
  if (!req.studentAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Student authentication required');
  req.studentInstituteContext = await resolveStudentInstituteContext(req.studentAuth.authId, instituteId, requiredFeature);
  next();
};

export const requireStudentActiveSubscription = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.studentInstituteContext) throw new AppError(500, 'STUDENT_CONTEXT_MISSING', 'Student institute context is required');
  if (req.studentInstituteContext.accessMode === 'read_only') {
    throw new AppError(
      403,
      'SUBSCRIPTION_READ_ONLY',
      "Your institute's subscription has expired. You currently have read-only access.",
    );
  }
  if (req.studentInstituteContext.accessMode === 'denied') {
    throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'Student Portal access is currently unavailable for this institute');
  }
  next();
};

export const requireStudentInstituteContext = createRequireStudentInstituteContext();
export const requireStudentAcademicContext = createRequireStudentInstituteContext('academic.enabled');
export const requireStudentFeesContext = createRequireStudentInstituteContext('fees.enabled');
