import { describe } from 'vitest';
import { env } from '../../src/config/env.js';

export const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

export const describeLive = (() => {
  if (!hasLiveSupabase && process.env.REQUIRE_LIVE_SUPABASE === 'true') {
    throw new Error(
      'Integration tests require SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), and SUPABASE_JWT_SECRET to be configured.',
    );
  }
  return hasLiveSupabase ? describe : describe.skip;
})();
