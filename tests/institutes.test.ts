import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createInstitutesController } from '../src/modules/institutes/institutes.controller.js';
import { createInstitutesService } from '../src/modules/institutes/institutes.service.js';
import { errorHandler } from '../src/shared/errors.js';
import { requireRole } from '../src/shared/tenant.js';
import type { InstitutesRepository } from '../src/modules/institutes/institutes.repository.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Institutes Module', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  function createMockRepo(overrides: Partial<InstitutesRepository> = {}): InstitutesRepository {
    return {
      onboard: async () => ({
        institute_id: 'inst-1',
        branch_id: 'br-1',
        academic_year_id: 'ay-1',
        membership_id: 'mem-1',
      }),
      getById: async (id: string) => ({
        id,
        name: 'Apex Academy',
        slug: 'apex-academy',
        custom_domain: null,
        status: 'active',
        phone: '9876543210',
        email: 'info@apex.edu',
        address: {},
        settings: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      update: async (id: string, input) => ({
        id,
        name: input.name ?? 'Apex Academy',
        slug: 'apex-academy',
        custom_domain: null,
        status: 'active',
        phone: input.phone ?? null,
        email: input.email ?? null,
        address: input.address ?? {},
        settings: input.settings ?? {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      listBranches: async (instituteId: string) => [
        {
          id: 'br-1',
          institute_id: instituteId,
          name: 'Main Campus',
          code: 'MAIN',
          is_main: true,
          address: {},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      createBranch: async (instituteId: string, input) => ({
        id: 'br-2',
        institute_id: instituteId,
        name: input.name,
        code: input.code,
        is_main: false,
        address: input.address ?? {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      ...overrides,
    };
  }

  function createTestApp(options: {
    repo?: InstitutesRepository;
    authContext?: AuthContext;
  } = {}) {
    const app = express();
    app.use(express.json());

    // Mock auth middleware for testing
    app.use((req, _res, next) => {
      if (options.authContext) {
        req.auth = { ...options.authContext };
      }
      next();
    });

    const repo = options.repo ?? createMockRepo();
    const service = createInstitutesService(repo);
    const controller = createInstitutesController(() => service);

    app.post('/v1/institutes/onboard', controller.onboard);
    app.get('/v1/institutes/current', controller.getCurrent);
    app.patch('/v1/institutes/current', requireRole(['institute_admin']), controller.updateCurrent);
    app.get('/v1/branches', controller.listBranches);
    app.post('/v1/branches', requireRole(['institute_admin']), controller.createBranch);

    app.use(errorHandler);
    return app;
  }

  describe('POST /v1/institutes/onboard', () => {
    it('successfully onboards a new institute', async () => {
      const app = createTestApp({
        authContext: { userId: 'user-1', email: 'owner@test.com', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/institutes/onboard')
        .send({
          name: 'Apex Academy Pune',
          slug: 'apex-pune',
          phone: '9876543210',
          email: 'contact@apex.edu',
        });

      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({
        institute_id: 'inst-1',
        branch_id: 'br-1',
        academic_year_id: 'ay-1',
        membership_id: 'mem-1',
      });
    });

    it('rejects malformed inputs with 400', async () => {
      const app = createTestApp({
        authContext: { userId: 'user-1', email: 'owner@test.com', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/institutes/onboard')
        .send({
          name: 'A', // too short
          slug: 'Invalid Slug with Spaces!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('handles slug conflict with 409', async () => {
      const repo = createMockRepo({
        onboard: async () => {
          throw new Error('Institute slug already taken');
        },
      });
      const app = createTestApp({
        repo,
        authContext: { userId: 'user-1', email: 'owner@test.com', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/institutes/onboard')
        .send({
          name: 'Apex Academy',
          slug: 'apex-academy',
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLUG_CONFLICT');
    });
  });

  describe('GET & PATCH /v1/institutes/current', () => {
    it('retrieves current institute profile', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-1',
          email: 'admin@apex.edu',
          instituteId: 'inst-1',
          role: 'institute_admin',
          db: dummyDb,
        },
      });

      const res = await request(app).get('/v1/institutes/current');
      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Apex Academy');
    });

    it('allows admin to update current institute profile', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-1',
          email: 'admin@apex.edu',
          instituteId: 'inst-1',
          role: 'institute_admin',
          db: dummyDb,
        },
      });

      const res = await request(app)
        .patch('/v1/institutes/current')
        .send({ name: 'Apex Premier Academy' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Apex Premier Academy');
    });

    it('denies update to non-admin roles with 403', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-2',
          email: 'teacher@apex.edu',
          instituteId: 'inst-1',
          role: 'teacher',
          db: dummyDb,
        },
      });

      const res = await request(app)
        .patch('/v1/institutes/current')
        .send({ name: 'Hacked Name' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });
  });

  describe('Branches API', () => {
    it('lists branches for the tenant', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-1',
          email: 'teacher@apex.edu',
          instituteId: 'inst-1',
          role: 'teacher',
          db: dummyDb,
        },
      });

      const res = await request(app).get('/v1/branches');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data[0].code).toBe('MAIN');
    });

    it('allows admin to create a new branch', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-1',
          email: 'admin@apex.edu',
          instituteId: 'inst-1',
          role: 'institute_admin',
          db: dummyDb,
        },
      });

      const res = await request(app)
        .post('/v1/branches')
        .send({ name: 'Kothrud Branch', code: 'KOTHRUD' });

      expect(res.status).toBe(201);
      expect(res.body.data.code).toBe('KOTHRUD');
    });

    it('prevents teachers from creating branches (403)', async () => {
      const app = createTestApp({
        authContext: {
          userId: 'user-2',
          email: 'teacher@apex.edu',
          instituteId: 'inst-1',
          role: 'teacher',
          db: dummyDb,
        },
      });

      const res = await request(app)
        .post('/v1/branches')
        .send({ name: 'Unauthorized Branch', code: 'UNAUTH' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });
  });
});
