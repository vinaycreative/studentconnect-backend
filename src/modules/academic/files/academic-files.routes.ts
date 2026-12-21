import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { signAcademicFileForInstitute, signAvailableFile, uploadAcademicFile } from './academic-files.service.js';

const parent = z.object({ type: z.enum(['material', 'assignment', 'submission']), id: z.uuid() }).strict();
const uuid = z.uuid();
const filename = (req: Request) => {
  const value = req.header('x-file-name');
  if (!value || value.length > 200 || /[\\/\r\n\0]/.test(value)) throw new AppError(400, 'INVALID_FILE_NAME', 'A valid x-file-name header is required');
  return value.normalize('NFC');
};
const mimeType = (req: Request) => (req.header('x-file-mime-type') ?? '').trim().toLowerCase();
const fileIdParam = z.object({ instituteId: uuid, fileId: uuid });

async function studentRecordOwnsFile(instituteId: string, studentId: string, fileId: string, kind: z.infer<typeof parent>['type'], recordId: string) {
  const db = adminDb();
  const { data: institute, error: instituteError } = await db.from('institutes').select('timezone').eq('id', instituteId).maybeSingle();
  if (instituteError || !institute) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: institute.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const today = `${parts.find((x) => x.type === 'year')?.value}-${parts.find((x) => x.type === 'month')?.value}-${parts.find((x) => x.type === 'day')?.value}`;
  const { data: enrollments, error: enrollmentError } = await db.from('student_enrollments').select('id,course_id,branch_id,start_date,admission_date,status').eq('institute_id', instituteId).eq('student_id', studentId);
  if (enrollmentError) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
  const rows = enrollments ?? [];
  if (kind === 'material') {
    const { data: material, error } = await db.from('academic_materials').select('id,status,file_id').eq('institute_id', instituteId).eq('id', recordId).eq('file_id', fileId).eq('status', 'published').maybeSingle();
    if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
    if (!material) return false;
    const { data: targets, error: targetError } = await db.from('academic_material_targets').select('course_id,batch_id').eq('institute_id', instituteId).eq('material_id', recordId);
    if (targetError) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
    const eligible = rows.filter((e) => e.status === 'active' && (e.start_date ?? e.admission_date) <= today);
    if ((targets ?? []).some((target) => target.course_id && eligible.some((e) => e.course_id === target.course_id))) return true;
    const ids = eligible.map((e) => e.id);
    if (!ids.length) return false;
    const { data: assignments, error: assignmentError } = await db.from('student_batch_assignments').select('batch_id,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', ids).lte('start_date', today).or(`end_date.is.null,end_date.gte.${today}`);
    if (assignmentError) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
    return (targets ?? []).some((target) => target.batch_id && (assignments ?? []).some((a) => a.batch_id === target.batch_id));
  }
  if (kind === 'submission') {
    const { data: submission, error } = await db.from('academic_student_assignment_submissions').select('id,enrollment_id,attachments').eq('institute_id', instituteId).eq('id', recordId).maybeSingle();
    if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
    return Boolean(submission && rows.some((e) => e.id === submission.enrollment_id) && Array.isArray(submission.attachments) && submission.attachments.some((item) => item && typeof item === 'object' && 'file_id' in item && item.file_id === fileId));
  }
  const { data: assignment, error } = await db.from('academic_assignments').select('id,status,attachments,published_at').eq('institute_id', instituteId).eq('id', recordId).in('status', ['published', 'closed']).maybeSingle();
  if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
  if (!assignment || !Array.isArray(assignment.attachments) || !assignment.attachments.some((item) => item && typeof item === 'object' && 'file_id' in item && item.file_id === fileId)) return false;
  const enrollmentIds = rows.map((e) => e.id);
  if (!enrollmentIds.length) return false;
  const { data: targets, error: targetsError } = await db.from('academic_assignment_targets').select('enrollment_id,batch_id').eq('institute_id', instituteId).eq('assignment_id', recordId);
  if (targetsError) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
  if ((targets ?? []).some((t) => t.enrollment_id && enrollmentIds.includes(t.enrollment_id))) return true;
  const publicationDate = assignment.published_at ? new Intl.DateTimeFormat('en-CA', { timeZone: institute.timezone }).format(new Date(assignment.published_at)) : today;
  const { data: batchAssignments, error: batchError } = await db.from('student_batch_assignments').select('batch_id').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).lte('start_date', publicationDate).or(`end_date.is.null,end_date.gte.${publicationDate}`);
  if (batchError) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access');
  return (targets ?? []).some((t) => t.batch_id && (batchAssignments ?? []).some((a) => a.batch_id === t.batch_id));
}

export const academicFilesRouter = Router({ mergeParams: true });
academicFilesRouter.put('/:instituteId/academic-files', requireInstituteAuth, requireInstituteContext, requireActiveSubscription, requireFeatureEntitlement('academic.enabled'), requireAnyInstitutePermission('academic.materials.manage', 'academic.assignments.manage'), express.raw({ type: 'application/octet-stream', limit: 20 * 1024 * 1024 }), async (req, res) => {
  const instituteId = uuid.parse(req.params.instituteId);
  const context = req.instituteContext!;
  if (!Buffer.isBuffer(req.body)) throw new AppError(415, 'FILE_BODY_REQUIRED', 'Upload the file as application/octet-stream');
  const file = await uploadAcademicFile({ instituteId, memberId: context.memberId, filename: filename(req), mimeType: mimeType(req), bytes: req.body });
  res.status(201).json({ data: { file } });
});
academicFilesRouter.get('/:instituteId/academic-files/:fileId/download', requireInstituteAuth, requireInstituteContext, requireActiveSubscription, requireFeatureEntitlement('academic.enabled'), requireAnyInstitutePermission('academic.materials.read', 'academic.materials.manage', 'academic.assignments.read', 'academic.assignments.manage'), async (req, res) => {
  const params = fileIdParam.parse(req.params);
  const query = z.object({ type: parent.shape.type, id: uuid }).parse(req.query);
  const url = await signAcademicFileForInstitute({ token: req.instituteAuth!.accessToken, instituteId: params.instituteId, fileId: params.fileId, parentType: query.type, parentId: query.id });
  res.status(200).json({ data: url });
});

export const studentAcademicFilesRouter = Router({ mergeParams: true });
studentAcademicFilesRouter.get('/institutes/:instituteId/academic-files/:fileId/download', requireStudentAuth, requireStudentAcademicContext, async (req, res) => {
  const params = z.object({ instituteId: uuid, fileId: uuid }).parse(req.params);
  const query = z.object({ type: parent.shape.type, id: uuid }).parse(req.query);
  if (!await studentRecordOwnsFile(params.instituteId, req.studentInstituteContext!.studentId, params.fileId, query.type, query.id)) {
    throw new AppError(404, 'ACADEMIC_FILE_NOT_FOUND', 'Academic file was not found in the authorized record');
  }
  res.status(200).json({ data: await signAvailableFile(params.instituteId, params.fileId) });
});
