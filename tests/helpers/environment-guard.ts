// Runs before any test module can create clients or register destructive cleanup.
import { afterAll } from 'vitest';

if (process.env.TEST_MODE !== 'unit') {
  const { env } = await import('../../src/config/env.js');
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY ||
      !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) || !env.SUPABASE_JWT_SECRET) {
    throw new Error('Integration configuration is incomplete; refusing to skip suites');
  }
  const target = new URL(env.SUPABASE_URL);
  if (target.hostname !== '127.0.0.1' && target.hostname !== 'localhost' &&
      !(process.env.TEST_MODE === 'remote' && process.env.ALLOW_REMOTE_TEST_CLEANUP === 'I_ACCEPT_REMOTE_TEST_WRITES')) {
    throw new Error('Remote test writes and cleanup are forbidden without explicit opt-in');
  }

  // Integration fixtures create active plans to exercise real entitlement and
  // subscription flows. Retire plans created during this test file so they
  // cannot accumulate in the public catalog.
  if (target.hostname === '127.0.0.1' || target.hostname === 'localhost') {
    const testFileStartedAt = new Date(Date.now() - 1_000).toISOString();
    afterAll(async () => {
      const { adminDb } = await import('../../src/config/db.js');
      const db = adminDb();
      const { data: plans, error: findError } = await db
        .from('platform_plans')
        .select('id')
        .gte('created_at', testFileStartedAt)
        .eq('status', 'active');
      if (findError) throw new Error(`Test plan cleanup lookup failed (${findError.code ?? 'DB_ERROR'})`);
      const planIds = (plans ?? []).map((plan) => plan.id);
      if (planIds.length === 0) return;
      const { error: archiveError } = await db
        .from('platform_plans')
        .update({ status: 'archived' })
        .in('id', planIds);
      if (archiveError) throw new Error(`Test plan cleanup failed (${archiveError.code ?? 'DB_ERROR'})`);
    });
  }
}
export {};
