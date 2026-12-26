import { type Request, type RequestHandler, type Response, Router } from 'express';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../middleware/institute-rbac.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { requireActiveSubscription } from '../../middleware/subscription.middleware.js';
import { createAuthService, type SendActivationFn } from '../auth/institute/index.js';
import {
  type SubscriptionsService,
  subscriptionsService,
} from '../platform/subscriptions/index.js';
import {
  createBatchesRouter,
  createBatchScopedProfessorRouter,
  createClassroomsRouter,
  createCoursesRouter,
  createAcademicAttendanceRouter,
  createHolidaysRouter,
  createMaterialsRouter,
  createAssignmentsRouter,
  createExaminationsRouter,
  createExamConfigurationRouter,
  createExamRankingsRouter,
  createStudentAchievementsRouter,
  createExamResultsRouter,
  createAcademicReportingRouter,
  createProfessorAssignmentsRouter,
  createProfessorScopedAcademicRouter,
  createProfessorSubjectsRouter,
  createSessionsRouter,
  createSubjectsRouter,
} from '../academic/index.js';
import { createBranchesRouter } from './branches/index.js';
import { createInstituteAttendanceRouter } from './attendance/index.js';
import { createEmployeesRouter } from './employees/index.js';
import { createInstitutesController } from './institutes.controller.js';
import { instituteIdParamsSchema } from './institutes.schema.js';
import {
  createInstitutesService,
  type InstitutesService,
  type InstitutesServiceOptions,
} from './institutes.service.js';
import {
  createInstituteMembersRouter,
  createMembersService,
  createPublicInvitationsRouter,
  type MembersService,
  type SendMemberInvitationFn,
} from './members/index.js';
import { createInstituteRbacRouter } from './rbac/index.js';
import { createProfessorsRouter } from './professors/index.js';
import { createAdmissionDraftsRouter, createAdmissionsRouter, createAdjustmentsRouter, createBatchAllocationsRouter, createCollectionsRouter, createEnquiriesRouter, createFeesRouter, createStudentIdCardsRouter, createStudentsRouter, type StudentPortalAccessService } from '../students/index.js';
import { createExpensesRouter } from '../finance/index.js';
import { createLecturesRouter, createTimetablesRouter } from '../academic/timetables/index.js';
import { websitesRouter } from '../websites/websites.routes.js';
import { createMemberNotificationsRouter } from '../communication/notifications/member-notifications.routes.js';
import { communicationRouter } from '../communication/settings/settings.routes.js';
import { announcementsRouter } from '../communication/announcements/announcements.routes.js';
import { instituteProvidersRouter } from '../communication/providers/institute-providers.routes.js';
import { instituteSendersRouter } from '../communication/senders/institute-senders.routes.js';
import { instituteTemplatesRouter } from '../communication/templates/institute-templates.routes.js';
import { communicationRequestsRouter } from '../communication/requests/requests.routes.js';
import { instituteCommunicationAccountingRouter } from '../communication/accounting/accounting.routes.js';
import { instituteCommunicationPricingRouter } from '../communication/pricing/pricing.routes.js';
import { deliveriesRouter } from '../communication/deliveries/deliveries.routes.js';
import { instituteCommunicationCreditPurchasesRouter } from '../communication/credits/credit-purchases.routes.js';

export interface InstitutesRouterOptions extends InstitutesServiceOptions {
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  updatePermissionMiddleware?: RequestHandler;
  usagePermissionMiddleware?: RequestHandler;
  rbacRouter?: Router;
  branchesRouter?: Router;
  membersRouter?: Router;
  employeesRouter?: Router;
  professorsRouter?: Router;
  academicSessionsRouter?: Router;
  coursesRouter?: Router;
  subjectsRouter?: Router;
  batchesRouter?: Router;
  classroomsRouter?: Router;
  holidaysRouter?: Router;
  materialsRouter?: Router;
  assignmentsRouter?: Router;
  examinationsRouter?: Router;
  examResultsRouter?: Router;
  academicReportingRouter?: Router;
  academicAttendanceRouter?: Router;
  instituteAttendanceRouter?: Router;
  professorAssignmentsRouter?: Router;
  professorSubjectsRouter?: Router;
  timetablesRouter?: Router;
  lecturesRouter?: Router;
  enquiriesRouter?: Router;
  studentsRouter?: Router;
  studentPortalAccessService?: StudentPortalAccessService;
  studentIdCardsRouter?: Router;
  admissionsRouter?: Router;
  admissionDraftsRouter?: Router;
  professorScopedAcademicRouter?: Router;
  batchScopedProfessorRouter?: Router;
  publicInvitationsRouter?: Router;
  service?: InstitutesService;
  membersService?: MembersService;
  subscriptions?: SubscriptionsService;
  sendActivation?: SendActivationFn;
  activationResendCooldownSeconds?: number;
  sendMemberInvitation?: SendMemberInvitationFn;
  invitationResendCooldownSeconds?: number;
  rateLimitEnabled?: boolean;
}

export const createInstitutesRouter = (options: InstitutesRouterOptions = {}): Router => {
  const router = Router();
  router.use('/:instituteId/website', websitesRouter);
  router.use('/:instituteId', communicationRouter);
  router.use('/:instituteId', announcementsRouter);
  router.use('/:instituteId', instituteProvidersRouter);
  router.use('/:instituteId', instituteSendersRouter);
  router.use('/:instituteId', instituteTemplatesRouter);
  router.use('/:instituteId', communicationRequestsRouter);
  router.use('/:instituteId', instituteCommunicationAccountingRouter);
  router.use('/:instituteId', instituteCommunicationCreditPurchasesRouter);
  router.use('/:instituteId', instituteCommunicationPricingRouter);
  router.use('/:instituteId', deliveriesRouter);
  const authService =
    options.auth ??
    (options.sendActivation !== undefined || options.activationResendCooldownSeconds !== undefined
      ? createAuthService({
          sendActivation: options.sendActivation,
          activationResendCooldownSeconds: options.activationResendCooldownSeconds,
        })
      : undefined);

  const memberSvc =
    options.membersService ??
    (authService !== undefined ||
    options.sendMemberInvitation !== undefined ||
    options.invitationResendCooldownSeconds !== undefined
      ? createMembersService({
          auth: authService,
          sendMemberInvitation: options.sendMemberInvitation,
          invitationResendCooldownSeconds: options.invitationResendCooldownSeconds,
        })
      : undefined);

  const service =
    options.service ??
    createInstitutesService({
      auth: authService,
      members: memberSvc,
      canCreateAdditionalWorkspace: options.canCreateAdditionalWorkspace,
    });

  const subs = options.subscriptions ?? subscriptionsService;
  const controller = createInstitutesController(service);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const updatePermission =
    options.updatePermissionMiddleware ?? requireInstitutePermission('institute.update');
  const usagePermission =
    options.usagePermissionMiddleware ??
    requireAnyInstitutePermission(
      'institute.read',
      'institute.update',
      'branches.manage',
      'members.manage',
      'employees.manage',
      'roles.manage',
    );

  const publicWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  const resendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    enabled: options.rateLimitEnabled,
  });

  // Public registration & email activation (Task 03 §1-2)
  router.post('/register', publicWriteLimiter, controller.register);
  router.post('/activate', publicWriteLimiter, controller.activate);
  router.post('/resend-activation', resendLimiter, controller.resendActivation);

  // Public / authenticated member invitation inspection & acceptance (Task 10)
  const publicInvitesRouter =
    options.publicInvitationsRouter ??
    createPublicInvitationsRouter({
      service: memberSvc,
      authMiddleware: auth,
      rateLimitEnabled: options.rateLimitEnabled,
    });
  router.use('/invitations', publicInvitesRouter);

  // Post-activation onboarding status & lightweight setup (Task 03 §3)
  router.get('/onboarding/status', auth, controller.getOnboardingStatus);
  router.post('/:instituteId/setup', auth, instituteContext, controller.completeSetup);

  // Institute-scoped effective entitlements & usage (resolved via primary owner)
  router.get(
    '/:instituteId/entitlements',
    auth,
    instituteContext,
    async (req: Request, res: Response): Promise<void> => {
      if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      const { instituteId } = instituteIdParamsSchema.parse(req.params);
      const data = await subs.getInstituteEntitlements(req.instituteAuth.accessToken, instituteId);
      res.status(200).json({ data });
    },
  );
  router.get(
    '/:instituteId/usage',
    auth,
    instituteContext,
    usagePermission,
    async (req: Request, res: Response): Promise<void> => {
      if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      const { instituteId } = instituteIdParamsSchema.parse(req.params);
      const data = await subs.getInstituteUsage(req.instituteAuth.accessToken, instituteId);
      res.status(200).json({ data });
    },
  );

  // Institute RBAC & Branch Authorization (Task 08)
  const rbacRouter =
    options.rbacRouter ??
    createInstituteRbacRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId', rbacRouter);

  // Branch Management (Task 09)
  const branchesRouter =
    options.branchesRouter ??
    createBranchesRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/branches', branchesRouter);

  // Member Management & Invitations (Task 10)
  router.use('/:instituteId', createMemberNotificationsRouter({ authMiddleware: auth, contextMiddleware: instituteContext }));
  const membersRouter =
    options.membersRouter ??
    createInstituteMembersRouter({
      service: memberSvc,
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId', membersRouter);

  // Employee & Professor Management (Task 11)
  const employeesRouter =
    options.employeesRouter ??
    createEmployeesRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/employees', employeesRouter);

  const professorsRouter =
    options.professorsRouter ??
    createProfessorsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/professors', professorsRouter);

  const professorScopedAcademicRouter =
    options.professorScopedAcademicRouter ??
    createProfessorScopedAcademicRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/professors', professorScopedAcademicRouter);

  // Academic Sessions, Courses and Subjects (Task 12)
  const academicSessionsRouter =
    options.academicSessionsRouter ??
    createSessionsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/academic-sessions', academicSessionsRouter);

  const coursesRouter =
    options.coursesRouter ??
    createCoursesRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/courses', coursesRouter);

  const subjectsRouter =
    options.subjectsRouter ??
    createSubjectsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/subjects', subjectsRouter);

  // Batch & Classroom Management (Task 13)
  const batchesRouter =
    options.batchesRouter ??
    createBatchesRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/batches', batchesRouter);

  const batchScopedProfessorRouter =
    options.batchScopedProfessorRouter ??
    createBatchScopedProfessorRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/batches', batchScopedProfessorRouter);

  const classroomsRouter =
    options.classroomsRouter ??
    createClassroomsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/classrooms', classroomsRouter);

  // Professor Subject Expertise & Batch Teaching Assignments (Task 14)
  const professorSubjectsRouter =
    options.professorSubjectsRouter ??
    createProfessorSubjectsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/professor-subjects', professorSubjectsRouter);

  const professorAssignmentsRouter =
    options.professorAssignmentsRouter ??
    createProfessorAssignmentsRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/professor-assignments', professorAssignmentsRouter);

  // Academic Timetables & Lectures (BE-01)
  const timetablesRouter = options.timetablesRouter ?? createTimetablesRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId/timetables', timetablesRouter);
  const lecturesRouter = options.lecturesRouter ?? createLecturesRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId/lectures', lecturesRouter);

  // Lecture attendance uses the existing academic attendance session model (BE-05).
  const academicAttendanceRouter = options.academicAttendanceRouter ?? createAcademicAttendanceRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId', academicAttendanceRouter);

  // Academic Holidays (BE-02)
  const holidaysRouter = options.holidaysRouter ?? createHolidaysRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId/holidays', holidaysRouter);

  // Academic Materials & Resources (BE-09)
  const materialsRouter = options.materialsRouter ?? createMaterialsRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId', materialsRouter);

  // Academic Assignments & Submissions (BE-10)
  const assignmentsRouter = options.assignmentsRouter ?? createAssignmentsRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId', assignmentsRouter);

  // Examinations & Exam Scheduling (BE-11)
  const examinationsRouter = options.examinationsRouter ?? createExaminationsRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId', examinationsRouter);
  router.use('/:instituteId', createExamConfigurationRouter());
  router.use('/:instituteId', createExamRankingsRouter());
  router.use('/:instituteId', createStudentAchievementsRouter());

  // Student Examination Results, Marks Entry, Publication & Corrections (BE-12)
  const examResultsRouter = options.examResultsRouter ?? createExamResultsRouter({
    authMiddleware: auth, contextMiddleware: instituteContext, subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId', examResultsRouter);

  // Academic Performance & Reporting (BE-13)
  const academicReportingRouter = options.academicReportingRouter ?? createAcademicReportingRouter({
    authMiddleware: auth, contextMiddleware: instituteContext,
  });
  router.use('/:instituteId', academicReportingRouter);

  // Student Enquiries & Follow-ups (Milestone 02 / BE-01)
  const enquiriesRouter =
    options.enquiriesRouter ??
    createEnquiriesRouter({
      authMiddleware: auth,
      contextMiddleware: instituteContext,
      subscriptionMiddleware: activeSubscription,
    });
  router.use('/:instituteId/enquiries', enquiriesRouter);

  const studentsRouter = options.studentsRouter ?? createStudentsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
    portalAccessService: options.studentPortalAccessService,
  });
  router.use('/:instituteId/students', studentsRouter);

  router.use('/:instituteId', options.studentIdCardsRouter ?? createStudentIdCardsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));

  router.use('/:instituteId/attendance', options.instituteAttendanceRouter ?? createInstituteAttendanceRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));

  const admissionsRouter = options.admissionsRouter ?? createAdmissionsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId/admissions', admissionsRouter);
  router.use('/:instituteId/enrollments', admissionsRouter);
  const admissionDraftsRouter = options.admissionDraftsRouter ?? createAdmissionDraftsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  });
  router.use('/:instituteId/admission-drafts', admissionDraftsRouter);
  router.use('/:instituteId/fee-agreements', createFeesRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));
  router.use('/:instituteId', createCollectionsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));
  router.use('/:instituteId', createAdjustmentsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));
  router.use('/:instituteId/expenses', createExpensesRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));
  router.use('/:instituteId/batches', createBatchAllocationsRouter({
    authMiddleware: auth,
    contextMiddleware: instituteContext,
    subscriptionMiddleware: activeSubscription,
  }));

  // Accessible workspaces & entitlement-gated additional institute creation (Task 03 §5)
  router.post('/', auth, publicWriteLimiter, controller.createAdditional);
  router.get('/', auth, controller.list);
  router.get('/:instituteId', auth, instituteContext, controller.getById);
  router.patch(
    '/:instituteId',
    auth,
    instituteContext,
    activeSubscription,
    updatePermission,
    controller.updateById,
  );

  return router;
};

export const institutesRouter = createInstitutesRouter();
