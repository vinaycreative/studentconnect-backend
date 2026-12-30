import { describe, expect, it } from 'vitest';
import { validateTestEnvironmentMarker, validateTestTargetIdentity } from '../scripts/integration-test-env.mjs';

const status = {
  API_URL: 'http://127.0.0.1:55321',
  DB_URL: 'postgresql://postgres:test@127.0.0.1:55322/postgres',
  ANON_KEY: 'isolated-anon-key',
  SERVICE_ROLE_KEY: 'isolated-service-key',
  JWT_SECRET: 'isolated-jwt-secret',
};

describe('isolated integration test target safety', () => {
  it('accepts the dedicated loopback project with distinct API and database ports', () => {
    expect(validateTestTargetIdentity(status, {
      API_URL: 'http://127.0.0.1:54321', DB_URL: 'postgresql://postgres:dev@127.0.0.1:54322/postgres',
    })).toBe(true);
  });

  it('rejects missing test configuration before any database access', () => {
    expect(() => validateTestTargetIdentity({}, null)).toThrow('Dedicated test Supabase is unavailable');
  });

  it('rejects the development API or database target', () => {
    expect(() => validateTestTargetIdentity({ ...status, API_URL: 'http://127.0.0.1:54321' }, null)).toThrow('dedicated Supabase API');
    expect(() => validateTestTargetIdentity({ ...status, DB_URL: 'postgresql://postgres:dev@127.0.0.1:54322/postgres' }, null)).toThrow('dedicated PostgreSQL target');
  });

  it('rejects remote and production API targets', () => {
    expect(() => validateTestTargetIdentity({ ...status, API_URL: 'https://project.supabase.co' }, null)).toThrow('dedicated Supabase API');
  });

  it('rejects a target whose resolved URLs match the development project', () => {
    expect(() => validateTestTargetIdentity(status, status)).toThrow('matches the normal development Supabase instance');
  });

  it('rejects missing isolated credentials', () => {
    expect(() => validateTestTargetIdentity({ ...status, SERVICE_ROLE_KEY: '' }, null)).toThrow('credentials are unavailable');
  });

  it('requires the exact database identity marker and rejects missing or mismatched markers', () => {
    expect(validateTestEnvironmentMarker('studentconnect-backend-integration-v1')).toBe(true);
    expect(() => validateTestEnvironmentMarker(null)).toThrow('identity marker does not match');
    expect(() => validateTestEnvironmentMarker('studentconnect-backend')).toThrow('identity marker does not match');
  });

  it('uses isolated CLI targets and clears inherited development/provider credentials before fixtures', () => {
    if (process.env.TEST_MODE !== 'isolated') return;
    expect(process.env.SUPABASE_URL).toBe('http://127.0.0.1:55321');
    expect(process.env.DATABASE_URL).toContain(':55322/');
    expect(process.env.SUPABASE_SECRET_KEY).not.toBe('inherited-dev-sentinel');
    expect(process.env.RESEND_API_KEY).toBe('');
    expect(process.env.VERCEL_API_TOKEN).toBe('');
    expect(process.env.RAZORPAY_MODE).toBe('disabled');
  });
});
