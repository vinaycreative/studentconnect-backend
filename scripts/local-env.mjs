import { execFileSync } from 'node:child_process';

export function localEnv(options = {}) {
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  if (new URL(status.API_URL).hostname !== '127.0.0.1') throw new Error('Expected local Supabase');
  for (const key of ['API_URL', 'ANON_KEY', 'SERVICE_ROLE_KEY', 'JWT_SECRET', 'DB_URL']) {
    if (!status[key]) throw new Error(`Local Supabase is missing ${key}`);
  }
  const preserveSmtp = Boolean(options.preserveSmtp && process.env.SMTP_HOST?.trim());
  const smtpDefaults = preserveSmtp
    ? {}
    : {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '54325',
        SMTP_SECURE: 'false',
        SMTP_USER: '',
        SMTP_PASS: '',
        SMTP_FROM: 'StudentConnect <no-reply@studentconnect.local>',
      };
  return {
    DISABLE_DOTENV: 'true', SUPABASE_URL: status.API_URL,
    SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY,
    SUPABASE_SECRET_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_JWT_SECRET: status.JWT_SECRET,
    SUPABASE_JWKS_URL: `${status.API_URL}/auth/v1/.well-known/jwks.json`,
    DATABASE_URL: status.DB_URL,
    ...smtpDefaults,
    MAILPIT_URL: status.MAILPIT_URL ?? 'http://127.0.0.1:54324',
  };
}
