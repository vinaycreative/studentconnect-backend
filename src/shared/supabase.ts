import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

function credentials() {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('Supabase is not configured for authenticated routes');
  }
  return { url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY };
}

/** For verifying an incoming access token against the Auth server. */
export function authClient(): SupabaseClient {
  const { url, key } = credentials();
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Use only after verifying the access token. RLS evaluates the caller's identity. */
export function userClient(accessToken: string): SupabaseClient {
  const { url, key } = credentials();
  return createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
