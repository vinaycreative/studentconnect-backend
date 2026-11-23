import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { createPlatformService } from '../src/modules/platform/platform.service.js';
import { createPlatformController } from '../src/modules/platform/platform.controller.js';
import { errorHandler } from '../src/shared/errors.js';
import type { CityRecord, PlatformInstituteRecord, PlatformRepository } from '../src/modules/platform/platform.repository.js';
import { createRequireSession, requireSuperAdmin } from '../src/modules/auth/auth.middleware.js';
import type { AuthService } from '../src/modules/auth/auth.service.js';
import { formatInstituteCode } from '../src/modules/identity/identity-generators.js';
import type { AuditLogInput, AuthRepository } from '../src/modules/auth/auth.repository.js';

describe('Platform Administration & Institute Provisioning', () => {
  function buildMockPlatformEnvironment() {
    const cities: Record<string, CityRecord> = {
      'city-pun': {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Pune',
        normalized_name: 'pune',
        state_code: 'MH',
        country_code: 'IND',
        code: 'PUN',
        last_institute_sequence: 0,
        status: 'active',
      },
      'city-mum': {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Mumbai',
        normalized_name: 'mumbai',
        state_code: 'MH',
        country_code: 'IND',
        code: 'MUM',
        last_institute_sequence: 0,
        status: 'active',
      },
    };

    const institutes: Record<string, PlatformInstituteRecord> = {};
    const memberships: Record<string, Record<string, unknown>> = {};
    const auditLogs: AuditLogInput[] = [];

    const platformRepo: PlatformRepository = {
      async listCities() {
        return Object.values(cities);
      },
      async getCityById(id) {
        return Object.values(cities).find((c) => c.id === id) ?? null;
      },
      async getCityByCode(code) {
        return Object.values(cities).find((c) => c.code === code.toUpperCase()) ?? null;
      },
      async createCity(input) {
        const id = 'city-' + input.code.toLowerCase();
        const city = {
          id: '33333333-3333-4333-8333-333333333333',
          name: input.name,
          normalized_name: input.name.toLowerCase(),
          state_code: input.stateCode,
          country_code: input.countryCode,
          code: input.code,
          last_institute_sequence: 0,
          status: 'active',
        };
        cities[id] = city;
        return city;
      },
      async allocateCityInstituteCode(cityId, initials) {
        const city = Object.values(cities).find((c) => c.id === cityId);
        if (!city) throw new Error('City not found');
        city.last_institute_sequence += 1;
        const seq = city.last_institute_sequence;
        const code = formatInstituteCode(initials, city.code, seq);
        return { sequence: seq, code };
      },
      async provisionInstitute(params) {
        const id = 'inst-' + Math.random().toString(36).slice(2);
        const institute = {
          id,
          name: params.name,
          slug: params.slug,
          institute_code: params.instituteCode,
          institute_initials: params.instituteInitials,
          city_id: params.cityId,
          city_sequence: params.citySequence,
          status: 'PENDING_SETUP',
          phone: params.phone ?? null,
          email: params.email ?? null,
          address: params.address ?? {},
          settings: {},
          created_by: params.superAdminId ?? null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          suspended_at: null,
        };
        institutes[id] = institute;

        const userId = 'user-admin-' + Math.random().toString(36).slice(2);
        const loginId = `${params.instituteCode}E001`;
        const memId = 'mem-admin-' + Math.random().toString(36).slice(2);

        memberships[memId] = {
          id: memId,
          institute_id: id,
          user_id: userId,
          login_id: loginId,
          employee_sequence: 1,
          role: 'INSTITUTE_ADMIN',
          status: 'INVITED',
        };

        return {
          institute,
          membership: memberships[memId],
          invitation: { id: 'inv-1', token_hash: params.invitationTokenHash },
          loginId,
          userId,
        };
      },
      async listInstitutes() {
        return Object.values(institutes);
      },
      async getInstituteById(id) {
        return institutes[id] ?? null;
      },
      async updateInstitute(id, input) {
        const inst = institutes[id];
        if (!inst) throw new Error('Not found');
        if (input.name) inst.name = input.name;
        if (input.phone) inst.phone = input.phone;
        inst.updated_at = new Date().toISOString();
        return inst;
      },
      async suspendInstitute(id) {
        if (institutes[id]) {
          institutes[id].status = 'SUSPENDED';
          institutes[id].suspended_at = new Date().toISOString();
        }
      },
      async reactivateInstitute(id) {
        if (institutes[id]) {
          institutes[id].status = 'ACTIVE';
          institutes[id].suspended_at = null;
        }
      },
      async createAdminInvitation(params) {
        const inst = institutes[params.instituteId];
        if (!inst) throw new Error('Institute not found');
        return {
          invitation: { id: 'inv-resend' },
          email: 'admin@institute.edu',
          loginId: `${inst.institute_code}E001`,
        };
      },
    };

    const mockAuthRepo: Partial<AuthRepository> = {
      async createAuditLog(log: AuditLogInput) {
        auditLogs.push(log);
      },
    };

    const platformService = createPlatformService(platformRepo, mockAuthRepo as AuthRepository);
    const platformController = createPlatformController(() => platformService);

    const mockAuthService = {
      validateSession: async (token: string) => {
        if (token === 'superadmin-token') {
          return {
            session: { id: 'sess-super', active_institute_id: null },
            user: { id: 'u-super', email: 'super@studentconnect.com', is_super_admin: true, status: 'ACTIVE' },
            membership: null,
            permissions: [],
          };
        }
        if (token === 'staff-token') {
          return {
            session: { id: 'sess-staff', active_institute_id: 'inst-1' },
            user: { id: 'u-staff', email: 'staff@allen.edu', is_super_admin: false, status: 'ACTIVE' },
            membership: { id: 'm-1', role: 'TEACHER', branch_id: null, login_id: 'ACPUN001E002' },
            permissions: ['staff.read'],
          };
        }
        return null;
      },
    } as unknown as AuthService;

    const requireSession = createRequireSession(() => mockAuthService);

    const app = express();
    app.use(express.json());
    app.use(cookieParser());

    app.get('/v1/platform/cities', requireSession, requireSuperAdmin, platformController.listCities);
    app.post('/v1/platform/cities', requireSession, requireSuperAdmin, platformController.createCity);
    app.post('/v1/platform/institutes', requireSession, requireSuperAdmin, platformController.provisionInstitute);
    app.get('/v1/platform/institutes', requireSession, requireSuperAdmin, platformController.listInstitutes);
    app.get('/v1/platform/institutes/:id', requireSession, requireSuperAdmin, platformController.getInstitute);
    app.patch('/v1/platform/institutes/:id', requireSession, requireSuperAdmin, platformController.updateInstitute);
    app.post('/v1/platform/institutes/:id/suspend', requireSession, requireSuperAdmin, platformController.suspendInstitute);
    app.post('/v1/platform/institutes/:id/reactivate', requireSession, requireSuperAdmin, platformController.reactivateInstitute);
    app.post('/v1/platform/institutes/:id/admin-invitation', requireSession, requireSuperAdmin, platformController.resendAdminInvitation);

    app.use(errorHandler);

    return { app, platformService, cities, institutes, auditLogs };
  }

  describe('Authorization Barriers', () => {
    it('blocks unauthenticated requests with 401', async () => {
      const { app } = buildMockPlatformEnvironment();
      const res = await request(app).get('/v1/platform/institutes');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('blocks regular institute staff from accessing platform admin routes with 403', async () => {
      const { app } = buildMockPlatformEnvironment();
      const res = await request(app)
        .get('/v1/platform/institutes')
        .set('Authorization', 'Bearer staff-token');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('SUPER_ADMIN_REQUIRED');
    });

    it('allows platform Super Admin to access platform routes', async () => {
      const { app } = buildMockPlatformEnvironment();
      const res = await request(app)
        .get('/v1/platform/cities')
        .set('Authorization', 'Bearer superadmin-token');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });

  describe('Institute Provisioning & Atomic Identifiers', () => {
    it('provisions first Pune institute with sequence 001 and admin E001', async () => {
      const { app, auditLogs } = buildMockPlatformEnvironment();

      const res = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Rahul Sharma',
          adminEmail: 'rahul@allen.edu',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.institute.code).toBe('ACPUN001');
      expect(res.body.data.institute.status).toBe('PENDING_SETUP');
      expect(res.body.data.admin.loginId).toBe('ACPUN001E001');
      expect(res.body.data.admin.status).toBe('INVITED');
      expect(res.body.data.invitationToken).toBeDefined();

      // Check audit log
      const log = auditLogs.find((l) => l.action === 'INSTITUTE_PROVISIONED');
      expect(log).toBeDefined();
      expect(log?.metadata?.['instituteCode']).toBe('ACPUN001');
    });

    it('provisions second Pune institute with sequence 002 regardless of initials', async () => {
      const { app } = buildMockPlatformEnvironment();

      // 1. First Pune institute -> ACPUN001
      await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Rahul Sharma',
          adminEmail: 'rahul@allen.edu',
        });

      // 2. Second Pune institute -> BFPUN002
      const res2 = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Bright Future Academy',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Suresh Patil',
          adminEmail: 'suresh@brightfuture.edu',
        });

      expect(res2.status).toBe(201);
      expect(res2.body.data.institute.code).toBe('BFPUN002');
      expect(res2.body.data.admin.loginId).toBe('BFPUN002E001');
    });

    it('provisions first Mumbai institute independently with sequence 001', async () => {
      const { app } = buildMockPlatformEnvironment();

      // First Mumbai institute
      const res = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '22222222-2222-4222-8222-222222222222',
          adminFullName: 'Vikram Mehta',
          adminEmail: 'vikram@allenmumbai.edu',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.institute.code).toBe('ACMUM001');
      expect(res.body.data.admin.loginId).toBe('ACMUM001E001');
    });

    it('handles duplicate institute names safely producing unique city codes', async () => {
      const { app } = buildMockPlatformEnvironment();

      // First Allen in Pune -> ACPUN001
      const res1 = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Rahul Sharma',
          adminEmail: 'rahul1@allen.edu',
        });

      // Another institute with identical name in Pune receives next sequence -> ACPUN002
      const res2 = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Sameer Sen',
          adminEmail: 'sameer@allen.edu',
        });

      expect(res1.body.data.institute.code).toBe('ACPUN001');
      expect(res2.body.data.institute.code).toBe('ACPUN002');
      expect(res1.body.data.institute.code).not.toBe(res2.body.data.institute.code);
    });

    it('allows Super Admin to override suggested initials before creation', async () => {
      const { app } = buildMockPlatformEnvironment();

      const res = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          initials: 'AL', // Custom override
          adminFullName: 'Rahul Sharma',
          adminEmail: 'rahul@allen.edu',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.institute.code).toBe('ALPUN001');
    });
  });

  describe('Lifecycle & Operations', () => {
    it('suspends and reactivates an institute', async () => {
      const { app } = buildMockPlatformEnvironment();

      const createRes = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Apex Academy',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Apex Admin',
          adminEmail: 'admin@apex.edu',
        });

      const instituteId = createRes.body.data.institute.id;

      // Suspend
      const suspendRes = await request(app)
        .post(`/v1/platform/institutes/${instituteId}/suspend`)
        .set('Authorization', 'Bearer superadmin-token');

      expect(suspendRes.status).toBe(200);

      const checkSuspended = await request(app)
        .get(`/v1/platform/institutes/${instituteId}`)
        .set('Authorization', 'Bearer superadmin-token');

      expect(checkSuspended.body.data.status).toBe('SUSPENDED');

      // Reactivate
      const reactivateRes = await request(app)
        .post(`/v1/platform/institutes/${instituteId}/reactivate`)
        .set('Authorization', 'Bearer superadmin-token');

      expect(reactivateRes.status).toBe(200);

      const checkActive = await request(app)
        .get(`/v1/platform/institutes/${instituteId}`)
        .set('Authorization', 'Bearer superadmin-token');

      expect(checkActive.body.data.status).toBe('ACTIVE');
    });

    it('updating institute name preserves original immutable code', async () => {
      const { app } = buildMockPlatformEnvironment();

      const createRes = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Original Academy Name',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Admin User',
          adminEmail: 'admin@original.edu',
        });

      const instituteId = createRes.body.data.institute.id;
      const originalCode = createRes.body.data.institute.code;

      const updateRes = await request(app)
        .patch(`/v1/platform/institutes/${instituteId}`)
        .set('Authorization', 'Bearer superadmin-token')
        .send({ name: 'Completely Renamed Institute' });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.name).toBe('Completely Renamed Institute');
      expect(updateRes.body.data.institute_code).toBe(originalCode);
    });

    it('resends admin invitation with new token', async () => {
      const { app } = buildMockPlatformEnvironment();

      const createRes = await request(app)
        .post('/v1/platform/institutes')
        .set('Authorization', 'Bearer superadmin-token')
        .send({
          name: 'Allen Career Institute',
          cityId: '11111111-1111-4111-8111-111111111111',
          adminFullName: 'Rahul Sharma',
          adminEmail: 'rahul@allen.edu',
        });

      const instituteId = createRes.body.data.institute.id;

      const resendRes = await request(app)
        .post(`/v1/platform/institutes/${instituteId}/admin-invitation`)
        .set('Authorization', 'Bearer superadmin-token');

      expect(resendRes.status).toBe(200);
      expect(resendRes.body.data.invitationToken).toBeDefined();
      expect(resendRes.body.data.loginId).toBe('ACPUN001E001');
    });
  });
});
