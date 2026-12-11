import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/middleware/error.middleware.js';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  createBatchScopedProfessorRouter,
  createProfessorAssignmentsRouter,
  createProfessorScopedAcademicRouter,
  createProfessorSubjectsRouter,
} from '../src/modules/academic/professor-assignments/professor-assignments.routes.js';
import {
  assignProfessorSubjectSchema,
  completeProfessorBatchAssignmentSchema,
  createProfessorBatchAssignmentSchema,
  listProfessorAssignmentsQuerySchema,
  listProfessorSubjectsQuerySchema,
  updateProfessorBatchAssignmentSchema,
} from '../src/modules/academic/professor-assignments/professor-assignments.schema.js';
import { createProfessorAssignmentsService } from '../src/modules/academic/professor-assignments/professor-assignments.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/institutes.routes.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
const PROFESSOR_ID = randomUUID();
const BATCH_ID = randomUUID();
const SUBJECT_ID = randomUUID();
const ASSIGNMENT_ID = randomUUID();

const makeContext = (overrides: Partial<InstituteContext> = {}): InstituteContext => ({
  instituteId: INSTITUTE_ID,
  instituteStatus: 'active',
  memberId: randomUUID(),
  branchAccessType: 'all',
  isOwner: true,
  ...overrides,
});

describe('Task 14 — professor academic assignments unit tests', () => {
  describe('schemas', () => {
    it('validates professor subject expertise schemas', () => {
      expect(assignProfessorSubjectSchema.parse({ subject_id: SUBJECT_ID })).toEqual({
        subject_id: SUBJECT_ID,
      });

      expect(() =>
        assignProfessorSubjectSchema.parse({ subject_id: 'bad-id' }),
      ).toThrow();
      expect(() =>
        assignProfessorSubjectSchema.parse({ subject_id: SUBJECT_ID, extra: 1 }),
      ).toThrow();

      expect(listProfessorSubjectsQuerySchema.parse({})).toEqual({
        limit: 50,
        offset: 0,
      });
      expect(
        listProfessorSubjectsQuerySchema.parse({
          professor_id: PROFESSOR_ID,
          subject_id: SUBJECT_ID,
          limit: '10',
          offset: '5',
        }),
      ).toEqual({
        professor_id: PROFESSOR_ID,
        subject_id: SUBJECT_ID,
        limit: 10,
        offset: 5,
      });
    });

    it('validates professor batch assignment create, update, complete, and list schemas', () => {
      const created = createProfessorBatchAssignmentSchema.parse({
        professor_id: PROFESSOR_ID,
        batch_id: BATCH_ID,
        subject_id: SUBJECT_ID,
        start_date: '2026-06-01',
        end_date: '2026-12-31',
      });
      expect(created).toEqual({
        professor_id: PROFESSOR_ID,
        batch_id: BATCH_ID,
        subject_id: SUBJECT_ID,
        start_date: '2026-06-01',
        end_date: '2026-12-31',
        status: 'active',
      });

      const nullableSubject = createProfessorBatchAssignmentSchema.parse({
        professor_id: PROFESSOR_ID,
        batch_id: BATCH_ID,
        subject_id: null,
        start_date: '2026-06-01',
        status: 'inactive',
      });
      expect(nullableSubject.subject_id).toBeNull();
      expect(nullableSubject.status).toBe('inactive');

      // Date validation
      expect(() =>
        createProfessorBatchAssignmentSchema.parse({
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-06-15',
          end_date: '2026-06-01',
        }),
      ).toThrow();
      expect(() =>
        createProfessorBatchAssignmentSchema.parse({
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-02-30',
        }),
      ).toThrow();

      // Disallow creating directly in completed/cancelled or passing unknown fields
      expect(() =>
        createProfessorBatchAssignmentSchema.parse({
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-06-01',
          status: 'completed',
        }),
      ).toThrow();
      expect(() =>
        createProfessorBatchAssignmentSchema.parse({
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-06-01',
          unknown: true,
        }),
      ).toThrow();

      // Update schema validation
      expect(() => updateProfessorBatchAssignmentSchema.parse({})).toThrow();
      expect(() =>
        updateProfessorBatchAssignmentSchema.parse({ professor_id: PROFESSOR_ID }),
      ).toThrow();
      expect(() =>
        updateProfessorBatchAssignmentSchema.parse({ batch_id: BATCH_ID }),
      ).toThrow();
      expect(() =>
        updateProfessorBatchAssignmentSchema.parse({ status: 'active' }),
      ).toThrow();
      expect(() =>
        updateProfessorBatchAssignmentSchema.parse({
          start_date: '2026-08-10',
          end_date: '2026-08-01',
        }),
      ).toThrow();
      expect(
        updateProfessorBatchAssignmentSchema.parse({
          subject_id: null,
          end_date: null,
        }),
      ).toEqual({
        subject_id: null,
        end_date: null,
      });

      expect(completeProfessorBatchAssignmentSchema.parse({})).toEqual({});
      expect(completeProfessorBatchAssignmentSchema.parse({ end_date: '2026-07-31' })).toEqual({
        end_date: '2026-07-31',
      });

      expect(
        listProfessorAssignmentsQuerySchema.parse({
          status: 'active',
          effective_on: '2026-07-15',
        }),
      ).toEqual({
        status: 'active',
        effective_on: '2026-07-15',
        limit: 50,
        offset: 0,
      });
    });
  });

  describe('PostgreSQL error mapping', () => {
    it('maps constraint, overlap, lifecycle, and not-found errors consistently', () => {
      expect(() =>
        mapAcademicPgError({ code: 'P0002', message: 'PROFESSOR_NOT_FOUND' }),
      ).toThrowError(expect.objectContaining({ status: 404, code: 'PROFESSOR_NOT_FOUND' }));

      expect(() =>
        mapAcademicPgError({ code: 'P0002', message: 'ASSIGNMENT_NOT_FOUND' }),
      ).toThrowError(expect.objectContaining({ status: 404, code: 'ASSIGNMENT_NOT_FOUND' }));

      expect(() =>
        mapAcademicPgError({ code: 'P0002', message: 'PROFESSOR_SUBJECT_NOT_FOUND' }),
      ).toThrowError(
        expect.objectContaining({ status: 404, code: 'PROFESSOR_SUBJECT_NOT_FOUND' }),
      );

      expect(() =>
        mapAcademicPgError({
          code: '23505',
          message: 'duplicate key value violates unique constraint "pk_academic_professor_subjects"',
        }),
      ).toThrowError(
        expect.objectContaining({ status: 409, code: 'PROFESSOR_SUBJECT_ALREADY_ASSIGNED' }),
      );

      expect(() =>
        mapAcademicPgError({
          code: '23P01',
          message:
            'conflicting key value violates exclusion constraint "excl_academic_prof_batch_assign_with_subject"',
        }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'ASSIGNMENT_OVERLAP' }));

      expect(() =>
        mapAcademicPgError({
          code: '23P01',
          message:
            'conflicting key value violates exclusion constraint "excl_academic_prof_batch_assign_without_subject"',
        }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'ASSIGNMENT_OVERLAP' }));

      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'SUBJECT_NOT_IN_BATCH_COURSE: ...' }),
      ).toThrowError(
        expect.objectContaining({ status: 409, code: 'SUBJECT_NOT_IN_BATCH_COURSE' }),
      );

      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'PROFESSOR_NOT_ACTIVE: ...' }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'PROFESSOR_NOT_ACTIVE' }));

      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'ASSIGNMENT_COMPLETED: ...' }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'ASSIGNMENT_COMPLETED' }));

      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'ASSIGNMENT_CANCELLED: ...' }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'ASSIGNMENT_CANCELLED' }));

      expect(() =>
        mapAcademicPgError({ code: '22023', message: 'INVALID_ASSIGNMENT_DATES: ...' }),
      ).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }));
    });
  });

  describe('service & route boundary checks', () => {
    it('rejects mutations when institute is not active', async () => {
      const service = createProfessorAssignmentsService();
      const pendingCtx = makeContext({ instituteStatus: 'pending' });

      await expect(
        service.assignProfessorSubject('tok', pendingCtx, PROFESSOR_ID, {
          subject_id: SUBJECT_ID,
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        service.removeProfessorSubject('tok', pendingCtx, PROFESSOR_ID, SUBJECT_ID),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        service.createAssignment('tok', pendingCtx, {
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-06-01',
          status: 'active',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        service.updateAssignment('tok', pendingCtx, ASSIGNMENT_ID, { end_date: '2026-07-01' }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        service.completeAssignment('tok', pendingCtx, ASSIGNMENT_ID, {}),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });
    });

    it('wires routes with subscription, academic.enabled entitlement, and permissions', async () => {
      const passthroughAuth: RequestHandler = (req, _res, next) => {
        req.instituteAuth = {
          authId: randomUUID(),
          sessionId: randomUUID(),
          accessToken: 'fake-token',
        };
        next();
      };

      const passthroughCtx: RequestHandler = (req, _res, next) => {
        const ctx = makeContext();
        req.instituteContext = ctx;
        req.instituteRbac = {
          instituteId: ctx.instituteId,
          memberId: ctx.memberId,
          isOwner: true,
          roles: [],
          permissions: [
            'academic.professor_assignments.read',
            'academic.professor_assignments.manage',
          ],
        };
        next();
      };

      const denyEntitlement: RequestHandler = (_req, _res, next) => {
        next(new AppError(403, 'ENTITLEMENT_DISABLED', 'academic.enabled required'));
      };

      const okMiddleware: RequestHandler = (_req, _res, next) => next();

      const fakeService = {
        listProfessorSubjectMappings: async () => ({
          professor_subjects: [],
          pagination: { total: 0, limit: 50, offset: 0 },
        }),
        getProfessorExpertise: async () => ({ professor_id: PROFESSOR_ID, subjects: [] }),
        assignProfessorSubject: async () => {
          throw new Error('should not be reached');
        },
        removeProfessorSubject: async () => {
          throw new Error('should not be reached');
        },
        listAssignments: async () => ({
          assignments: [],
          pagination: { total: 0, limit: 50, offset: 0 },
        }),
        listAssignmentsByProfessor: async () => ({
          assignments: [],
          pagination: { total: 0, limit: 50, offset: 0 },
        }),
        listAssignmentsByBatch: async () => ({
          assignments: [],
          pagination: { total: 0, limit: 50, offset: 0 },
        }),
        getAssignment: async () => {
          throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'not found');
        },
        createAssignment: async () => {
          throw new Error('should not be reached');
        },
        updateAssignment: async () => {
          throw new Error('should not be reached');
        },
        deactivateAssignment: async () => {
          throw new Error('should not be reached');
        },
        reactivateAssignment: async () => {
          throw new Error('should not be reached');
        },
        completeAssignment: async () => {
          throw new Error('should not be reached');
        },
        cancelAssignment: async () => {
          throw new Error('should not be reached');
        },
      } as unknown as ReturnType<typeof createProfessorAssignmentsService>;

      const app = createApp({
        institutesRouter: createInstitutesRouter({
          authMiddleware: passthroughAuth,
          contextMiddleware: passthroughCtx,
          subscriptionMiddleware: okMiddleware,
          professorAssignmentsRouter: createProfessorAssignmentsRouter({
            service: fakeService,
            authMiddleware: passthroughAuth,
            contextMiddleware: passthroughCtx,
            subscriptionMiddleware: okMiddleware,
            featureMiddleware: denyEntitlement,
          }),
          professorSubjectsRouter: createProfessorSubjectsRouter({
            service: fakeService,
            authMiddleware: passthroughAuth,
            contextMiddleware: passthroughCtx,
            subscriptionMiddleware: okMiddleware,
            featureMiddleware: denyEntitlement,
          }),
          professorScopedAcademicRouter: createProfessorScopedAcademicRouter({
            service: fakeService,
            authMiddleware: passthroughAuth,
            contextMiddleware: passthroughCtx,
            subscriptionMiddleware: okMiddleware,
            featureMiddleware: denyEntitlement,
          }),
          batchScopedProfessorRouter: createBatchScopedProfessorRouter({
            service: fakeService,
            authMiddleware: passthroughAuth,
            contextMiddleware: passthroughCtx,
            subscriptionMiddleware: okMiddleware,
            featureMiddleware: denyEntitlement,
          }),
          rateLimitEnabled: false,
        }),
      });

      // Reads succeed even when academic.enabled mutation middleware blocks
      await request(app)
        .get(`/v1/institutes/${INSTITUTE_ID}/professor-assignments`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${INSTITUTE_ID}/professor-subjects`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/subjects`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/assignments`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${INSTITUTE_ID}/batches/${BATCH_ID}/professors`)
        .expect(200);

      // Mutations blocked by entitlement
      await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/subjects`)
        .send({ subject_id: SUBJECT_ID })
        .expect(403);
      await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/professor-assignments`)
        .send({
          professor_id: PROFESSOR_ID,
          batch_id: BATCH_ID,
          start_date: '2026-06-01',
        })
        .expect(403);
    });
  });
});
