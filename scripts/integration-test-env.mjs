import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TEST_PROJECT_ID = 'studentconnect-backend-integration';
export const TEST_ENVIRONMENT_ID = 'studentconnect-backend-integration-v1';
export const TEST_WORKDIR = resolve(repoRoot, '.local/integration-supabase');
const testSupabaseDir = resolve(TEST_WORKDIR, 'supabase');
const apiPort = '55321';
const dbPort = '55322';

function runSupabase(args, workdir = TEST_WORKDIR) {
  return execFileSync('supabase', [...args, '--workdir', workdir], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function prepareTestProject() {
  mkdirSync(testSupabaseDir, { recursive: true });
  const source = readFileSync(resolve(repoRoot, 'supabase/config.toml'), 'utf8');
  const replacements = [
    [/project_id = "studentconnect-backend"/, `project_id = "${TEST_PROJECT_ID}"`],
    [/port = 54321(?=\n)/, `port = ${apiPort}`],
    [/port = 54322(?=\n)/, `port = ${dbPort}`],
    [/shadow_port = 54320/, 'shadow_port = 55320'],
    [/port = 54329(?=\n)/, 'port = 55329'],
    [/port = 54323(?=\n)/, 'port = 55323'],
    [/port = 54324(?=\n)/, 'port = 55324'],
    [/smtp_port = 54325/, 'smtp_port = 55325'],
    [/port = 54327(?=\n)/, 'port = 55327'],
    [/\[db\.seed\](?:(?!\n\[).)*?enabled = false(?:(?!\n\[).)*?sql_paths = \["\.\/seed.sql"\]/s,
      '[db.seed]\nenabled = true\nsql_paths = ["./integration-test-seed.sql"]'],
  ];
  let config = source;
  for (const [pattern, replacement] of replacements) {
    if (!pattern.test(config)) throw new Error(`Cannot safely derive isolated Supabase config: missing ${pattern}`);
    config = config.replace(pattern, replacement);
  }
  writeFileSync(resolve(testSupabaseDir, 'config.toml'), config, { mode: 0o600 });
  writeFileSync(resolve(testSupabaseDir, 'integration-test-seed.sql'),
    `create table if not exists private.integration_test_environment (environment_id text primary key, created_at timestamptz not null default now());\n` +
    `insert into private.integration_test_environment(environment_id) values ('${TEST_ENVIRONMENT_ID}') on conflict (environment_id) do nothing;\n`,
    { mode: 0o600 });

  const migrationsLink = resolve(testSupabaseDir, 'migrations');
  const sourceMigrations = resolve(repoRoot, 'supabase/migrations');
  if (existsSync(migrationsLink)) {
    const link = execFileSync('readlink', [migrationsLink], { encoding: 'utf8' }).trim();
    if (resolve(dirname(migrationsLink), link) !== sourceMigrations) {
      throw new Error('Refusing to use isolated test workdir with an unexpected migrations path');
    }
  } else {
    symlinkSync(sourceMigrations, migrationsLink, 'dir');
  }
}

export function readTestStatus() {
  prepareTestProject();
  try {
    return JSON.parse(runSupabase(['status', '--output', 'json']));
  } catch {
    throw new Error('Dedicated integration Supabase is unavailable. Start it with npm run test:db:start; no test writes were attempted.');
  }
}

function readDevelopmentStatus() {
  try {
    return JSON.parse(runSupabase(['status', '--output', 'json'], repoRoot));
  } catch {
    return null;
  }
}

export function assertTestTarget(status, { requireMarker = true } = {}) {
  validateTestTargetIdentity(status, readDevelopmentStatus());
  if (requireMarker) {
    const container = `supabase_db_${TEST_PROJECT_ID}`;
    let marker;
    try {
      marker = execFileSync('docker', ['exec', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c',
        `select environment_id from private.integration_test_environment where environment_id = '${TEST_ENVIRONMENT_ID}'`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch {
      throw new Error('Dedicated database identity marker is missing or unavailable. Run npm run test:db:reset; no test writes were attempted.');
    }
    validateTestEnvironmentMarker(marker);
  }
  return {
    DISABLE_DOTENV: 'true',
    TEST_MODE: 'isolated',
    INTEGRATION_TEST_ENVIRONMENT_ID: TEST_ENVIRONMENT_ID,
    SUPABASE_URL: status.API_URL,
    SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY,
    SUPABASE_SECRET_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_JWT_SECRET: status.JWT_SECRET,
    SUPABASE_JWKS_URL: `${status.API_URL}/auth/v1/.well-known/jwks.json`,
    DATABASE_URL: status.DB_URL,
    SMTP_HOST: '127.0.0.1', SMTP_PORT: '55325', SMTP_SECURE: 'false', SMTP_USER: '', SMTP_PASS: '',
    SMTP_FROM: 'StudentConnect <no-reply@studentconnect.test>',
    MAILPIT_URL: 'http://127.0.0.1:55324',
    VERCEL_API_TOKEN: '', VERCEL_TEAM_ID: '', VERCEL_WEBSITE_PROJECT_ID: '',
    RAZORPAY_MODE: 'disabled', COMMUNICATION_CREDIT_PURCHASES_ENABLED: 'false',
    COMMUNICATION_WORKER_ENABLED: 'false', COMMUNICATION_SCHEDULER_ENABLED: 'false',
    COMMUNICATION_DELIVERY_WORKER_ENABLED: 'false', COMMUNICATION_CONSENT_KEY: '',
    COMMUNICATION_CREDENTIAL_KEY_VERSION: '', COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY: '',
    COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS: '', COMMUNICATION_SIMULATED_PROVIDERS_ENABLED: 'true',
    RESEND_API_KEY: '', MSG91_AUTH_KEY: '', META_WHATSAPP_ACCESS_TOKEN: '',
  };
}

export function validateTestEnvironmentMarker(marker) {
  if (marker !== TEST_ENVIRONMENT_ID) throw new Error('Dedicated database identity marker does not match the authorized integration environment.');
  return true;
}

export function validateTestTargetIdentity(status, dev) {
  if (!status?.API_URL || !status?.DB_URL) throw new Error('Dedicated test Supabase is unavailable; run npm run test:db:start.');
  const api = new URL(status.API_URL ?? '');
  const database = new URL(status.DB_URL ?? '');
  if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(api.hostname) || api.port !== apiPort) {
    throw new Error('Integration tests require the dedicated Supabase API at 127.0.0.1:55321. Start it with npm run test:db:start.');
  }
  if (!['127.0.0.1', 'localhost'].includes(database.hostname) || database.port !== dbPort) {
    throw new Error('Integration tests require the dedicated PostgreSQL target at 127.0.0.1:55322.');
  }
  if (dev && (status.API_URL === dev.API_URL || status.DB_URL === dev.DB_URL)) {
    throw new Error('Refusing integration test target: it matches the normal development Supabase instance.');
  }
  if (!status.ANON_KEY || !status.SERVICE_ROLE_KEY || !status.JWT_SECRET) {
    throw new Error('Dedicated test Supabase credentials are unavailable; refusing integration test setup.');
  }
  return true;
}

export function startTestProject() {
  prepareTestProject();
  runSupabase(['start']);
  const status = readTestStatus();
  assertTestTarget(status, { requireMarker: false });
  try {
    assertTestTarget(status, { requireMarker: true });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('identity marker is missing or unavailable')) throw error;
    resetTestProject();
  }
}

export function resetTestProject() {
  const status = readTestStatus();
  assertTestTarget(status, { requireMarker: false });
  runSupabase(['db', 'reset', '--local', '--yes']);
  assertTestTarget(readTestStatus(), { requireMarker: true });
}

export function stopTestProject() {
  const status = readTestStatus();
  assertTestTarget(status, { requireMarker: false });
  runSupabase(['stop', '--project-id', TEST_PROJECT_ID]);
}

export function isolatedVitestEnv() {
  const status = readTestStatus();
  return assertTestTarget(status, { requireMarker: true });
}
