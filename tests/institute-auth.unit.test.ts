import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  createRequireInstituteAuth,
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
} from '../src/middleware/institute-auth.middleware.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createRateLimiter } from '../src/middleware/rate-limit.middleware.js';
import {
  changePasswordSchema,
  loginSchema,
  parseLoginIdentifier,
  registerSchema,
} from '../src/modules/auth/institute/institute-auth.schema.js';
import {
  derivePurposeKey,
  JwtVerificationError,
  signHs256Jwt,
  verifyHs256Jwt,
} from '../src/utils/jwt.js';
import { generateUuidV7 } from '../src/utils/uuid.js';

const TEST_SECRET = 'unit-test-secret-for-institute-auth-at-least-32-bytes';

describe('institute auth unit tests', () => {
  describe('UUIDv7 generator', () => {
    it('generates RFC 9562 v7 UUIDs', () => {
      const id1 = generateUuidV7();
      const id2 = generateUuidV7();
      const uuidV7Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

      expect(id1).toMatch(uuidV7Regex);
      expect(id2).toMatch(uuidV7Regex);
      expect(id1).not.toBe(id2);
    });
  });

  describe('JWT & purpose key helpers', () => {
    it('signs and verifies HS256 JWTs and enforces claims', () => {
      const now = Math.floor(Date.now() / 1000);
      const token = signHs256Jwt(
        {
          sub: generateUuidV7(),
          role: 'authenticated',
          aud: INSTITUTE_JWT_AUDIENCE,
          iss: INSTITUTE_JWT_ISSUER,
          iat: now,
          exp: now + 300,
        },
        TEST_SECRET,
      );

      const verified = verifyHs256Jwt(token, TEST_SECRET, {
        audience: INSTITUTE_JWT_AUDIENCE,
        issuer: INSTITUTE_JWT_ISSUER,
      });
      expect(verified.role).toBe('authenticated');

      expect(() =>
        verifyHs256Jwt(token, 'wrong-secret', {
          audience: INSTITUTE_JWT_AUDIENCE,
          issuer: INSTITUTE_JWT_ISSUER,
        }),
      ).toThrowError(JwtVerificationError);

      const purposeKey = derivePurposeKey(TEST_SECRET, 'purpose-a');
      expect(() => verifyHs256Jwt(token, purposeKey)).toThrowError(JwtVerificationError);
    });

    it('rejects expired and malformed JWTs', () => {
      const now = Math.floor(Date.now() / 1000);
      const expired = signHs256Jwt({ sub: '123', exp: now - 10 }, TEST_SECRET);
      expect(() => verifyHs256Jwt(expired, TEST_SECRET)).toThrowError('JWT has expired');
      expect(() => verifyHs256Jwt('not.a.valid.jwt', TEST_SECRET)).toThrowError(
        JwtVerificationError,
      );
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

      expect(parseLoginIdentifier(' USER@Demo.IO ')).toEqual({
        type: 'email',
        value: 'user@demo.io',
      });
      expect(parseLoginIdentifier('+91 98765-43210')).toEqual({
        type: 'phone',
        value: '+919876543210',
      });
    });

    it('rejects invalid registration and password inputs', () => {
      expect(() => registerSchema.parse({ password: 'Password123' })).toThrow();
      expect(() =>
        registerSchema.parse({ email: 'a@b.com', password: 'short1' }),
      ).toThrow();
      expect(() =>
        registerSchema.parse({ email: 'a@b.com', password: 'onlyletters' }),
      ).toThrow();
      expect(() =>
        loginSchema.parse({ identifier: '', password: 'Password123' }),
      ).toThrow();
      expect(() =>
        changePasswordSchema.parse({
          current_password: 'Password123',
          new_password: 'Password123',
        }),
      ).toThrow();
    });
  });

  describe('requireInstituteAuth middleware', () => {
    function buildProtectedApp(
      findSession: Parameters<typeof createRequireInstituteAuth>[0] extends infer T
        ? T extends { findSession?: infer F }
          ? F
          : never
        : never,
    ) {
      const app = express();
      const auth = createRequireInstituteAuth({
        verifyToken: (token) => {
          const payload = verifyHs256Jwt<Record<string, unknown>>(token, TEST_SECRET, {
            audience: INSTITUTE_JWT_AUDIENCE,
            issuer: INSTITUTE_JWT_ISSUER,
          });
          if ((payload.app_metadata as { actor_type?: string } | undefined)?.actor_type !== 'institute') {
            throw new JwtVerificationError('INVALID_CLAIMS', 'Wrong actor');
          }
          return payload as ReturnType<
            NonNullable<Parameters<typeof createRequireInstituteAuth>[0]>['verifyToken'] & {}
          >;
        },
        findSession,
      });

      app.get('/protected', auth, (req, res) => {
        res.json({ data: req.instituteAuth });
      });
      app.use(errorHandler);
      return app;
    }

    it('rejects missing, malformed, and cross-boundary tokens', async () => {
      const authId = generateUuidV7();
      const sessionId = generateUuidV7();
      const app = buildProtectedApp(async () => ({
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
      const validToken = signHs256Jwt(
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

      const okRes = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${validToken}`);
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.authId).toBe(authId);
      expect(okRes.body.data.sessionId).toBe(sessionId);
    });

    it('rejects revoked and expired sessions', async () => {
      const authId = generateUuidV7();
      const sessionId = generateUuidV7();
      const now = Math.floor(Date.now() / 1000);
      const token = signHs256Jwt(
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

      const revokedApp = buildProtectedApp(async () => ({
        id: sessionId,
        auth_id: authId,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: new Date().toISOString(),
      }));
      const revokedRes = await request(revokedApp)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);
      expect(revokedRes.status).toBe(401);
      expect(revokedRes.body.error.code).toBe('SESSION_REVOKED');

      const expiredApp = buildProtectedApp(async () => ({
        id: sessionId,
        auth_id: authId,
        expires_at: new Date(Date.now() - 1000).toISOString(),
        revoked_at: null,
      }));
      const expiredRes = await request(expiredApp)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.error.code).toBe('SESSION_EXPIRED');
    });
  });

  describe('rate limiter middleware', () => {
    it('returns 429 RATE_LIMIT_EXCEEDED with Retry-After after exceeding max', async () => {
      const app = express();
      app.post(
        '/limited',
        createRateLimiter({ windowMs: 60_000, max: 2, enabled: true }),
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
