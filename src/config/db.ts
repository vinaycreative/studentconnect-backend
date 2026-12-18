import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { env } from "./env.js"
import type { Database } from "../types/supabase.js"
import { supabaseFetch } from "../shared/fetch-pool.js"

export type DbClient = SupabaseClient<Database>

const AUTH_OPTIONS = {
  persistSession: false,
  autoRefreshToken: false,
} as const

function getConfig(privileged: boolean): { url: string; key: string } {
  const url = env.SUPABASE_URL
  const key = privileged
    ? env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
    : env.SUPABASE_PUBLISHABLE_KEY

  if (!url || !key) {
    throw new Error(
      privileged
        ? "SUPABASE_URL and SUPABASE_SECRET_KEY must be configured"
        : "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured",
    )
  }

  return { url, key }
}

let cachedAdminClient: DbClient | undefined

/** RLS-enforced client scoped to a logged-in caller's verified JWT. */
export function userDb(accessToken: string): DbClient {
  const { url, key } = getConfig(false)
  return createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: supabaseFetch },
    auth: AUTH_OPTIONS,
  })
}

/** Privileged server client (bypasses RLS) for login, onboarding RPCs, and internal jobs. */
export function adminDb(): DbClient {
  if (!cachedAdminClient) {
    const { url, key } = getConfig(true)
    cachedAdminClient = createClient<Database>(url, key, {
      global: { fetch: supabaseFetch },
      auth: AUTH_OPTIONS,
    })
  }
  return cachedAdminClient
}
