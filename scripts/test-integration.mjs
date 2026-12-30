import { spawnSync } from 'node:child_process';
import { isolatedVitestEnv } from './integration-test-env.mjs';

const scope = process.argv[2] ?? 'integration';
if (!['integration', 'all', 'e2e'].includes(scope)) throw new Error('Expected integration, all, or e2e test scope.');
const env = {
  ...process.env,
  ...isolatedVitestEnv(),
  TEST_SCOPE: scope === 'integration' ? 'integration' : '',
};
for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM',
  'RESEND_API_KEY', 'MSG91_AUTH_KEY', 'META_WHATSAPP_ACCESS_TOKEN', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']) {
  if (key.startsWith('SMTP_') || key.endsWith('_KEY') || key.includes('SECRET') || key.includes('TOKEN')) delete env[key];
}
Object.assign(env, isolatedVitestEnv());
const args = ['node_modules/vitest/vitest.mjs', 'run', '--fileParallelism=false'];
if (scope === 'e2e') args.push('tests/milestone-01-e2e.integration.test.ts');
const result = spawnSync(process.execPath, args, { stdio: 'inherit', env });
process.exit(result.status ?? 1);
