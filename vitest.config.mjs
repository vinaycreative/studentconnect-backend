import { defineConfig } from 'vitest/config';
import { isolatedVitestEnv } from './scripts/integration-test-env.mjs';

const mode = process.env.TEST_MODE;
const unit = mode === 'unit';
const remote = mode === 'remote';
const isolated = mode === 'isolated';

if (remote && process.env.ALLOW_REMOTE_TEST_CLEANUP !== 'I_ACCEPT_REMOTE_TEST_WRITES') {
  throw new Error('Remote integration tests require ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES');
}
if (!unit && !remote && !isolated) {
  throw new Error('Vitest requires TEST_MODE=unit or TEST_MODE=isolated. Use npm run test:unit or start the isolated test database with npm run test:db:start. Development database fallback is disabled.');
}

const unitEnv = {
  DISABLE_DOTENV: 'true', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '',
  SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_JWT_SECRET: '', SUPABASE_JWKS_URL: '', DATABASE_URL: '',
  SMTP_HOST: '127.0.0.1', SMTP_PORT: '2525', SMTP_USER: '', SMTP_PASS: '',
  SMTP_FROM: 'StudentConnect <no-reply@studentconnect.test>', RESEND_API_KEY: '', MSG91_AUTH_KEY: '',
  META_WHATSAPP_ACCESS_TOKEN: '', VERCEL_API_TOKEN: '', VERCEL_TEAM_ID: '', VERCEL_WEBSITE_PROJECT_ID: '',
  RAZORPAY_MODE: 'disabled', COMMUNICATION_CREDIT_PURCHASES_ENABLED: 'false',
  COMMUNICATION_WORKER_ENABLED: 'false', COMMUNICATION_SCHEDULER_ENABLED: 'false',
  COMMUNICATION_DELIVERY_WORKER_ENABLED: 'false', COMMUNICATION_CONSENT_KEY: '',
  COMMUNICATION_CREDENTIAL_KEY_VERSION: '', COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY: '',
  COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS: '', COMMUNICATION_SIMULATED_PROVIDERS_ENABLED: 'true',
};
const environment = unit ? unitEnv : isolated ? isolatedVitestEnv() : { REQUIRE_LIVE_SUPABASE: 'true' };
const scope = process.env.TEST_SCOPE;
const include = unit
  ? ['tests/*.unit.test.ts', 'tests/app.test.ts']
  : scope === 'integration'
    ? ['tests/**/*.integration.test.ts']
    : ['tests/**/*.test.ts'];

export default defineConfig({
  test: {
    fileParallelism: false,
    setupFiles: ['tests/helpers/environment-guard.ts'],
    env: { ...environment, LOG_LEVEL: 'silent', NODE_ENV: 'test' },
    include,
  },
});
