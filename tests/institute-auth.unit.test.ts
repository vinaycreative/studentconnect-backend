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
});
