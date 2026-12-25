import { existsSync } from "node:fs"
import { z } from "zod"

const optionalHttpUrl = z
  .string()
  .refine((value) => {
    if (value === "") return true

    try {
      const url = new URL(value)
      return url.protocol === "http:" || url.protocol === "https:"
    } catch {
      return false
    }
  }, "must be a valid HTTP or HTTPS URL")
  .optional()

const optionalTrimmedString = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().min(1).optional(),
)

const smtpPortSchema = z.preprocess(
  (value) => (value === "" || value === undefined ? undefined : value),
  z.coerce.number().int().min(1).max(65535).default(587),
)

const smtpSecureSchema = z.preprocess(
  (value) => (value === "" || value === undefined ? false : value),
  z.union([z.boolean(), z.enum(["true", "false", "1", "0"])]).transform((value) => {
    if (typeof value === "boolean") return value
    return value === "true" || value === "1"
  }),
)

const smtpFromSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().min(1).default("StudentConnect <no-reply@studentconnect.local>"),
)

// Load local .env automatically when runtime variables are not already injected (e.g. local dev/tests).
// Guard against missing optional env overrides in CI/test assertions without overwriting provided values.
if (
  process.env.DISABLE_DOTENV !== "true" &&
  !process.env.SUPABASE_URL &&
  existsSync(".env") &&
  typeof process.loadEnvFile === "function"
) {
  process.loadEnvFile(".env")
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  CORS_ORIGINS: z.string().default(""),
  WEBSITE_BASE_DOMAIN: z.string().min(1).default("studentconnect.com"),
  WEBSITE_PREVIEW_ORIGIN: z.string().url().refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash
  }, "must be an origin without credentials, path, query or fragment").default("http://localhost:3002"),
  WEBSITE_RESERVED_DOMAINS: z.string().default("crm.studentconnect.com,student.studentconnect.com,api.studentconnect.com"),
  VERCEL_API_TOKEN: optionalTrimmedString,
  VERCEL_TEAM_ID: optionalTrimmedString,
  VERCEL_WEBSITE_PROJECT_ID: optionalTrimmedString,
  SUPABASE_URL: optionalHttpUrl,
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_JWKS_URL: optionalHttpUrl,
  DATABASE_URL: z.string().optional(),
  SUPABASE_JWT_SECRET: z.string().optional(),
  INSTITUTE_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  INSTITUTE_REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .max(7776000)
    .default(2592000),
  INSTITUTE_VERIFICATION_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .default(900),
  INSTITUTE_ACTIVATION_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
  INSTITUTE_ACTIVATION_RESEND_COOLDOWN_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(3600)
    .default(60),
  INSTITUTE_ACTIVATION_BASE_URL: z.string().min(1).default("http://localhost:3000/activate"),
  INSTITUTE_PASSWORD_RESET_TTL_SECONDS: z.coerce.number().int().min(300).max(86400).default(3600),
  INSTITUTE_PASSWORD_RESET_BASE_URL: z.string().min(1).default("http://localhost:3000/reset-password"),
  INSTITUTE_REFRESH_COOKIE_NAME: z.string().min(1).default("sc_institute_refresh"),
  STUDENT_REFRESH_COOKIE_NAME: z.string().min(1).default("sc_student_refresh"),
  PLATFORM_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  PLATFORM_REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .max(7776000)
    .default(604800),
  PLATFORM_MFA_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(300),
  PLATFORM_ACTIVATION_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
  PLATFORM_REFRESH_COOKIE_NAME: z.string().min(1).default("sc_platform_refresh"),
  PLATFORM_MFA_ISSUER: z.string().min(1).default("StudentConnect"),
  // SMTP email delivery settings
  SMTP_HOST: optionalTrimmedString,
  SMTP_PORT: smtpPortSchema,
  SMTP_SECURE: smtpSecureSchema,
  SMTP_USER: optionalTrimmedString,
  SMTP_PASS: optionalTrimmedString,
  SMTP_FROM: smtpFromSchema,
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  throw new Error("Invalid environment configuration: " + z.prettifyError(parsed.error))
}

export const env = parsed.data

if (env.NODE_ENV === "production" && new URL(env.WEBSITE_PREVIEW_ORIGIN).protocol !== "https:") {
  throw new Error("WEBSITE_PREVIEW_ORIGIN must use HTTPS in production")
}
