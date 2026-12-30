// Runs before any test module can create clients or register destructive cleanup.
if (process.env.TEST_MODE !== 'unit') {
  const { env } = await import('../../src/config/env.js');
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY ||
      !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) || !env.SUPABASE_JWT_SECRET) {
    throw new Error('Integration configuration is incomplete; refusing to skip suites');
  }
  const target = new URL(env.SUPABASE_URL);
  const isLoopback = target.hostname === '127.0.0.1' || target.hostname === 'localhost';
  if (!isLoopback &&
      !(process.env.TEST_MODE === 'remote' && process.env.ALLOW_REMOTE_TEST_CLEANUP === 'I_ACCEPT_REMOTE_TEST_WRITES')) {
    throw new Error('Remote test writes and cleanup are forbidden without explicit opt-in');
  }
  if (isLoopback && target.port === '54321' &&
      process.env.ALLOW_SHARED_LOCAL_TEST_WRITES !== 'I_ACCEPT_LOCAL_DEV_TEST_WRITES') {
    throw new Error('Shared local development Supabase writes (port 54321) are blocked to prevent immutable fixture pollution; use TEST_MODE=isolated with a dedicated test instance or ALLOW_SHARED_LOCAL_TEST_WRITES=I_ACCEPT_LOCAL_DEV_TEST_WRITES');
  }
  if (process.env.TEST_MODE === 'isolated' && process.env.INTEGRATION_TEST_ENVIRONMENT_ID !== 'studentconnect-backend-integration-v1') {
    throw new Error('Isolated integration environment identity is missing or invalid; aborting before test modules are loaded.');
  }
}
export {};
