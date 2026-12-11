import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/middleware/error.middleware.js';
import {
  assignCourseSubjectSchema,
  createCourseSchema,
  listCoursesQuerySchema,
  reorderCourseSubjectsSchema,
  setCourseBranchesSchema,
  setCourseBranchPricingSchema,
  updateCourseSchema,
} from '../src/modules/academic/courses/courses.schema.js';
import { createCoursesRouter } from '../src/modules/academic/courses/courses.routes.js';
import { createCoursesService } from '../src/modules/academic/courses/courses.service.js';
import {
  createSessionSchema,
  listSessionsQuerySchema,
  updateSessionSchema,
} from '../src/modules/academic/sessions/sessions.schema.js';
import { createSessionsRouter } from '../src/modules/academic/sessions/sessions.routes.js';
import { createSessionsService } from '../src/modules/academic/sessions/sessions.service.js';
import {
  createSubjectSchema,
  listSubjectsQuerySchema,
  updateSubjectSchema,
} from '../src/modules/academic/subjects/subjects.schema.js';
import { createSubjectsService } from '../src/modules/academic/subjects/subjects.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/institutes.routes.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
const COURSE_ID = randomUUID();
const BRANCH_ID = randomUUID();
const SUBJECT_ID = randomUUID();
const SUBJECT_ID_2 = randomUUID();

const makeContext = (overrides: Partial<InstituteContext> = {}): InstituteContext => ({
  instituteId: INSTITUTE_ID,
  instituteStatus: 'active',
  memberId: randomUUID(),
  branchAccessType: 'all',
  isOwner: true,
  ...overrides,
});

describe('Task 12 — academic structure unit tests', () => {
  describe('academic session schemas', () => {
    it('validates create, update, and list schemas', () => {
      expect(
        createSessionSchema.parse({
          name: '  Academic Year 2026-27 ',
          start_date: '2026-06-01',
          end_date: '2027-03-31',
        }),
      ).toEqual({
        name: 'Academic Year 2026-27',
        start_date: '2026-06-01',
        end_date: '2027-03-31',
      });

      // Same start and end date is valid
      expect(
        createSessionSchema.parse({
          name: 'Crash Course Batch',
          start_date: '2026-06-01',
          end_date: '2026-06-01',
        }).end_date,
      ).toBe('2026-06-01');

      // end_date < start_date rejected
      expect(() =>
        createSessionSchema.parse({
          name: 'Invalid Range',
          start_date: '2026-06-02',
          end_date: '2026-06-01',
        }),
      ).toThrow();

      // Invalid calendar date rejected
      expect(() =>
        createSessionSchema.parse({
          name: 'Bad Date',
          start_date: '2026-02-30',
          end_date: '2026-03-01',
        }),
      ).toThrow();

      // Protected / extra fields rejected
      expect(() =>
        createSessionSchema.parse({
          name: 'No Status',
          start_date: '2026-06-01',
          end_date: '2026-07-01',
          status: 'active',
        }),
      ).toThrow();

      expect(() => updateSessionSchema.parse({})).toThrow();
      expect(() =>
        updateSessionSchema.parse({ start_date: '2026-08-01', end_date: '2026-07-01' }),
      ).toThrow();

      const q = listSessionsQuerySchema.parse({
        search: '  2026  ',
        status: 'active',
        include_archived: 'true',
        limit: '25',
        offset: '10',
      });
      expect(q).toEqual({
        search: '2026',
        status: 'active',
        include_archived: true,
        limit: 25,
        offset: 10,
      });

      expect(() =>
        listSessionsQuerySchema.parse({
          start_date_from: '2026-05-10',
          start_date_to: '2026-05-01',
        }),
      ).toThrow();
    });
  });

  describe('subject schemas', () => {
    it('validates create, update, and list subject schemas', () => {
      expect(
        createSubjectSchema.parse({
          name: '  Physics  ',
          description: '  Mechanics & Optics ',
        }),
      ).toEqual({
        name: 'Physics',
        description: 'Mechanics & Optics',
      });

      expect(() =>
        createSubjectSchema.parse({
          name: 'Physics',
          code: 'SUB-CUSTOM',
        }),
      ).toThrow();

      expect(updateSubjectSchema.parse({ description: null })).toEqual({ description: null });
      expect(() => updateSubjectSchema.parse({})).toThrow();

      const q = listSubjectsQuerySchema.parse({
        course_id: COURSE_ID,
        include_archived: 'false',
      });
      expect(q.course_id).toBe(COURSE_ID);
      expect(q.include_archived).toBe(false);
    });
  });

  describe('course, branch pricing, and course-subject schemas', () => {
    it('validates duration pairs, nonnegative fees, duplicate prevention, and defaults', () => {
      const created = createCourseSchema.parse({
        name: '  JEE Advanced 2-Year  ',
        base_fee: 45000,
        duration_value: 24,
        duration_unit: 'months',
        branches: [{ branch_id: BRANCH_ID, fee_override: 0 }],
        subjects: [{ subject_id: SUBJECT_ID }],
      });
      expect(created.name).toBe('JEE Advanced 2-Year');
      expect(created.branch_availability_type).toBe('all');
      expect(created.branches?.[0]?.fee_override).toBe(0);
      expect(created.subjects?.[0]?.sort_order).toBe(0);

      // Base fee 0 is valid
      expect(
        createCourseSchema.parse({
          name: 'Free Foundation Workshop',
          base_fee: '0',
        }).base_fee,
      ).toBe(0);

      // Empty string, negative fee, >2 decimals rejected
      expect(() => createCourseSchema.parse({ name: 'X', base_fee: '' })).toThrow();
      expect(() => createCourseSchema.parse({ name: 'X', base_fee: -10 })).toThrow();
      expect(() => createCourseSchema.parse({ name: 'X', base_fee: 10.123 })).toThrow();

      // Duration value & unit must be paired
      expect(() =>
        createCourseSchema.parse({ name: 'X', base_fee: 100, duration_value: 6 }),
      ).toThrow();
      expect(() =>
        createCourseSchema.parse({ name: 'X', base_fee: 100, duration_unit: 'months' }),
      ).toThrow();
      expect(() =>
        createCourseSchema.parse({
          name: 'X',
          base_fee: 100,
          duration_value: 0,
          duration_unit: 'months',
        }),
      ).toThrow();

      // Update duration clearing requires both null
      expect(
        updateCourseSchema.parse({ duration_value: null, duration_unit: null }),
      ).toEqual({ duration_value: null, duration_unit: null });
      expect(() => updateCourseSchema.parse({ duration_value: 12 })).toThrow();

      // Duplicate branch_id / subject_id rejected
      expect(() =>
        setCourseBranchesSchema.parse({
          branch_availability_type: 'selected',
          branches: [{ branch_id: BRANCH_ID }, { branch_id: BRANCH_ID }],
        }),
      ).toThrow();
      expect(setCourseBranchPricingSchema.parse({ fee_override: null })).toEqual({
        fee_override: null,
      });
      expect(setCourseBranchPricingSchema.parse({ fee_override: 0 })).toEqual({
        fee_override: 0,
      });
      expect(() => setCourseBranchPricingSchema.parse({ fee_override: -1 })).toThrow();

      expect(assignCourseSubjectSchema.parse({ subject_id: SUBJECT_ID })).toEqual({
        subject_id: SUBJECT_ID,
        sort_order: 0,
      });
      expect(() =>
        reorderCourseSubjectsSchema.parse({
          subjects: [
            { subject_id: SUBJECT_ID, sort_order: 0 },
            { subject_id: SUBJECT_ID, sort_order: 1 },
          ],
        }),
      ).toThrow();
      expect(
        reorderCourseSubjectsSchema.parse({
          subjects: [
            { subject_id: SUBJECT_ID, sort_order: 1 },
            { subject_id: SUBJECT_ID_2, sort_order: 0 },
          ],
        }).subjects,
      ).toHaveLength(2);
      expect(listCoursesQuerySchema.parse({ branch_id: BRANCH_ID }).branch_id).toBe(BRANCH_ID);
    });
  });

  describe('service & route authorization guards', () => {
    it('enforces active institute and all-branch access for institute-wide mutations', async () => {
      const sessionsSvc = createSessionsService();
      const subjectsSvc = createSubjectsService();
      const coursesSvc = createCoursesService();

      const pendingCtx = makeContext({ instituteStatus: 'pending' });
      const selectedCtx = makeContext({ isOwner: false, branchAccessType: 'selected' });

      await expect(
        sessionsSvc.createSession('tok', pendingCtx, {
          name: '2026',
          start_date: '2026-01-01',
          end_date: '2026-12-31',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        sessionsSvc.createSession('tok', selectedCtx, {
          name: '2026',
          start_date: '2026-01-01',
          end_date: '2026-12-31',
        }),
      ).rejects.toMatchObject({ status: 403, code: 'BRANCH_ACCESS_DENIED' });

      await expect(
        subjectsSvc.createSubject('tok', selectedCtx, { name: 'Chemistry' }),
      ).rejects.toMatchObject({ status: 403, code: 'BRANCH_ACCESS_DENIED' });

      await expect(
        coursesSvc.createCourse('tok', selectedCtx, {
          name: 'NEET',
          base_fee: 1000,
          branch_availability_type: 'all',
        }),
      ).rejects.toMatchObject({ status: 403, code: 'BRANCH_ACCESS_DENIED' });

      await expect(
        coursesSvc.setCourseBranches('tok', selectedCtx, COURSE_ID, {
          branch_availability_type: 'selected',
          branches: [{ branch_id: BRANCH_ID }],
        }),
      ).rejects.toMatchObject({ status: 403, code: 'BRANCH_ACCESS_DENIED' });

      await expect(
        coursesSvc.assignCourseSubject('tok', selectedCtx, COURSE_ID, {
          subject_id: SUBJECT_ID,
          sort_order: 0,
        }),
      ).rejects.toMatchObject({ status: 403, code: 'BRANCH_ACCESS_DENIED' });
    });

    it('rejects requests when academic.enabled entitlement middleware denies access', async () => {
      const app = createApp({
        institutesRouter: createInstitutesRouter({
          academicSessionsRouter: createSessionsRouter({
            authMiddleware: (req, _res, next) => {
              req.instituteAuth = {
                authId: randomUUID(),
                sessionId: randomUUID(),
                accessToken: 'tok',
              };
              next();
            },
            contextMiddleware: (req, _res, next) => {
              req.instituteContext = makeContext();
              next();
            },
            subscriptionMiddleware: (_req, _res, next) => next(),
            featureMiddleware: (_req, _res, next) => {
              next(new AppError(403, 'ENTITLEMENT_DISABLED', 'Entitlement disabled'));
            },
          }),
          coursesRouter: createCoursesRouter({
            authMiddleware: (req, _res, next) => {
              req.instituteAuth = {
                authId: randomUUID(),
                sessionId: randomUUID(),
                accessToken: 'tok',
              };
              next();
            },
            contextMiddleware: (req, _res, next) => {
              req.instituteContext = makeContext();
              next();
            },
            subscriptionMiddleware: (_req, _res, next) => next(),
            featureMiddleware: (_req, _res, next) => {
              next(new AppError(403, 'ENTITLEMENT_DISABLED', 'Entitlement disabled'));
            },
          }),
        }),
      });

      const sessRes = await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/academic-sessions`)
        .send({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31' })
        .expect(403);
      expect(sessRes.body.error.code).toBe('ENTITLEMENT_DISABLED');

      const courseRes = await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/courses`)
        .send({ name: 'Course A', base_fee: 100 })
        .expect(403);
      expect(courseRes.body.error.code).toBe('ENTITLEMENT_DISABLED');
    });
  });
});
