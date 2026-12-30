import { defineConfig } from 'vitest/config';
import { localEnv } from './scripts/local-env.mjs';

const unit = process.env.TEST_MODE === 'unit';
const remote = process.env.TEST_MODE === 'remote';
const isolated = process.env.TEST_MODE === 'isolated';
if (remote && process.env.ALLOW_REMOTE_TEST_CLEANUP !== 'I_ACCEPT_REMOTE_TEST_WRITES') {
  throw new Error('Remote integration tests require ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES');
}
if (isolated && !process.env.SUPABASE_URL) {
  throw new Error('Isolated integration tests (TEST_MODE=isolated) require explicit SUPABASE_URL, keys, and DATABASE_URL for the dedicated test instance');
}
if (
  !unit &&
  !remote &&
  !isolated &&
  process.env.ALLOW_SHARED_LOCAL_TEST_WRITES !== 'I_ACCEPT_LOCAL_DEV_TEST_WRITES'
) {
  throw new Error(
    'Refusing to run live integration tests against the shared local development database (which accumulates immutable plan/subscription/trial fixtures). Use TEST_MODE=unit for unit tests, TEST_MODE=isolated with a dedicated test Supabase instance, or set ALLOW_SHARED_LOCAL_TEST_WRITES=I_ACCEPT_LOCAL_DEV_TEST_WRITES only if you intentionally want to write to the shared local dev DB.'
  );
}
const environment = unit
  ? { DISABLE_DOTENV: 'true', SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_JWT_SECRET: '', DATABASE_URL: '' }
  : remote || isolated
    ? { REQUIRE_LIVE_SUPABASE: 'true' }
    : { ...localEnv(), REQUIRE_LIVE_SUPABASE: 'true' };
export default defineConfig({ test: {
  fileParallelism: false,
  setupFiles: ['tests/helpers/environment-guard.ts'],
  env: { ...environment, NODE_ENV: 'test' },
  include: unit ? ['tests/*.unit.test.ts', 'tests/app.test.ts'] : ['tests/**/*.test.ts'],
} });
