import { existsSync } from 'node:fs';
import { z } from 'zod';

// Load local .env automatically when runtime variables are not already injected (e.g. local dev/tests).
// Guard against missing optional env overrides in CI/test assertions without overwriting provided values.
if (
  process.env.DISABLE_DOTENV !== 'true' &&
  !process.env.SUPABASE_URL &&
  existsSync('.env') &&
  typeof process.loadEnvFile === 'function'
) {
  process.loadEnvFile('.env');
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  CORS_ORIGINS: z.string().default(""),
  SUPABASE_URL: z.url().optional().or(z.literal("")),
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_JWKS_URL: z.url().optional().or(z.literal("")),
  DATABASE_URL: z.string().optional(),
  SUPABASE_JWT_SECRET: z.string().optional(),
  INSTITUTE_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  INSTITUTE_REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(7776000).default(2592000),
  INSTITUTE_VERIFICATION_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  INSTITUTE_ACTIVATION_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
  INSTITUTE_ACTIVATION_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
  INSTITUTE_ACTIVATION_BASE_URL: z.string().min(1).default("http://localhost:3000/activate"),
  INSTITUTE_REFRESH_COOKIE_NAME: z.string().min(1).default("sc_institute_refresh"),
  PLATFORM_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  PLATFORM_REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(7776000).default(604800),
  PLATFORM_MFA_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(300),
  PLATFORM_ACTIVATION_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
  PLATFORM_REFRESH_COOKIE_NAME: z.string().min(1).default("sc_platform_refresh"),
  PLATFORM_MFA_ISSUER: z.string().min(1).default("StudentConnect"),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  throw new Error("Invalid environment configuration: " + z.prettifyError(parsed.error))
}

export const env = parsed.data
