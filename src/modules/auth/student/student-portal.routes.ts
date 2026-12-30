import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { requireStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';
import { subscriptionsService } from '../../platform/subscriptions/index.js';
import { studentAcademicRouter } from './student-academic.routes.js';
import { studentAttendanceRouter } from './student-attendance.routes.js';
import { studentFeesRouter } from './student-fees.routes.js';
import { studentMaterialsRouter } from './student-materials.routes.js';
import { studentAssignmentsRouter } from './student-assignments.routes.js';
import { studentExamsRouter } from './student-exams.routes.js';
import { studentCompetitiveAttemptRouter } from './student-exam-attempts.routes.js';
import { studentExamResultsRouter } from './student-exam-results.routes.js';
import { studentPerformanceRouter } from './student-performance.routes.js';
import { studentDashboardRouter } from './student-dashboard.routes.js';
import { studentPreferencesRouter } from '../../communication/settings/settings.routes.js';

const portalFeatureKeys = new Set(['student_portal.enabled', 'academic.enabled', 'fees.enabled', 'website.enabled']);
const fail = (code: string, message: string) => new AppError(500, code, message);
const brandingView = (value: unknown) => {
  const branding = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const allowed = ['logo_url', 'primary_color', 'secondary_color', 'accent_color'] as const;
  return Object.fromEntries(allowed.filter((key) => typeof branding[key] === 'string' || branding[key] === null).map((key) => [key, branding[key]]));
};
const localDate = (timezone: string) => {
  const values = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => values.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

export const createStudentPortalRouter = (): Router => {
  const router = Router();
  router.use(requireStudentAuth);
  router.use(studentPreferencesRouter);
  router.use(studentAcademicRouter);
  router.use(studentAttendanceRouter);
  router.use(studentFeesRouter);
  router.use(studentMaterialsRouter);
  router.use(studentAssignmentsRouter);
  router.use(studentExamsRouter);
  router.use(studentCompetitiveAttemptRouter);
  router.use(studentExamResultsRouter);
  router.use(studentPerformanceRouter);
  router.use(studentDashboardRouter);

  router.get('/institutes', async (req, res) => {
    const db = adminDb();
    const { data: profiles, error } = await db.from('students').select('id,institute_id,student_code,status').eq('auth_id', req.studentAuth!.authId).order('created_at', { ascending: true });
    if (error) throw fail('STUDENT_MEMBERSHIP_LOOKUP_FAILED', 'Unable to load institute memberships');
    const ids = [...new Set((profiles ?? []).map((row) => row.institute_id))];
    if (!ids.length) return res.json({ data: { institutes: [] } });
    const { data: institutes, error: instituteError } = await db.from('institutes').select('id,name,status,branding').in('id', ids);
    if (instituteError) throw fail('STUDENT_MEMBERSHIP_LOOKUP_FAILED', 'Unable to load institute memberships');
    const byId = new Map((institutes ?? []).map((institute) => [institute.id, institute]));
    const memberships = await Promise.all((profiles ?? []).map(async (profile) => {
      const institute = byId.get(profile.institute_id);
      let portalEligible = false;
      let accessMode: 'full' | 'read_only' | 'denied' = 'denied';
      let restrictionReason: 'INSTITUTE_SUBSCRIPTION_EXPIRED' | null = null;
      if (profile.status === 'active' && institute?.status === 'active') {
        try {
          const snapshot = await subscriptionsService.resolveEffectiveForInstitute(profile.institute_id);
          const resolvedMode = snapshot?.access_mode ?? (snapshot?.business_operations_enabled ? 'full' : 'denied');
          if (resolvedMode === 'full') {
            const portalEnabled = Boolean(snapshot?.entitlements.some((item) => item.feature_key === 'student_portal.enabled' && item.is_enabled));
            portalEligible = portalEnabled;
            accessMode = portalEnabled ? 'full' : 'denied';
          } else if (resolvedMode === 'read_only') {
            portalEligible = true;
            accessMode = 'read_only';
            restrictionReason = 'INSTITUTE_SUBSCRIPTION_EXPIRED';
          }
        } catch {
          portalEligible = false;
          accessMode = 'denied';
        }
      }
      const branding = brandingView(institute?.branding);
      return { institute_id: profile.institute_id, institute_name: institute?.name ?? null, logo_url: branding.logo_url ?? null, student_id: profile.id, student_code: profile.student_code, membership_status: profile.status, portal_access_eligible: portalEligible, access_mode: accessMode, restriction_reason: restrictionReason };
    }));
    res.json({ data: { institutes: memberships } });
  });

  router.get('/institutes/:instituteId/context', requireStudentInstituteContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const context = req.studentInstituteContext!; const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: student, error: studentError }, { data: enrollments, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,name,timezone,branding,status').eq('id', instituteId).single(),
      db.from('students').select('id,student_code,first_name,last_name,status,photo_url').eq('id', context.studentId).eq('institute_id', instituteId).single(),
      db.from('student_enrollments').select('id,course_id,branch_id,session_id,status,enrollment_code').eq('institute_id', instituteId).eq('student_id', context.studentId).in('status', ['active', 'on_hold']),
    ]);
    if (instituteError || studentError || enrollmentError || !institute || !student) throw fail('STUDENT_CONTEXT_LOOKUP_FAILED', 'Unable to load student institute context');
    const enrollmentRows = enrollments ?? []; const courseIds = [...new Set(enrollmentRows.map((row) => row.course_id))]; const branchIds = [...new Set(enrollmentRows.map((row) => row.branch_id))]; const enrollmentIds = enrollmentRows.map((row) => row.id);
    const [coursesResult, branchesResult, assignmentsResult, snapshot] = await Promise.all([
      courseIds.length ? db.from('academic_courses').select('id,code,name,status').eq('institute_id', instituteId).in('id', courseIds) : Promise.resolve({ data: [], error: null }),
      branchIds.length ? db.from('institute_branches').select('id,code,name,status').eq('institute_id', instituteId).in('id', branchIds) : Promise.resolve({ data: [], error: null }),
      enrollmentIds.length ? db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollmentIds) : Promise.resolve({ data: [], error: null }),
      subscriptionsService.resolveEffectiveForInstitute(instituteId),
    ]);
    if (coursesResult.error || branchesResult.error || assignmentsResult.error || !snapshot) throw fail('STUDENT_CONTEXT_LOOKUP_FAILED', 'Unable to load student institute context');
    const batchIds = [...new Set((assignmentsResult.data ?? []).map((row) => row.batch_id))];
    const batchesResult = batchIds.length ? await db.from('academic_batches').select('id,code,name,status').eq('institute_id', instituteId).in('id', batchIds) : { data: [], error: null };
    if (batchesResult.error) throw fail('STUDENT_CONTEXT_LOOKUP_FAILED', 'Unable to load student institute context');
    const courses = new Map((coursesResult.data ?? []).map((row) => [row.id, row])); const branches = new Map((branchesResult.data ?? []).map((row) => [row.id, row])); const batches = new Map((batchesResult.data ?? []).map((row) => [row.id, row]));
    const today = localDate(institute.timezone);
    const studentEnrollments = enrollmentRows.map((row) => {
      const assignments = (assignmentsResult.data ?? []).filter((assignment) => assignment.enrollment_id === row.id && assignment.start_date <= today && (assignment.end_date === null || assignment.end_date >= today)).map((assignment) => ({ assignment_id: assignment.id, roll_number: assignment.roll_number, batch: batches.get(assignment.batch_id) ?? null }));
      return { enrollment_id: row.id, enrollment_code: row.enrollment_code, status: row.status, course: courses.get(row.course_id) ?? null, branch: branches.get(row.branch_id) ?? null, batches: assignments };
    });
    const branding = brandingView(institute.branding);
    const entitlements = snapshot.entitlements.filter((item) => portalFeatureKeys.has(item.feature_key)).map((item) => ({ feature_key: item.feature_key, is_enabled: item.is_enabled, limit_value: item.limit_value, unlimited: item.unlimited }));
    const accessMode = context.accessMode ?? snapshot.access_mode ?? (snapshot.business_operations_enabled ? 'full' : 'denied');
    const restrictionReason = context.restrictionReason ?? (accessMode === 'read_only' ? 'INSTITUTE_SUBSCRIPTION_EXPIRED' : null);
    res.json({ data: { institute: { id: institute.id, name: institute.name, timezone: institute.timezone, branding }, student: { id: student.id, student_code: student.student_code, first_name: student.first_name, last_name: student.last_name, photo_url: student.photo_url }, enrollments: studentEnrollments, entitlements, access_mode: accessMode, restriction_reason: restrictionReason } });
  });

  router.get('/institutes/:instituteId/profile', requireStudentInstituteContext, async (req, res) => {
    const instituteId=z.uuid().parse(req.params.instituteId);const studentId=req.studentInstituteContext!.studentId;const db=adminDb();
    const [{data:student,error:studentError},{data:institute,error:instituteError},{data:enrollments,error:enrollmentError}]=await Promise.all([
      db.from('students').select('id,institute_id,student_code,first_name,last_name,photo_url,status,date_of_birth,gender,email,phone,address,city,state,postal_code,guardian_details,education_details').eq('id',studentId).eq('institute_id',instituteId).maybeSingle(),
      db.from('institutes').select('id,name,branding').eq('id',instituteId).maybeSingle(),
      db.from('student_enrollments').select('branch_id').eq('institute_id',instituteId).eq('student_id',studentId).in('status',['active','on_hold']),
    ]);
    if(studentError||instituteError||enrollmentError)throw fail('STUDENT_PROFILE_LOOKUP_FAILED','Unable to load student profile');
    if(!student||!institute)throw new AppError(404,'STUDENT_PROFILE_NOT_FOUND','Student profile not found');
    const branchIds=[...new Set((enrollments??[]).map(row=>row.branch_id))];
    const {data:branches,error:branchError}=branchIds.length?await db.from('institute_branches').select('id,code,name,status').eq('institute_id',instituteId).in('id',branchIds):{data:[],error:null};
    if(branchError)throw fail('STUDENT_PROFILE_LOOKUP_FAILED','Unable to load student profile');
    const branding=brandingView(institute.branding);
    res.status(200).json({data:{profile:{id:student.id,student_code:student.student_code,first_name:student.first_name,last_name:student.last_name,full_name:[student.first_name,student.last_name].filter(Boolean).join(' '),photo_url:student.photo_url,status:student.status,date_of_birth:student.date_of_birth,gender:student.gender,email:student.email,phone:student.phone,address:student.address,city:student.city,state:student.state,postal_code:student.postal_code,guardian_information:student.guardian_details,education_information:student.education_details},institute:{id:institute.id,name:institute.name,branding},branches:branches??[]}});
  });

  router.get('/institutes/:instituteId/id-card', requireStudentInstituteContext, async (req,res)=>{
    const instituteId=z.uuid().parse(req.params.instituteId);const studentId=req.studentInstituteContext!.studentId;const db=adminDb();
    const [{data:card,error:cardError},{data:student,error:studentError},{data:institute,error:instituteError}]=await Promise.all([
      db.from('student_id_cards').select('id,institute_id,student_id,card_token,source,status,issued_at').eq('institute_id',instituteId).eq('student_id',studentId).eq('status','active').maybeSingle(),
      db.from('students').select('id,student_code,first_name,last_name,photo_url').eq('institute_id',instituteId).eq('id',studentId).maybeSingle(),
      db.from('institutes').select('id,name,branding').eq('id',instituteId).maybeSingle(),
    ]);
    if(cardError||studentError||instituteError)throw fail('STUDENT_ID_CARD_LOOKUP_FAILED','Unable to load student ID card');
    if(!student||!institute)throw new AppError(404,'STUDENT_PROFILE_NOT_FOUND','Student profile not found');
    const branding=brandingView(institute.branding);
    res.status(200).json({data:{card:card?{id:card.id,card_token:card.card_token,source:card.source,status:card.status,issued_at:card.issued_at,barcode_format:'code128',barcode_value:card.card_token}:null,student:{id:student.id,student_code:student.student_code,name:[student.first_name,student.last_name].filter(Boolean).join(' '),photo_url:student.photo_url},institute:{id:institute.id,name:institute.name,branding}}});
  });
  return router;
};

export const studentPortalRouter = createStudentPortalRouter();
