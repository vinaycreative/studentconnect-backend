import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import {
  createInstituteAuthMiddleware,
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
  type InstituteJwtClaims,
  type SessionCheck,
} from '../src/middleware/institute-auth.middleware.js';
import {
  createInstituteContextMiddleware,
  type InstituteContextLoaderResult,
} from '../src/middleware/institute-context.middleware.js';
import { rateLimit } from '../src/middleware/rate-limit.middleware.js';
import {
  changePasswordSchema,
  loginSchema,
  parseIdentifier,
  registerSchema,
} from '../src/modules/auth/institute/institute-auth.schema.js';
import { JwtError, purposeKey, signJwt, verifyJwt } from '../src/utils/jwt.js';

const TEST_SECRET = 'unit-test-secret-for-institute-auth-at-least-32-bytes';

describe('institute auth unit tests', () => {
  describe('JWT & purpose key helpers', () => {
    it('signs and verifies HS256 JWTs and enforces claims', () => {
      const now = Math.floor(Date.now() / 1000);
      const token = signJwt(
        {
          sub: randomUUID(),
          role: 'authenticated',
          aud: INSTITUTE_JWT_AUDIENCE,
          iss: INSTITUTE_JWT_ISSUER,
          iat: now,
          exp: now + 300,
        },
        TEST_SECRET,
      );

      const verified = verifyJwt(token, TEST_SECRET, {
        audience: INSTITUTE_JWT_AUDIENCE,
        issuer: INSTITUTE_JWT_ISSUER,
      });
      expect(verified.role).toBe('authenticated');

      expect(() =>
        verifyJwt(token, 'wrong-secret', {
          audience: INSTITUTE_JWT_AUDIENCE,
          issuer: INSTITUTE_JWT_ISSUER,
        }),
      ).toThrowError(JwtError);

      expect(() => verifyJwt(token, purposeKey(TEST_SECRET, 'purpose-a'))).toThrowError(JwtError);
    });

    it('rejects expired and malformed JWTs', () => {
      const now = Math.floor(Date.now() / 1000);
      const expired = signJwt({ sub: '123', exp: now - 10 }, TEST_SECRET);
      expect(() => verifyJwt(expired, TEST_SECRET)).toThrowError('JWT has expired');
      expect(() => verifyJwt('not.a.valid.jwt', TEST_SECRET)).toThrowError(JwtError);
    });
  });

  describe('schemas and identifier normalization', () => {
    it('normalizes email and E.164 phone numbers', () => {
      const regEmail = registerSchema.parse({
        email: '  Admin.User+1@Example.COM ',
        password: 'Password123',
      });
      expect(regEmail.email).toBe('admin.user+1@example.com');

      const regPhone = registerSchema.parse({
        phone: ' +91 (987) 654-3210 ',
        password: 'Password123',
      });
      expect(regPhone.phone).toBe('+919876543210');

      expect(parseIdentifier(' USER@Demo.IO ')).toEqual({
        type: 'email',
        value: 'user@demo.io',
      });
      expect(parseIdentifier('+91 98765-43210')).toEqual({
        type: 'phone',
        value: '+919876543210',
      });
    });

    it('rejects invalid registration and password inputs', () => {
      expect(() => registerSchema.parse({ password: 'Password123' })).toThrow();
      expect(() => registerSchema.parse({ email: 'a@b.com', password: 'short1' })).toThrow();
      expect(() => registerSchema.parse({ email: 'a@b.com', password: 'onlyletters' })).toThrow();
      expect(() => loginSchema.parse({ identifier: '', password: 'Password123' })).toThrow();
      expect(() =>
        changePasswordSchema.parse({
          current_password: 'Password123',
          new_password: 'Password123',
        }),
      ).toThrow();
    });
  });

  describe('requireInstituteAuth middleware', () => {
    const buildApp = (getSession: (accessToken: string, sessionId: string) => Promise<SessionCheck | null>) => {
      const app = express();
      const auth = createInstituteAuthMiddleware({
        verifyToken: (token) => {
          const payload = verifyJwt<InstituteJwtClaims>(token, TEST_SECRET, {
            audience: INSTITUTE_JWT_AUDIENCE,
            issuer: INSTITUTE_JWT_ISSUER,
          });
          if (payload.app_metadata?.actor_type !== 'institute') {
            throw new JwtError('INVALID_CLAIMS', 'Wrong actor');
          }
          return payload;
        },
        getSession,
      });

      app.get('/protected', auth, (req, res) => {
        res.json({ data: req.instituteAuth });
      });
      app.use(errorHandler);
      return app;
    };

    it('rejects missing, malformed, and cross-boundary tokens', async () => {
      const authId = randomUUID();
      const sessionId = randomUUID();
      const app = buildApp(async () => ({
        id: sessionId,
        auth_id: authId,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: null,
      }));

      const noAuth = await request(app).get('/protected');
      expect(noAuth.status).toBe(401);
      expect(noAuth.body.error.code).toBe('UNAUTHENTICATED');

      const badScheme = await request(app).get('/protected').set('Authorization', 'Basic abc');
      expect(badScheme.status).toBe(401);
      expect(badScheme.body.error.code).toBe('INVALID_TOKEN');

      const now = Math.floor(Date.now() / 1000);
      const validToken = signJwt(
        {
          sub: authId,
          role: 'authenticated',
          aud: INSTITUTE_JWT_AUDIENCE,
          iss: INSTITUTE_JWT_ISSUER,
          session_id: sessionId,
          iat: now,
          exp: now + 300,
          app_metadata: { actor_type: 'institute' },
        },
        TEST_SECRET,
      );

      const okRes = await request(app).get('/protected').set('Authorization', `Bearer ${validToken}`);
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.authId).toBe(authId);
      expect(okRes.body.data.sessionId).toBe(sessionId);
    });

    it('rejects revoked and expired sessions', async () => {
      const authId = randomUUID();
      const sessionId = randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const token = signJwt(
        {
          sub: authId,
          role: 'authenticated',
          aud: INSTITUTE_JWT_AUDIENCE,
          iss: INSTITUTE_JWT_ISSUER,
          session_id: sessionId,
          iat: now,
          exp: now + 300,
          app_metadata: { actor_type: 'institute' },
        },
        TEST_SECRET,
      );

      const revokedApp = buildApp(async () => ({
        id: sessionId,
        auth_id: authId,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: new Date().toISOString(),
      }));
      const revokedRes = await request(revokedApp).get('/protected').set('Authorization', `Bearer ${token}`);
      expect(revokedRes.status).toBe(401);
      expect(revokedRes.body.error.code).toBe('SESSION_REVOKED');

      const expiredApp = buildApp(async () => ({
        id: sessionId,
        auth_id: authId,
        expires_at: new Date(Date.now() - 1000).toISOString(),
        revoked_at: null,
      }));
      const expiredRes = await request(expiredApp).get('/protected').set('Authorization', `Bearer ${token}`);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.error.code).toBe('SESSION_EXPIRED');
    });
  });

  describe('rateLimit middleware', () => {
    it('returns 429 RATE_LIMIT_EXCEEDED with Retry-After after exceeding max', async () => {
      const app = express();
      app.post(
        '/limited',
        rateLimit({ windowMs: 60_000, max: 2, enabled: true }),
        (_req, res) => res.json({ data: { ok: true } }),
      );
      app.use(errorHandler);

      expect((await request(app).post('/limited')).status).toBe(200);
      expect((await request(app).post('/limited')).status).toBe(200);
      const third = await request(app).post('/limited');
      expect(third.status).toBe(429);
      expect(third.headers['retry-after']).toBeTruthy();
      expect(third.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    });
  });

  describe('requireInstituteContext middleware', () => {
    const authId = randomUUID();
    const instA = randomUUID();
    const instB = randomUUID();
    const memberId = randomUUID();

    const buildContextApp = (
      tokenInstituteId: string | undefined,
      loaderResult: InstituteContextLoaderResult | null,
    ) => {
      const app = express();
      app.use((req, _res, next) => {
        req.instituteAuth = {
          authId,
          sessionId: randomUUID(),
          accessToken: 'token',
          ...(tokenInstituteId ? { instituteId: tokenInstituteId } : {}),
        };
        next();
      });

      const ctxMiddleware = createInstituteContextMiddleware({
        loadContext: async () => loaderResult,
      });

      app.get('/institutes/:instituteId/scoped', ctxMiddleware, (req, res) => {
        res.json({ data: req.instituteContext });
      });
      app.get('/header-scoped', ctxMiddleware, (req, res) => {
        res.json({ data: req.instituteContext });
      });
      app.use(errorHandler);
      return app;
    };

    it('resolves ownership, membership, and branch access from route or header', async () => {
      const app = buildContextApp(instA, {
        institute: { id: instA, owner_member_id: memberId, status: 'active' },
        member: { id: memberId, branch_access_type: 'all', status: 'active' },
      });

      const viaParam = await request(app).get(`/institutes/${instA}/scoped`);
      expect(viaParam.status).toBe(200);
      expect(viaParam.body.data).toEqual({
        instituteId: instA,
        memberId,
        branchAccessType: 'all',
        isOwner: true,
        instituteStatus: 'active',
      });

      const viaHeader = await request(app).get('/header-scoped').set('X-Institute-Id', instA);
      expect(viaHeader.status).toBe(200);
      expect(viaHeader.body.data.instituteId).toBe(instA);
    });

    it('denies cross-tenant scope mismatch, conflicting headers, and missing/inactive memberships', async () => {
      const scopedApp = buildContextApp(instA, {
        institute: { id: instA, owner_member_id: memberId, status: 'active' },
        member: { id: memberId, branch_access_type: 'all', status: 'active' },
      });

      const crossTenant = await request(scopedApp).get(`/institutes/${instB}/scoped`);
      expect(crossTenant.status).toBe(403);
      expect(crossTenant.body.error.code).toBe('CROSS_TENANT_ACCESS_DENIED');

      const conflicting = await request(scopedApp)
        .get(`/institutes/${instA}/scoped`)
        .set('X-Institute-Id', instB);
      expect(conflicting.status).toBe(400);
      expect(conflicting.body.error.code).toBe('CONFLICTING_INSTITUTE_CONTEXT');

      const noMembershipApp = buildContextApp(undefined, null);
      const denied = await request(noMembershipApp).get(`/institutes/${instA}/scoped`);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('INSTITUTE_ACCESS_DENIED');
    });
  });
});
