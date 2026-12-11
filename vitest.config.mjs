import { defineConfig } from 'vitest/config';
import { localEnv } from './scripts/local-env.mjs';

const unit = process.env.TEST_MODE === 'unit';
const remote = process.env.TEST_MODE === 'remote';
if (remote && process.env.ALLOW_REMOTE_TEST_CLEANUP !== 'I_ACCEPT_REMOTE_TEST_WRITES') {
  throw new Error('Remote integration tests require ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES');
}
const environment = unit ? { DISABLE_DOTENV: 'true', SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_JWT_SECRET: '', DATABASE_URL: '' } : remote ? { REQUIRE_LIVE_SUPABASE: 'true' } : { ...localEnv(), REQUIRE_LIVE_SUPABASE: 'true' };
export default defineConfig({ test: {
  fileParallelism: false,
  setupFiles: ['tests/helpers/environment-guard.ts'],
  env: { ...environment, NODE_ENV: 'test' },
  include: unit ? ['tests/*.unit.test.ts', 'tests/app.test.ts'] : ['tests/**/*.test.ts'],
} });
