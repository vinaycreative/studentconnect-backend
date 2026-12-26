import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError, errorHandler } from '../src/middleware/error.middleware.js';
import { createSubscriptionMiddleware } from '../src/middleware/subscription.middleware.js';
import {
  createInstitutesRouter,
  type InstitutesService,
  type InstituteWithMembership,
} from '../src/modules/institutes/index.js';
import {
  createAdditionalInstituteSchema,
  registerInstituteSchema,
  setupInstituteSchema,
  updateInstituteSchema,
} from '../src/modules/institutes/institutes.schema.js';

const AUTH_ID = '01950000-0000-7000-8000-000000000001';
const INSTITUTE_ID = '01950000-0000-7000-8000-000000000010';
const MEMBER_ID = '01950000-0000-7000-8000-000000000020';
const BRANCH_ID = '01950000-0000-7000-8000-000000000030';

const stubAuth: RequestHandler = (req, _res, next) => {
  req.instituteAuth = {
    authId: AUTH_ID,
    sessionId: '01950000-0000-7000-8000-000000000099',
    accessToken: 'stub-access-token',
  };
  next();
};

const sampleWorkspaceState = {
  subscription_status: 'unsubscribed' as const,
  crm_dashboard_access: true,
  business_operations_enabled: false,
};

const sampleInstitute: InstituteWithMembership = {
  id: INSTITUTE_ID,
  owner_member_id: MEMBER_ID,
  code: 'INST-AABBCCDD',
  slug: 'apex-academy',
  name: 'Apex Academy',
  legal_name: null,
  description: null,
  email: 'owner@apex.test',
  phone: '+919876543210',
  gstin: null,
  address: null,
  city: 'Pune',
  state: 'Maharashtra',
  postal_code: null,
  country_code: 'IN',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  branding: {},
  settings: { onboarding: { completed: false } },
  status: 'pending',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  membership: {
    id: MEMBER_ID,
    first_name: 'Aarav',
    last_name: 'Sharma',
    branch_access_type: 'all',
    status: 'active',
    is_owner: true,
  },
  workspace_state: sampleWorkspaceState,
};

describe('institutes unit tests', () => {
  describe('schemas', () => {
    it('validates and normalizes public registration with only the 7 required fields', () => {
      const parsed = registerInstituteSchema.parse({
        first_name: '  Aarav ',
        last_name: ' Sharma ',
        email: ' INFO@Apex.COM ',
        phone: ' +91 (987) 654-3210 ',
        institute_name: '  Apex Coaching Academy ',
        city: ' Pune ',
        state: ' Maharashtra ',
      });

      expect(parsed).toEqual({
        first_name: 'Aarav',
        last_name: 'Sharma',
        email: 'info@apex.com',
        phone: '+919876543210',
        institute_name: 'Apex Coaching Academy',
        city: 'Pune',
        state: 'Maharashtra',
      });

      // Rejects passwords, branch config, or missing required fields
      expect(() =>
        registerInstituteSchema.parse({
          first_name: 'Aarav',
          last_name: 'Sharma',
          email: 'info@apex.com',
          phone: '+919876543210',
          institute_name: 'Apex',
          city: 'Pune',
          state: 'Maharashtra',
          password: 'Password123!',
        }),
      ).toThrow();

      expect(() =>
        registerInstituteSchema.parse({
          first_name: 'Aarav',
          last_name: 'Sharma',
          email: 'info@apex.com',
          phone: '+919876543210',
          institute_name: 'Apex',
          city: 'Pune',
          state: 'Maharashtra',
          default_branch: { name: 'Main' },
        }),
      ).toThrow();
    });

    it('supports lightweight prefilled setup and validates additional institute input', () => {
      expect(setupInstituteSchema.parse({})).toEqual({});
      expect(setupInstituteSchema.parse({ legal_name: '  Apex Pvt Ltd ', gstin: ' 27aabcu9603r1zm ' })).toEqual({
        legal_name: 'Apex Pvt Ltd',
        gstin: '27AABCU9603R1ZM',
      });

      expect(() => setupInstituteSchema.parse({ timezone: 'Mars/Olympus' })).toThrow();
      expect(() => setupInstituteSchema.parse({ currency: 'INVALID' })).toThrow();

      const add = createAdditionalInstituteSchema.parse({ name: 'Second Branch Institute' });
      expect(add.country_code).toBe('IN');
      expect(add.timezone).toBe('Asia/Kolkata');
      expect(add.currency).toBe('INR');
      expect(add.default_branch).toEqual({ name: 'Main Branch', code: 'MAIN' });
    });

    it('validates institute profile update, branding/settings structures, and rejects protected fields', () => {
      const valid = updateInstituteSchema.parse({
        name: '  Apex Institute Updated ',
        gstin: ' 27aabcu9603r1zm ',
        branding: {
          primary_color: ' #1a73e8 ',
          logo_url: 'https://cdn.example.com/logo.png',
          theme_mode: 'light',
        },
        settings: {
          academic: {
            academic_year_start_month: 6,
            working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
            default_class_duration_minutes: 90,
          },
          communication: {
            email_enabled: true,
            reply_to_email: ' SUPPORT@Apex.com ',
          },
          reminders: {
            fee_due_reminder_days_before: [7, 3, 1],
            attendance_absence_alert: true,
          },
          operations: {
            date_format: 'DD/MM/YYYY',
            time_format: '12h',
            student_code_prefix: ' std ',
          },
        },
      });

      expect(valid.name).toBe('Apex Institute Updated');
      expect(valid.branding?.primary_color).toBe('#1A73E8');
      expect(valid.settings?.communication?.reply_to_email).toBe('support@apex.com');
      expect(valid.settings?.operations?.student_code_prefix).toBe('STD');

      expect(() => updateInstituteSchema.parse({})).toThrow();
      expect(() => updateInstituteSchema.parse({ code: 'INST-HACK' })).toThrow();
      expect(() => updateInstituteSchema.parse({ slug: 'new-slug' })).toThrow();
      expect(() => updateInstituteSchema.parse({ owner_member_id: MEMBER_ID })).toThrow();
      expect(() => updateInstituteSchema.parse({ status: 'suspended' })).toThrow();
      expect(() =>
        updateInstituteSchema.parse({ branding: { primary_color: 'blue' } }),
      ).toThrow();
      expect(() =>
        updateInstituteSchema.parse({ branding: { logo_url: 'javascript:alert(1)' } }),
      ).toThrow();
      expect(() =>
        updateInstituteSchema.parse({ settings: { onboarding: { completed: false } } }),
      ).toThrow();
      expect(() =>
        updateInstituteSchema.parse({ settings: { arbitrary_key: true } }),
      ).toThrow();
    });
  });

  describe('subscription restriction middleware', () => {
    it('blocks business operations for unsubscribed institutes and allows active subscriptions', async () => {
      const blockedApp = express();
      blockedApp.post(
        '/v1/institutes/:instituteId/students',
        createSubscriptionMiddleware(() => false),
        (_req, res) => res.json({ data: { ok: true } }),
      );
      blockedApp.use(errorHandler);

      const denied = await request(blockedApp).post(`/v1/institutes/${INSTITUTE_ID}/students`);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

      const allowedApp = express();
      allowedApp.post(
        '/v1/institutes/:instituteId/students',
        createSubscriptionMiddleware(() => true),
        (_req, res) => res.json({ data: { ok: true } }),
      );
      allowedApp.use(errorHandler);

      const ok = await request(allowedApp).post(`/v1/institutes/${INSTITUTE_ID}/students`);
      expect(ok.status).toBe(200);
    });
  });

  describe('route authentication & endpoint contracts', () => {
    it('requires authentication on protected setup and workspace routes', async () => {
      const app = createApp();

      for (const reqPromise of [
        request(app).get('/v1/institutes/onboarding/status'),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/setup`).send({}),
        request(app).post('/v1/institutes').send({ name: 'Demo' }),
        request(app).get('/v1/institutes'),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}`),
      ]) {
        const res = await reqPromise;
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('wires registration, activation, setup, status, and entitlement-gated creation', async () => {
      const activeInstitute: InstituteWithMembership = {
        ...sampleInstitute,
        status: 'active',
        settings: { onboarding: { completed: true } },
      };

      const mockService: InstitutesService = {
        registerInstitute: async () => ({
          account: {
            id: AUTH_ID,
            email: 'owner@apex.test',
            phone: '+919876543210',
            email_verified_at: null,
            phone_verified_at: null,
            status: 'pending',
            last_login_at: null,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          institute: sampleInstitute,
          owner_membership: {
            id: MEMBER_ID,
            institute_id: INSTITUTE_ID,
            auth_id: AUTH_ID,
            first_name: 'Aarav',
            last_name: 'Sharma',
            email: 'owner@apex.test',
            phone: '+919876543210',
            avatar_url: null,
            date_of_birth: null,
            gender: null,
            address: null,
            branch_access_type: 'all',
            notification_preferences: {},
            status: 'active',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          default_branch: {
            id: BRANCH_ID,
            institute_id: INSTITUTE_ID,
            code: 'MAIN',
            name: 'Main Branch',
            email: 'owner@apex.test',
            phone: '+919876543210',
            address: null,
            city: 'Pune',
            state: 'Maharashtra',
            postal_code: null,
            is_default: true,
            status: 'active',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          roles: [],
          workspace_state: sampleWorkspaceState,
          activation_required: true,
        }),
        activateInstituteAccount: async () => ({
          account: {
            id: AUTH_ID,
            email: 'owner@apex.test',
            phone: '+919876543210',
            email_verified_at: '2026-12-01T00:00:00Z',
            phone_verified_at: null,
            status: 'active',
            last_login_at: '2026-12-01T00:00:00Z',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          access_token: 'jwt-token',
          token_type: 'Bearer',
          expires_in: 900,
          refresh_token: 'sc_ir_refresh',
          session: {
            id: '01950000-0000-7000-8000-000000000099',
            auth_id: AUTH_ID,
            ip_address: null,
            user_agent: null,
            created_at: '2026-12-01T00:00:00Z',
            last_used_at: '2026-12-01T00:00:00Z',
            expires_at: '2026-12-31T00:00:00Z',
            revoked_at: null,
          },
          setup_required: false,
          institutes: [sampleInstitute],
        }),
        resendActivation: async () => undefined,
        getOnboardingStatus: async () => ({
          account: {
            id: AUTH_ID,
            email: 'owner@apex.test',
            phone: '+919876543210',
            email_verified_at: '2026-12-01T00:00:00Z',
            phone_verified_at: null,
            status: 'active',
            last_login_at: '2026-12-01T00:00:00Z',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          setup_required: false,
          onboarding_completed: true,
          pending_institute: null,
          can_create_additional_institute: false,
          workspace_count: 1,
          workspaces: [sampleInstitute],
        }),
        completeSetup: async () => {
          throw new AppError(409, 'SETUP_ALREADY_COMPLETED', 'Institute setup has already been completed');
        },
        createAdditionalInstitute: async () => {
          throw new AppError(
            403,
            'SUBSCRIPTION_ENTITLEMENT_REQUIRED',
            'An active subscription with multi-institute entitlement is required',
          );
        },
        listForAccount: async () => ({
          institutes: [activeInstitute],
          pagination: { total: 1, limit: 50, offset: 0 },
        }),
        getForAccount: async () => activeInstitute,
        updateInstitute: async (_token, _authId, _instId, input) => ({
          ...activeInstitute,
          ...(input.name ? { name: input.name } : {}),
        }),
      };

      const app = createApp({
        institutesRouter: createInstitutesRouter({
          authMiddleware: stubAuth,
          contextMiddleware: (_req, _res, next) => next(),
          subscriptionMiddleware: (_req, _res, next) => next(),
          updatePermissionMiddleware: (_req, _res, next) => next(),
          service: mockService,
        }),
      });

      const regRes = await request(app).post('/v1/institutes/register').send({
        first_name: 'Aarav',
        last_name: 'Sharma',
        email: 'owner@apex.test',
        phone: '+919876543210',
        institute_name: 'Apex Academy',
        city: 'Pune',
        state: 'Maharashtra',
      });
      expect(regRes.status).toBe(201);
      expect(regRes.body).toEqual({
        data: {
          message: 'Registration successful. Please check your email to activate your account.',
        },
      });

      const actRes = await request(app)
        .post('/v1/institutes/activate')
        .send({ token: 'sc_act_token', password: 'Password123!' });
      expect(actRes.status).toBe(200);
      expect(actRes.body.data.setup_required).toBe(false);
      expect(actRes.body.data.access_token).toBe('jwt-token');

      const statusRes = await request(app).get('/v1/institutes/onboarding/status');
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.setup_required).toBe(false);
      expect(statusRes.body.data.pending_institute).toBeNull();

      const setupRes = await request(app).post(`/v1/institutes/${INSTITUTE_ID}/setup`).send({});
      expect(setupRes.status).toBe(409);
      expect(setupRes.body.error.code).toBe('SETUP_ALREADY_COMPLETED');

      const additionalDenied = await request(app)
        .post('/v1/institutes')
        .send({ name: 'Second Academy' });
      expect(additionalDenied.status).toBe(403);
      expect(additionalDenied.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

      const listRes = await request(app).get('/v1/institutes');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.institutes).toHaveLength(1);
      expect(listRes.body.pagination).toEqual({ total: 1, limit: 50, offset: 0 });

      const badIdRes = await request(app).get('/v1/institutes/not-a-uuid');
      expect(badIdRes.status).toBe(400);
      expect(badIdRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
