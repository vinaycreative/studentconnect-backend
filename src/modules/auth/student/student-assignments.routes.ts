import express, { Router } from 'express';
import { z } from 'zod';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext, requireStudentActiveSubscription } from '../../../middleware/student-institute-context.middleware.js';
import { mapAcademicPgError } from '../../academic/academic.helper.js';
import { getAvailableAcademicFileSummary, uploadAcademicFile } from '../../academic/files/academic-files.service.js';
import { studentLocalDateAt } from './student-academic.helpers.js';

const uuid = z.uuid();
const attachmentSchema = z.object({ file_id: uuid, name: z.string().trim().min(1).max(200) }).strict();
const querySchema = z.object({
  course_id: uuid.optional(), subject_id: uuid.optional(), batch_id: uuid.optional(),
  submission_status: z.enum(['not_submitted', 'submitted', 'returned', 'evaluated', 'late']).optional(),
  from_date: z.iso.date().optional(), to_date: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
}).refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, { message: 'to_date must be on or after from_date' });
const submissionBodySchema = z.object({
  enrollment_id: uuid, submission_text: z.string().trim().max(20000).nullable().optional(),
  attachments: z.array(attachmentSchema).max(20).default([]),
}).strict();
const fail = () => new AppError(500, 'STUDENT_ASSIGNMENT_LOOKUP_FAILED', 'Unable to load student assignments');

type Enrollment = { id: string; course_id: string; branch_id: string; status: string; admission_date: string; start_date: string | null };
type BatchMembership = { id: string; enrollment_id: string; batch_id: string; start_date: string; end_date: string | null };
type Assignment = { id: string; institute_id: string; subject_id: string | null; title: string; description: string | null; attachments: unknown; submission_mode: string; max_marks: number | null; due_at: string | null; status: string; published_at: string | null; created_by: string };
type Target = { assignment_id: string; batch_id: string | null; enrollment_id: string | null };
type Submission = { id: string; assignment_id: string; enrollment_id: string; batch_assignment_id: string | null; submission_text: string | null; attachments: unknown; submission_type: string; status: string; submitted_at: string; marks_obtained: number | null; feedback: string | null; evaluated_at: string | null };

export const createStudentAssignmentsRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const loadEligible = async (instituteId: string, studentId: string, filters: z.infer<typeof querySchema>) => {
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: enrollmentRows, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,timezone').eq('id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id,status,admission_date,start_date').eq('institute_id', instituteId).eq('student_id', studentId),
    ]);
    if (instituteError || enrollmentError || !institute) throw fail();
    const enrollments = (enrollmentRows ?? []) as Enrollment[];
    const enrollmentIds = enrollments.map((row) => row.id);
    const [{ data: batchRows, error: batchError }, { data: assignmentRows, error: assignmentError }] = await Promise.all([
      enrollmentIds.length ? db.from('student_batch_assignments').select('id,enrollment_id,batch_id,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds) : Promise.resolve({ data: [], error: null }),
      db.from('academic_assignments').select('id,institute_id,subject_id,title,description,attachments,submission_mode,max_marks,due_at,status,published_at,created_by')
        .eq('institute_id', instituteId).in('status', ['published', 'closed']).order('published_at', { ascending: false }).order('id'),
    ]);
    if (batchError || assignmentError) throw fail();
    const batches = (batchRows ?? []) as BatchMembership[];
    const assignments = (assignmentRows ?? []) as Assignment[];
    if (!assignments.length) return { institute, assignments: [], enrollments, batches, submissions: [] as Submission[] };
    const { data: targetRows, error: targetError } = await db.from('academic_assignment_targets').select('assignment_id,batch_id,enrollment_id')
      .eq('institute_id', instituteId).in('assignment_id', assignments.map((row) => row.id));
    if (targetError) throw fail();
    const targets = (targetRows ?? []) as Target[];
    const batchMembershipsFor = (enrollmentId: string, day: string) => batches.filter((row) => row.enrollment_id === enrollmentId && row.start_date <= day && (row.end_date === null || row.end_date >= day));
    const eligible = assignments.flatMap((assignment) => {
      const pubDate = assignment.published_at ? studentLocalDateAt(assignment.published_at, institute.timezone) : null;
      if (!pubDate) return [];
      const assignmentTargets = targets.filter((target) => target.assignment_id === assignment.id);
      const matchingEnrollments = enrollments.filter((enrollment) => assignmentTargets.some((target) =>
        target.enrollment_id === enrollment.id || (target.batch_id && batchMembershipsFor(enrollment.id, pubDate).some((membership) => membership.batch_id === target.batch_id))));
      const matchingEnrollmentIds = new Set(matchingEnrollments.map((row) => row.id));
      const matchingBatches = batches.filter((membership) => matchingEnrollmentIds.has(membership.enrollment_id)
        && batchMembershipsFor(membership.enrollment_id, pubDate).some((effective) => effective.id === membership.id)
        && assignmentTargets.some((target) => target.batch_id === membership.batch_id));
      const courseIds = new Set(matchingEnrollments.map((row) => row.course_id));
      if (filters.course_id && !courseIds.has(filters.course_id)) return [];
      if (filters.subject_id && assignment.subject_id !== filters.subject_id) return [];
      if (filters.batch_id && !matchingBatches.some((row) => row.batch_id === filters.batch_id)) return [];
      const dueDate = assignment.due_at ? studentLocalDateAt(assignment.due_at, institute.timezone) : null;
      if ((filters.from_date || filters.to_date) && (!dueDate || (filters.from_date && dueDate < filters.from_date) || (filters.to_date && dueDate > filters.to_date))) return [];
      return [{ assignment, targets: assignmentTargets, enrollments: matchingEnrollments, batches: matchingBatches }];
    });
    if (!eligible.length) return { institute, assignments: [], enrollments, batches, submissions: [] as Submission[] };
    const { data: submissionRows, error: submissionError } = await db.from('academic_student_assignment_submissions')
      .select('id,assignment_id,enrollment_id,batch_assignment_id,submission_text,attachments,submission_type,status,submitted_at,marks_obtained,feedback,evaluated_at')
      .eq('institute_id', instituteId).in('assignment_id', eligible.map((row) => row.assignment.id)).in('enrollment_id', enrollmentIds);
    if (submissionError) throw fail();
    const submissions = (submissionRows ?? []) as Submission[];
    const assignmentFiltered = eligible.filter((row) => {
      const own = submissions.filter((submission) => submission.assignment_id === row.assignment.id && row.enrollments.some((enrollment) => enrollment.id === submission.enrollment_id));
      if (!filters.submission_status) return true;
      if (filters.submission_status === 'not_submitted') return row.enrollments.some((enrollment) => !own.some((submission) => submission.enrollment_id === enrollment.id));
      if (filters.submission_status === 'late') return own.some((submission) => Boolean(row.assignment.due_at && submission.submitted_at > row.assignment.due_at));
      return own.some((submission) => submission.status === filters.submission_status);
    });
    return { institute, assignments: assignmentFiltered, enrollments, batches, submissions };
  };

  const project = async (instituteId: string, scope: Awaited<ReturnType<typeof loadEligible>>) => {
    const db = adminDb();
    if (!scope.assignments.length) return [];
    const assignmentIds = scope.assignments.map((row) => row.assignment.id);
    const batchIds = [...new Set(scope.assignments.flatMap((row) => row.batches.map((item) => item.batch_id)))];
    const courseIds = [...new Set(scope.assignments.flatMap((row) => row.enrollments.map((item) => item.course_id)))];
    const subjectIds = [...new Set(scope.assignments.flatMap((row) => row.assignment.subject_id ? [row.assignment.subject_id] : []))];
    const authorIds = [...new Set(scope.assignments.map((row) => row.assignment.created_by))];
    const [{ data: courses, error: courseError }, { data: batches, error: batchError }, { data: subjects, error: subjectError }, { data: authors, error: authorError }] = await Promise.all([
      courseIds.length ? db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: [], error: null }),
      batchIds.length ? db.from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: [], error: null }),
      subjectIds.length ? db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: [], error: null }),
      authorIds.length ? db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', authorIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (courseError || batchError || subjectError || authorError) throw fail();
    const facultyAssignments = batchIds.length ? await db.from('academic_professor_batch_assignments').select('id,batch_id,professor_id,subject_id,start_date,end_date,status')
      .eq('institute_id', instituteId).in('batch_id', batchIds).eq('status', 'active') : { data: [], error: null };
    if (facultyAssignments.error) throw fail();
    const professorIds = [...new Set((facultyAssignments.data ?? []).map((row) => row.professor_id))];
    const { data: professors, error: professorError } = professorIds.length ? await db.from('institute_professors').select('id,professor_code,member_id,status').eq('institute_id', instituteId).in('id', professorIds) : { data: [], error: null };
    if (professorError) throw fail();
    const memberIds = [...new Set((professors ?? []).map((row) => row.member_id))];
    const { data: facultyMembers, error: facultyError } = memberIds.length ? await db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', memberIds) : { data: [], error: null };
    if (facultyError) throw fail();
    const facultyMemberMap = new Map((facultyMembers ?? []).map((row) => [row.id, row]));
    const professorMap = new Map((professors ?? []).map((row) => [row.id, { id: row.id, code: row.professor_code, name: [facultyMemberMap.get(row.member_id)?.first_name, facultyMemberMap.get(row.member_id)?.last_name].filter(Boolean).join(' '), photo_url: facultyMemberMap.get(row.member_id)?.avatar_url ?? null }]));
    const courseMap = new Map((courses ?? []).map((row) => [row.id, row]));
    const batchMap = new Map((batches ?? []).map((row) => [row.id, row]));
    const subjectMap = new Map((subjects ?? []).map((row) => [row.id, row]));
    const authorMap = new Map((authors ?? []).map((row) => [row.id, { id: row.id, name: [row.first_name, row.last_name].filter(Boolean).join(' '), photo_url: row.avatar_url ?? null }]));
    const fileReferences = scope.assignments.flatMap((row) => Array.isArray(row.assignment.attachments) ? row.assignment.attachments.filter((item): item is { file_id: string; name: string } => Boolean(item && typeof item === 'object' && 'file_id' in item && 'name' in item && typeof item.file_id === 'string' && typeof item.name === 'string')) : []);
    const fileIds = [...new Set(fileReferences.map((item) => item.file_id))];
    const fileResults = await Promise.all(fileIds.map((fileId) => getAvailableAcademicFileSummary(instituteId, fileId)));
    const fileMap = new Map(fileIds.map((id, index) => [id, fileResults[index]]));
    const assignmentsById = new Map(scope.assignments.map((row) => [row.assignment.id, row]));
    return assignmentIds.map((id) => {
      const row = assignmentsById.get(id)!;
      const dueDate = row.assignment.due_at;
      const studentSubmissions = scope.submissions.filter((submission) => submission.assignment_id === id && row.enrollments.some((enrollment) => enrollment.id === submission.enrollment_id));
      const submissionStatuses = row.enrollments.map((enrollment) => {
        const submission = studentSubmissions.find((candidate) => candidate.enrollment_id === enrollment.id);
        return { enrollment_id: enrollment.id, status: submission ? submission.status : 'not_submitted', submitted_at: submission?.submitted_at ?? null, is_late: Boolean(submission && dueDate && submission.submitted_at > dueDate) };
      });
      const targetBatchIds = [...new Set(row.batches.map((item) => item.batch_id))];
      const pubDate = row.assignment.published_at ? studentLocalDateAt(row.assignment.published_at, scope.institute.timezone) : '';
      const faculty = (facultyAssignments.data ?? []).filter((item) => targetBatchIds.includes(item.batch_id)
        && item.start_date <= pubDate && (!item.end_date || item.end_date >= pubDate)
        && (!item.subject_id || item.subject_id === row.assignment.subject_id))
        .map((item) => professorMap.get(item.professor_id)).filter(Boolean);
      const attachments = fileReferences.filter((item) => row.assignment.attachments && Array.isArray(row.assignment.attachments) && row.assignment.attachments.some((record) => record && typeof record === 'object' && 'file_id' in record && record.file_id === item.file_id))
        .flatMap((item) => { const file = fileMap.get(item.file_id); return file ? [{ id: item.file_id, name: item.name, mime_type: file.mime_type, size_bytes: file.size_bytes }] : []; });
      return {
        id, title: row.assignment.title, description: row.assignment.description, status: row.assignment.status,
        published_at: row.assignment.published_at, due_at: row.assignment.due_at, max_marks: row.assignment.max_marks,
        submission_mode: row.assignment.submission_mode,
        courses: [...new Set(row.enrollments.map((enrollment) => enrollment.course_id))].map((courseId) => courseMap.get(courseId)).filter(Boolean),
        subject: row.assignment.subject_id ? subjectMap.get(row.assignment.subject_id) ?? null : null,
        batches: targetBatchIds.map((batchId) => batchMap.get(batchId)).filter(Boolean),
        faculty, author: authorMap.get(row.assignment.created_by) ?? null,
        attachments, submission_statuses: submissionStatuses,
        submission_status: submissionStatuses.length === 1 ? submissionStatuses[0]!.status : submissionStatuses.some((entry) => entry.status !== 'not_submitted') ? 'multiple' : 'not_submitted',
        submissions: studentSubmissions.map((submission) => ({
          id: submission.id, enrollment_id: submission.enrollment_id, status: submission.status, submitted_at: submission.submitted_at,
          is_late: Boolean(dueDate && submission.submitted_at > dueDate), marks_obtained: submission.marks_obtained,
          feedback: submission.feedback, evaluated_at: submission.evaluated_at,
        })),
      };
    });
  };

  router.get('/institutes/:instituteId/academic-assignments', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const filters = querySchema.parse(req.query);
    const scope = await loadEligible(instituteId, req.studentInstituteContext!.studentId, filters);
    const projected = await project(instituteId, scope);
    res.json({ data: { assignments: projected.slice(filters.offset, filters.offset + filters.limit) }, pagination: { total: projected.length, limit: filters.limit, offset: filters.offset } });
  });

  router.get('/institutes/:instituteId/academic-assignments/:assignmentId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const assignmentId = uuid.parse(req.params.assignmentId);
    const scope = await loadEligible(instituteId, req.studentInstituteContext!.studentId, querySchema.parse({}));
    scope.assignments = scope.assignments.filter((row) => row.assignment.id === assignmentId);
    if (!scope.assignments.length) throw new AppError(404, 'STUDENT_ASSIGNMENT_NOT_FOUND', 'Academic assignment not found');
    const [assignment] = await project(instituteId, scope);
    res.json({ data: { assignment } });
  });

  router.get('/institutes/:instituteId/academic-assignments/:assignmentId/submissions', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const assignmentId = uuid.parse(req.params.assignmentId);
    const scope = await loadEligible(instituteId, req.studentInstituteContext!.studentId, querySchema.parse({}));
    scope.assignments = scope.assignments.filter((row) => row.assignment.id === assignmentId);
    if (!scope.assignments.length) throw new AppError(404, 'STUDENT_ASSIGNMENT_NOT_FOUND', 'Academic assignment not found');
    const [assignment] = await project(instituteId, scope);
    res.json({ data: { submissions: assignment?.submissions ?? [] } });
  });

  router.get('/institutes/:instituteId/academic-assignments/:assignmentId/submissions/:submissionId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const assignmentId = uuid.parse(req.params.assignmentId); const submissionId = uuid.parse(req.params.submissionId);
    const studentId = req.studentInstituteContext!.studentId; const db = adminDb();
    const { data, error } = await db.from('academic_student_assignment_submissions').select('id,assignment_id,enrollment_id,batch_assignment_id,submission_text,attachments,submission_type,status,submitted_at,marks_obtained,feedback,evaluated_at')
      .eq('institute_id', instituteId).eq('assignment_id', assignmentId).eq('id', submissionId).maybeSingle();
    if (error) throw fail();
    if (!data) throw new AppError(404, 'STUDENT_SUBMISSION_NOT_FOUND', 'Assignment submission not found');
    const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').select('id').eq('institute_id', instituteId).eq('id', data.enrollment_id).eq('student_id', studentId).maybeSingle();
    if (enrollmentError) throw fail();
    if (!enrollment) throw new AppError(404, 'STUDENT_SUBMISSION_NOT_FOUND', 'Assignment submission not found');
    const due = await db.from('academic_assignments').select('due_at').eq('institute_id', instituteId).eq('id', assignmentId).maybeSingle();
    if (due.error) throw fail();
    res.json({ data: { submission: { ...data, is_late: Boolean(due.data?.due_at && data.submitted_at > due.data.due_at) } } });
  });

  router.post('/institutes/:instituteId/academic-assignments/:assignmentId/submissions', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const assignmentId = uuid.parse(req.params.assignmentId);
    const input = submissionBodySchema.parse(req.body ?? {}); const db = userDb(req.studentAuth!.accessToken);
    const { data, error } = await db.rpc('manage_academic_assignment_submission', {
      p_institute_id: instituteId, p_action: 'submit', p_assignment_id: assignmentId, p_enrollment_id: input.enrollment_id,
      p_payload: { submission_type: 'online', submission_text: input.submission_text ?? null, attachments: input.attachments },
    });
    if (error) mapAcademicPgError(error);
    res.status(201).json({ data });
  });

  router.put('/institutes/:instituteId/academic-assignments/:assignmentId/submission-files', requireStudentAcademicContext, requireStudentActiveSubscription,
    express.raw({ type: 'application/octet-stream', limit: 20 * 1024 * 1024 }), async (req, res) => {
      const instituteId = uuid.parse(req.params.instituteId); const assignmentId = uuid.parse(req.params.assignmentId);
      const enrollmentId = uuid.parse(req.query.enrollment_id); const db = adminDb();
      const { data: assignment, error } = await db.from('academic_assignments').select('id,status,submission_mode,published_at').eq('institute_id', instituteId).eq('id', assignmentId).maybeSingle();
      if (error) throw fail();
      if (!assignment || assignment.status !== 'published' || assignment.submission_mode === 'offline') throw new AppError(404, 'STUDENT_ASSIGNMENT_NOT_FOUND', 'Academic assignment not found');
      const studentId = req.studentInstituteContext!.studentId;
      const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').select('id,status').eq('institute_id', instituteId).eq('id', enrollmentId).eq('student_id', studentId).in('status', ['active', 'on_hold']).maybeSingle();
      if (enrollmentError) throw fail();
      if (!enrollment) throw new AppError(404, 'STUDENT_ENROLLMENT_NOT_FOUND', 'Enrollment not found');
      const { data: targets, error: targetError } = await db.from('academic_assignment_targets').select('batch_id,enrollment_id').eq('institute_id', instituteId).eq('assignment_id', assignmentId);
      if (targetError) throw fail();
      const [{ data: institute, error: instituteError }, { data: existingSubmission, error: submissionError }] = await Promise.all([
        db.from('institutes').select('timezone').eq('id', instituteId).single(),
        db.from('academic_student_assignment_submissions').select('status').eq('institute_id', instituteId).eq('assignment_id', assignmentId).eq('enrollment_id', enrollmentId).maybeSingle(),
      ]);
      if (instituteError || submissionError || !institute) throw fail();
      if (existingSubmission && existingSubmission.status !== 'returned') throw new AppError(409, 'SUBMISSION_LOCKED', 'A submitted or evaluated assignment cannot accept new files');
      const pubDate = studentLocalDateAt(assignment.published_at ?? new Date().toISOString(), institute.timezone);
      let eligible = (targets ?? []).some((target) => target.enrollment_id === enrollmentId);
      if (!eligible && (targets ?? []).some((target) => target.batch_id)) {
        const { data: memberships, error: membershipError } = await db.from('student_batch_assignments').select('batch_id,start_date,end_date').eq('institute_id', instituteId).eq('enrollment_id', enrollmentId).lte('start_date', pubDate).or(`end_date.is.null,end_date.gte.${pubDate}`);
        if (membershipError) throw fail();
        eligible = (targets ?? []).some((target) => target.batch_id && (memberships ?? []).some((membership) => membership.batch_id === target.batch_id));
      }
      if (!eligible) throw new AppError(404, 'STUDENT_ASSIGNMENT_NOT_FOUND', 'Academic assignment not found');
      if (!Buffer.isBuffer(req.body)) throw new AppError(415, 'FILE_BODY_REQUIRED', 'Upload the file as application/octet-stream');
      const fileName = req.header('x-file-name'); const fileMimeType = (req.header('x-file-mime-type') ?? '').trim().toLowerCase();
      if (!fileName || fileName.length > 200 || /[\\/\r\n\0]/.test(fileName)) throw new AppError(400, 'INVALID_FILE_NAME', 'A valid x-file-name header is required');
      const file = await uploadAcademicFile({ instituteId, studentId, filename: fileName.normalize('NFC'), mimeType: fileMimeType, bytes: req.body });
      res.status(201).json({ data: { file } });
    });

  return router;
};

export const studentAssignmentsRouter = createStudentAssignmentsRouter();
