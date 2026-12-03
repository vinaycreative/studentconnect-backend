import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPlatformAuthMiddleware, PLATFORM_JWT_AUDIENCE, PLATFORM_JWT_ISSUER, type PlatformJwtClaims } from '../src/middleware/platform-auth.middleware.js';
import { createRequirePlatformPermission } from '../src/middleware/platform-rbac.middleware.js';
import {
  createFeatureSchema,
  createPlanSchema,
  createPlanVersionSchema,
  setVersionEntitlementsSchema,
  updateDraftPlanVersionSchema,
  updatePlanSchema,
} from '../src/modules/platform/plans/plans.schema.js';
import {
  createPlatformFeaturesRouter,
  createPlatformPlansRouter,
  createPublicPlansRouter,
} from '../src/modules/platform/plans/plans.routes.js';
import type { PlansService } from '../src/modules/platform/plans/plans.service.js';
import { signJwt, verifyJwt } from '../src/utils/jwt.js';

const TEST_SECRET = 'unit-test-secret-for-platform-plans-at-least-32-bytes';

describe('platform plans & entitlements unit tests', () => {
  describe('Zod schema validation', () => {
    it('validates and normalizes plan and feature payloads', () => {
      const plan = createPlanSchema.parse({
        code: '  Starter_Plan ',
        name: 'Starter Plan',
        sort_order: 1,
      });
      expect(plan.code).toBe('starter_plan');
      expect(plan.status).toBe('active');

      expect(() => createPlanSchema.parse({ code: 'invalid code!', name: 'Bad' })).toThrow();
      expect(() => createPlanSchema.parse({ code: 'ok', name: 'Bad', sort_order: -1 })).toThrow();
      expect(() => updatePlanSchema.parse({})).toThrow();

      const limitFeature = createFeatureSchema.parse({
        key: '  SMS.Monthly_Limit ',
        name: 'SMS Quota',
        feature_type: 'limit',
        unit: 'messages',
      });
      expect(limitFeature.key).toBe('sms.monthly_limit');
      expect(limitFeature.unit).toBe('messages');

      expect(() =>
        createFeatureSchema.parse({
          key: 'sms.limit',
          name: 'SMS Limit',
          feature_type: 'limit',
        }),
      ).toThrow();

      expect(() =>
        createFeatureSchema.parse({
          key: 'sms.enabled',
          name: 'SMS Enabled',
          feature_type: 'boolean',
          unit: 'messages',
        }),
      ).toThrow();
    });

    it('validates plan versions, currency, price precision, and unique entitlements', () => {
      const f1 = randomUUID();
      const f2 = randomUUID();

      const version = createPlanVersionSchema.parse({
        billing_interval: 'monthly',
        price: '1499.50',
        currency: 'inr',
        trial_days: 14,
        entitlements: [
          { feature_id: f1, is_enabled: true, limit_value: 5 },
          { feature_id: f2, is_enabled: true, limit_value: null },
        ],
      });
      expect(version.currency).toBe('INR');
      expect(version.price).toBe(1499.5);

      expect(() =>
        createPlanVersionSchema.parse({
          billing_interval: 'monthly',
          price: 100.123,
        }),
      ).toThrow();

      expect(() =>
        setVersionEntitlementsSchema.parse({
          entitlements: [
            { feature_id: f1, is_enabled: true, limit_value: 1 },
            { feature_id: f1, is_enabled: true, limit_value: 2 },
          ],
        }),
      ).toThrow();

      expect(() => updateDraftPlanVersionSchema.parse({})).toThrow();
    });
  });

  describe('route RBAC and public surface isolation', () => {
    const authId = randomUUID();
    const sessionId = randomUUID();

    const makeAuthMiddleware = () =>
      createPlatformAuthMiddleware({
        verifyToken: (token) =>
          verifyJwt<PlatformJwtClaims>(token, TEST_SECRET, {
            audience: PLATFORM_JWT_AUDIENCE,
            issuer: PLATFORM_JWT_ISSUER,
          }),
        getSession: async (_t, id) => ({
          id,
          auth_id: authId,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          revoked_at: null,
        }),
      });

    const mintToken = () => {
      const now = Math.floor(Date.now() / 1000);
      return signJwt(
        {
          sub: authId,
          role: 'authenticated',
          aud: PLATFORM_JWT_AUDIENCE,
          iss: PLATFORM_JWT_ISSUER,
          session_id: sessionId,
          iat: now,
          exp: now + 300,
          app_metadata: { actor_type: 'platform' },
        },
        TEST_SECRET,
      );
    };

    const stubService = {
      listPlans: async () => ({ plans: [], pagination: { total: 0, limit: 25, offset: 0 } }),
      listFeatures: async () => ({ features: [], pagination: { total: 0, limit: 50, offset: 0 } }),
      listPublicPlans: async () => [
        {
          id: randomUUID(),
          code: 'growth',
          name: 'Growth',
          description: null,
          sort_order: 1,
          versions: [],
        },
      ],
    } as unknown as PlansService;

    it('denies unauthenticated and unauthorized platform users on admin routes while serving public /v1/plans', async () => {
      const denyPermission = createRequirePlatformPermission(['plans.manage'], {
        loadAuthorization: async () => ({
          roles: [{ id: randomUUID(), name: 'Support', system_key: 'support' }],
          permissions: ['support.manage'],
        }),
      });

      const allowPermission = createRequirePlatformPermission(['plans.manage'], {
        loadAuthorization: async () => ({
          roles: [{ id: randomUUID(), name: 'Admin', system_key: 'super_admin' }],
          permissions: ['plans.manage'],
        }),
      });

      const appDenied = createApp({
        platformPlansRouter: createPlatformPlansRouter({
          service: stubService,
          authMiddleware: makeAuthMiddleware(),
          permissionMiddleware: denyPermission,
        }),
        platformFeaturesRouter: createPlatformFeaturesRouter({
          service: stubService,
          authMiddleware: makeAuthMiddleware(),
          permissionMiddleware: denyPermission,
        }),
        publicPlansRouter: createPublicPlansRouter({
          service: stubService,
          rateLimitEnabled: false,
        }),
      });

      await request(appDenied).get('/v1/platform/plans').expect(401);
      await request(appDenied).get('/v1/platform/features').expect(401);

      const token = mintToken();
      const deniedPlans = await request(appDenied)
        .get('/v1/platform/plans')
        .set('Authorization', `Bearer ${token}`);
      expect(deniedPlans.status).toBe(403);
      expect(deniedPlans.body.error.code).toBe('PLATFORM_PERMISSION_DENIED');

      const deniedFeatures = await request(appDenied)
        .get('/v1/platform/features')
        .set('Authorization', `Bearer ${token}`);
      expect(deniedFeatures.status).toBe(403);

      const publicRes = await request(appDenied).get('/v1/plans');
      expect(publicRes.status).toBe(200);
      expect(publicRes.body.data.plans).toHaveLength(1);

      const appAllowed = createApp({
        platformPlansRouter: createPlatformPlansRouter({
          service: stubService,
          authMiddleware: makeAuthMiddleware(),
          permissionMiddleware: allowPermission,
        }),
      });

      const allowedRes = await request(appAllowed)
        .get('/v1/platform/plans')
        .set('Authorization', `Bearer ${token}`);
      expect(allowedRes.status).toBe(200);
    });
  });
});
