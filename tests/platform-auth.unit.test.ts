import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { SessionCheckRecord } from '../src/middleware/auth-helpers.js';
import { AppError, errorHandler } from '../src/middleware/error.middleware.js';
import {
  createPlatformAuthMiddleware,
  PLATFORM_JWT_AUDIENCE,
  PLATFORM_JWT_ISSUER,
  type PlatformJwtClaims,
} from '../src/middleware/platform-auth.middleware.js';
import {
  createRequireAnyPlatformPermission,
  createRequirePlatformPermission,
} from '../src/middleware/platform-rbac.middleware.js';
import {
  createPlatformAccountSchema,
  createPlatformRoleSchema,
  platformLoginSchema,
  platformMfaVerifySchema,
  platformOnboardingCompleteSchema,
  updatePlatformRoleSchema,
} from '../src/modules/auth/platform/platform-auth.schema.js';
import { purposeKey, signJwt, verifyJwt } from '../src/utils/jwt.js';
import {
  buildTotpUri,
  computeTotpCode,
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecret,
  verifyTotpCode,
} from '../src/utils/totp.js';

const TEST_SECRET = 'unit-test-secret-for-platform-auth-at-least-32-bytes';

describe('platform auth & RBAC unit tests', () => {
  describe('TOTP and AES-256-GCM MFA helpers', () => {
    it('generates valid base32 TOTP secrets, builds otpauth URIs, and verifies ±1 step codes', () => {
      const secret = generateTotpSecret();
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);

      const uri = buildTotpUri({
        secret,
        accountName: 'admin@studentconnect.local',
        issuer: 'StudentConnect',
      });
      expect(uri).toContain('otpauth://totp/');
      expect(uri).toContain(`secret=${secret}`);
      expect(uri).toContain('issuer=StudentConnect');

      const now = 1_765_000_000;
      const currentCode = computeTotpCode(secret, Math.floor(now / 30));
      const prevCode = computeTotpCode(secret, Math.floor(now / 30) - 1);
      const staleCode = computeTotpCode(secret, Math.floor(now / 30) - 3);

      expect(verifyTotpCode(secret, currentCode, { nowSeconds: now })).toBe(true);
      expect(verifyTotpCode(secret, prevCode, { nowSeconds: now })).toBe(true);
      expect(verifyTotpCode(secret, staleCode, { nowSeconds: now })).toBe(false);
      expect(verifyTotpCode(secret, 'abcdef', { nowSeconds: now })).toBe(false);
    });

    it('encrypts and decrypts MFA secrets and rejects tampered ciphertext', () => {
      const key = purposeKey(TEST_SECRET, 'mfa-secret-key');
      const secret = generateTotpSecret();
      const encrypted = encryptMfaSecret(secret, key);

      expect(encrypted.startsWith('v1:')).toBe(true);
      expect(decryptMfaSecret(encrypted, key)).toBe(secret);

      const tampered = `${encrypted.slice(0, -2)}AA`;
      expect(() => decryptMfaSecret(tampered, key)).toThrow();
      expect(() => decryptMfaSecret(encrypted, randomBytes(32))).toThrow();
    });
  });

  describe('schemas', () => {
    it('normalizes emails and validates MFA codes and role inputs', () => {
      const login = platformLoginSchema.parse({
        email: '  Admin@StudentConnect.IO ',
        password: 'Password123',
      });
      expect(login.email).toBe('admin@studentconnect.io');

      expect(
        platformMfaVerifySchema.parse({ mfa_token: 'tok', code: ' 123456 ' }).code,
      ).toBe('123456');

      expect(() => platformMfaVerifySchema.parse({ mfa_token: 'tok', code: '12345' })).toThrow();
      expect(() =>
        platformOnboardingCompleteSchema.parse({ token: 'tok', password: 'short' }),
      ).toThrow();
      expect(() =>
        createPlatformAccountSchema.parse({
          first_name: 'Maya',
          email: 'maya@example.com',
          role_ids: [],
        }),
      ).toThrow();
      expect(() => createPlatformRoleSchema.parse({ name: 'A' })).toThrow();
      expect(() => updatePlatformRoleSchema.parse({})).toThrow();
    });
  });

  describe('requirePlatformAuth middleware', () => {
    const buildApp = (
      getSession: (accessToken: string, sessionId: string) => Promise<SessionCheckRecord | null>,
    ) => {
      const app = express();
      const auth = createPlatformAuthMiddleware({
        verifyToken: (token) => {
          const payload = verifyJwt<PlatformJwtClaims>(token, TEST_SECRET, {
            audience: PLATFORM_JWT_AUDIENCE,
            issuer: PLATFORM_JWT_ISSUER,
          });
          if (payload.app_metadata?.actor_type !== 'platform') {
            throw new AppError(401, 'INVALID_TOKEN', 'Wrong actor');
          }
          return payload;
        },
        getSession,
      });
      app.get('/protected', auth, (req, res) => {
        res.json({ data: { authId: req.platformAuth?.authId, sessionId: req.platformAuth?.sessionId } });
      });
      app.use(errorHandler);
      return app;
    };

    const mintPlatformToken = (authId: string, sessionId: string, actorType = 'platform') => {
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
          app_metadata: { actor_type: actorType },
        },
        TEST_SECRET,
      );
    };

    it('accepts valid platform JWT with active session and rejects institute tokens', async () => {
      const authId = randomUUID();
      const sessionId = randomUUID();
      const app = buildApp(async (_t, id) => ({
        id,
        auth_id: authId,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: null,
      }));

      const okRes = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${mintPlatformToken(authId, sessionId, 'platform')}`);
      expect(okRes.status).toBe(200);
      expect(okRes.body.data).toEqual({ authId, sessionId });

      const instituteRes = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${mintPlatformToken(authId, sessionId, 'institute')}`);
      expect(instituteRes.status).toBe(401);
    });

    it('rejects revoked or expired platform sessions', async () => {
      const authId = randomUUID();
      const sessionId = randomUUID();
      const revokedApp = buildApp(async (_t, id) => ({
        id,
        auth_id: authId,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: new Date().toISOString(),
      }));

      const revokedRes = await request(revokedApp)
        .get('/protected')
        .set('Authorization', `Bearer ${mintPlatformToken(authId, sessionId)}`);
      expect(revokedRes.status).toBe(401);
      expect(revokedRes.body.error.code).toBe('SESSION_REVOKED');
    });
  });

  describe('requirePlatformPermission middleware', () => {
    it('enforces required permissions and caches resolved RBAC on request', async () => {
      let loadCalls = 0;
      const app = express();
      app.use((req, _res, next) => {
        req.platformAuth = {
          authId: randomUUID(),
          sessionId: randomUUID(),
          accessToken: 'tok',
        };
        next();
      });

      const loadAuthorization = async () => {
        loadCalls += 1;
        return {
          roles: [{ id: randomUUID(), name: 'Operations', system_key: 'operations' }],
          permissions: ['platform.auth.manage'],
        };
      };

      app.get(
        '/manage-auth',
        createRequirePlatformPermission(['platform.auth.manage'], { loadAuthorization }),
        createRequireAnyPlatformPermission(['platform.auth.manage', 'platform.roles.manage'], {
          loadAuthorization,
        }),
        (_req, res) => res.json({ data: { ok: true } }),
      );

      app.get(
        '/manage-roles',
        createRequirePlatformPermission(['platform.roles.manage'], { loadAuthorization }),
        (_req, res) => res.json({ data: { ok: true } }),
      );
      app.use(errorHandler);

      const allowed = await request(app).get('/manage-auth');
      expect(allowed.status).toBe(200);
      expect(loadCalls).toBe(1);

      const denied = await request(app).get('/manage-roles');
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('PLATFORM_PERMISSION_DENIED');
    });
  });

  describe('public registration prohibition', () => {
    it('does not expose any public /v1/auth/platform/register endpoint', async () => {
      const app = createApp();
      const res = await request(app).post('/v1/auth/platform/register').send({
        email: 'attacker@example.com',
        password: 'Password123!',
      });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });
});
