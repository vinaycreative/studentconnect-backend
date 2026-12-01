import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';
import type { Database } from '../types/supabase.js';

export type TypedSupabaseClient = SupabaseClient<Database>;

const CLIENT_AUTH_OPTIONS = {
  persistSession: false,
  autoRefreshToken: false,
} as const;

function requireSupabaseUrl(): string {
  if (!env.SUPABASE_URL) {
    throw new Error('SUPABASE_URL is not configured');
  }
  return env.SUPABASE_URL;
}

function requirePublishableKey(): string {
  if (!env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('SUPABASE_PUBLISHABLE_KEY is not configured');
  }
  return env.SUPABASE_PUBLISHABLE_KEY;
}

function requireSecretKey(): string {
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error('SUPABASE_SECRET_KEY is not configured');
  }
  return key;
}

/** Public-key client for auth verification and unauthenticated boundary operations. */
export function createPublicDbClient(): TypedSupabaseClient {
  return createClient<Database>(requireSupabaseUrl(), requirePublishableKey(), {
    auth: CLIENT_AUTH_OPTIONS,
  });
}

/** RLS-enforced client bound to a verified caller JWT (`authenticated` role). */
export function createUserDbClient(accessToken: string): TypedSupabaseClient {
  return createClient<Database>(requireSupabaseUrl(), requirePublishableKey(), {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: CLIENT_AUTH_OPTIONS,
  });
}

/**
 * Privileged server-side client that bypasses RLS.
 * Use strictly for isolated auth, onboarding RPCs, and internal platform operations.
 */
export function createServiceDbClient(): TypedSupabaseClient {
  return createClient<Database>(requireSupabaseUrl(), requireSecretKey(), {
    auth: CLIENT_AUTH_OPTIONS,
  });
}
