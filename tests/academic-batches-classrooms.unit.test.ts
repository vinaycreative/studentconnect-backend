import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/middleware/error.middleware.js';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import { createBatchesRouter } from '../src/modules/academic/batches/batches.routes.js';
import {
  createBatchSchema,
  listBatchesQuerySchema,
  updateBatchSchema,
} from '../src/modules/academic/batches/batches.schema.js';
import { createBatchesService } from '../src/modules/academic/batches/batches.service.js';
import { createClassroomsRouter } from '../src/modules/academic/classrooms/classrooms.routes.js';
import {
  classroomAmenitiesSchema,
  createClassroomSchema,
  listClassroomsQuerySchema,
  updateClassroomSchema,
} from '../src/modules/academic/classrooms/classrooms.schema.js';
import { createClassroomsService } from '../src/modules/academic/classrooms/classrooms.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/institutes.routes.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
const BRANCH_ID = randomUUID();
const COURSE_ID = randomUUID();
const SESSION_ID = randomUUID();

const makeContext = (overrides: Partial<InstituteContext> = {}): InstituteContext => ({
  instituteId: INSTITUTE_ID,
  instituteStatus: 'active',
  memberId: randomUUID(),
  branchAccessType: 'all',
  isOwner: true,
  ...overrides,
});

describe('Task 13 — batch and classroom management unit tests', () => {
  describe('batch schemas', () => {
    it('validates create, update, and list batch schemas', () => {
      const created = createBatchSchema.parse({
        branch_id: BRANCH_ID,
        course_id: COURSE_ID,
        name: '  Morning NEET Batch A  ',
        session_id: SESSION_ID,
        description: '  Focused morning cohort ',
        capacity: 40,
        start_date: '2026-06-01',
        end_date: '2027-03-31',
      });
      expect(created).toEqual({
        branch_id: BRANCH_ID,
        course_id: COURSE_ID,
        name: 'Morning NEET Batch A',
        session_id: SESSION_ID,
        description: 'Focused morning cohort',
        capacity: 40,
        start_date: '2026-06-01',
        end_date: '2027-03-31',
        status: 'active',
      });

      const upcoming = createBatchSchema.parse({
        branch_id: BRANCH_ID,
        course_id: COURSE_ID,
        name: 'Evening Batch',
        capacity: null,
        status: 'upcoming',
      });
      expect(upcoming.status).toBe('upcoming');
      expect(upcoming.capacity).toBeNull();

      // Invalid capacity rejected
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Bad Cap',
          capacity: 0,
        }),
      ).toThrow();
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Negative Cap',
          capacity: -5,
        }),
      ).toThrow();
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Float Cap',
          capacity: 12.5,
        }),
      ).toThrow();

      // Date range & calendar validation
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Invalid Range',
          start_date: '2026-06-10',
          end_date: '2026-06-01',
        }),
      ).toThrow();
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Bad Calendar Date',
          start_date: '2026-02-30',
        }),
      ).toThrow();

      // Disallow creating directly in terminal/completed/cancelled states or supplying code
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Completed Direct',
          status: 'completed',
        }),
      ).toThrow();
      expect(() =>
        createBatchSchema.parse({
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Custom Code',
          code: 'BAT-123',
        }),
      ).toThrow();

      // Update schema validation
      expect(() => updateBatchSchema.parse({})).toThrow();
      expect(() =>
        updateBatchSchema.parse({ branch_id: BRANCH_ID }),
      ).toThrow();
      expect(() =>
        updateBatchSchema.parse({ start_date: '2026-09-10', end_date: '2026-09-01' }),
      ).toThrow();
      expect(
        updateBatchSchema.parse({
          session_id: null,
          capacity: null,
          description: null,
        }),
      ).toEqual({
        session_id: null,
        capacity: null,
        description: null,
      });

      const query = listBatchesQuerySchema.parse({
        search: '  NEET ',
        branch_id: BRANCH_ID,
        course_id: COURSE_ID,
        session_id: SESSION_ID,
        status: 'upcoming',
        include_archived: 'true',
        limit: '20',
        offset: '5',
      });
      expect(query).toEqual({
        search: 'NEET',
        branch_id: BRANCH_ID,
        course_id: COURSE_ID,
        session_id: SESSION_ID,
        status: 'upcoming',
        include_archived: true,
        limit: 20,
        offset: 5,
      });
    });
  });

  describe('classroom & amenities schemas', () => {
    it('validates create, update, amenities JSONB, and list classroom schemas', () => {
      const created = createClassroomSchema.parse({
        branch_id: BRANCH_ID,
        name: '  Room 101  ',
        capacity: 60,
        description: '  Main lecture hall ',
        amenities: {
          has_projector: true,
          has_ac: true,
          seating_type: 'desks',
          equipment: ['  Whiteboard ', 'Projector'],
          notes: '  Soundproofed  ',
        },
      });
      expect(created).toEqual({
        branch_id: BRANCH_ID,
        name: 'Room 101',
        capacity: 60,
        description: 'Main lecture hall',
        amenities: {
          has_projector: true,
          has_ac: true,
          seating_type: 'desks',
          equipment: ['Whiteboard', 'Projector'],
          notes: 'Soundproofed',
        },
      });

      // Default amenities is {}
      expect(
        createClassroomSchema.parse({ branch_id: BRANCH_ID, name: 'Room 102' }).amenities,
      ).toEqual({});

      // Reject unknown keys or invalid equipment in amenities
      expect(() =>
        classroomAmenitiesSchema.parse({ unknown_flag: true }),
      ).toThrow();
      expect(() =>
        classroomAmenitiesSchema.parse({ seating_type: 'beanbags' }),
      ).toThrow();
      expect(() =>
        classroomAmenitiesSchema.parse({ equipment: ['Projector', 'projector'] }),
      ).toThrow();
      expect(() =>
        classroomAmenitiesSchema.parse({ equipment: ['   '] }),
      ).toThrow();

      // Reject non-positive capacity or custom code
      expect(() =>
        createClassroomSchema.parse({ branch_id: BRANCH_ID, name: 'Room', capacity: 0 }),
      ).toThrow();
      expect(() =>
        createClassroomSchema.parse({ branch_id: BRANCH_ID, name: 'Room', code: 'CLS-123' }),
      ).toThrow();

      expect(() => updateClassroomSchema.parse({})).toThrow();
      expect(updateClassroomSchema.parse({ capacity: null })).toEqual({ capacity: null });

      expect(
        listClassroomsQuerySchema.parse({
          search: ' 101 ',
          branch_id: BRANCH_ID,
          status: 'inactive',
          include_archived: 'false',
        }),
      ).toEqual({
        search: '101',
        branch_id: BRANCH_ID,
        status: 'inactive',
        include_archived: false,
        limit: 50,
        offset: 0,
      });
    });
  });

  describe('service, entitlement, and PG error mapping guards', () => {
    it('blocks mutations when institute is not active', async () => {
      const batchesSvc = createBatchesService();
      const classroomsSvc = createClassroomsService();
      const pendingCtx = makeContext({ instituteStatus: 'pending' });

      await expect(
        batchesSvc.createBatch('tok', pendingCtx, {
          branch_id: BRANCH_ID,
          course_id: COURSE_ID,
          name: 'Batch 1',
          status: 'active',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        classroomsSvc.createClassroom('tok', pendingCtx, {
          branch_id: BRANCH_ID,
          name: 'Room 1',
          amenities: {},
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });
    });

    it('rejects batch & classroom mutations when academic.enabled entitlement denies access', async () => {
      const injectAuthAndContext: {
        authMiddleware: RequestHandler;
        contextMiddleware: RequestHandler;
        subscriptionMiddleware: RequestHandler;
        featureMiddleware: RequestHandler;
      } = {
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
      };

      const app = createApp({
        institutesRouter: createInstitutesRouter({
          batchesRouter: createBatchesRouter(injectAuthAndContext),
          classroomsRouter: createClassroomsRouter(injectAuthAndContext),
        }),
      });

      const batchRes = await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/batches`)
        .send({ branch_id: BRANCH_ID, course_id: COURSE_ID, name: 'Batch A' })
        .expect(403);
      expect(batchRes.body.error.code).toBe('ENTITLEMENT_DISABLED');

      const roomRes = await request(app)
        .post(`/v1/institutes/${INSTITUTE_ID}/classrooms`)
        .send({ branch_id: BRANCH_ID, name: 'Room A' })
        .expect(403);
      expect(roomRes.body.error.code).toBe('ENTITLEMENT_DISABLED');
    });

    it('maps batch and classroom PostgreSQL error codes accurately', () => {
      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'BATCH_CAPACITY_BELOW_OCCUPANCY: ...' }),
      ).toThrowError(
        expect.objectContaining({ status: 409, code: 'BATCH_CAPACITY_BELOW_OCCUPANCY' }),
      );
      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'BATCH_NOT_ASSIGNABLE: ...' }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'BATCH_NOT_ASSIGNABLE' }));
      expect(() =>
        mapAcademicPgError({ code: '23514', message: 'CLASSROOM_NOT_ACTIVE: ...' }),
      ).toThrowError(expect.objectContaining({ status: 409, code: 'CLASSROOM_NOT_ACTIVE' }));
      expect(() =>
        mapAcademicPgError({ code: '22023', message: 'INVALID_CLASSROOM_AMENITIES: ...' }),
      ).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }));
      expect(() =>
        mapAcademicPgError({ code: 'P0002', message: 'BATCH_NOT_FOUND' }),
      ).toThrowError(expect.objectContaining({ status: 404, code: 'BATCH_NOT_FOUND' }));
      expect(() =>
        mapAcademicPgError({ code: 'P0002', message: 'CLASSROOM_NOT_FOUND' }),
      ).toThrowError(expect.objectContaining({ status: 404, code: 'CLASSROOM_NOT_FOUND' }));
    });
  });
});
