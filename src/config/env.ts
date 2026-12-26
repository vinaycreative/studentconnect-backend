import { existsSync } from "node:fs"
import { isIP } from "node:net"
import { domainToASCII } from "node:url"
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

const websitePortSchema = z.preprocess(
  (value) => (value === "" || value === undefined ? undefined : value),
  z.coerce.number().int().min(1).max(65535).optional(),
)

const configuredHostname = (raw: string): string | null => {
  if (!raw || raw.trim() !== raw || /[\s/:?#*@\\]/.test(raw)) return null
  const candidate = domainToASCII(raw.toLowerCase().replace(/\.$/, ""))
  if (!candidate || isIP(candidate) !== 0) return null
  const labels = candidate.split(".")
  if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null
  return candidate
}

const websiteBaseDomainSchema = z.string().trim().min(1).transform((raw, context) => {
  const candidate = configuredHostname(raw)
  if (!candidate || (candidate !== "localhost" && !candidate.includes("."))) {
    context.addIssue({ code: "custom", message: "must be a hostname without protocol or port" })
    return z.NEVER
  }
  return candidate
})

const reservedWebsiteDomainsSchema = z.string().default("crm.studentconnect.com,student.studentconnect.com,api.studentconnect.com").transform((raw, context) => {
  const domains = raw.split(",").map((value) => value.trim()).filter(Boolean).map(configuredHostname)
  if (domains.some((value) => value === null)) {
    context.addIssue({ code: "custom", message: "must contain comma-separated hostnames without protocol or port" })
    return z.NEVER
  }
  return domains.join(",")
})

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
  WEBSITE_BASE_DOMAIN: websiteBaseDomainSchema.default("studentconnect.com"),
  WEBSITE_PROTOCOL: z.enum(["http", "https"]).default("https"),
  WEBSITE_PORT: websitePortSchema,
  WEBSITE_PREVIEW_ORIGIN: z.string().url().refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash
  }, "must be an origin without credentials, path, query or fragment").default("http://localhost:3002"),
  WEBSITE_RESERVED_DOMAINS: reservedWebsiteDomainsSchema,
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
  COMMUNICATION_CONSENT_KEY: optionalTrimmedString,
  COMMUNICATION_CREDENTIAL_KEY_VERSION: optionalTrimmedString,
  COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY: optionalTrimmedString,
  COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS: optionalTrimmedString,
  COMMUNICATION_SIMULATED_PROVIDERS_ENABLED: optionalTrimmedString,
  // Managed provider provisioning references (authoritative runtime credentials live encrypted in communication_provider_configs)
  RESEND_API_KEY: optionalTrimmedString,
  RESEND_FROM_EMAIL: optionalTrimmedString,
  RESEND_FROM_NAME: optionalTrimmedString,
  MSG91_AUTH_KEY: optionalTrimmedString,
  META_WHATSAPP_ACCESS_TOKEN: optionalTrimmedString,
  // Razorpay commerce remains disabled until an approved purchase/tax policy and keys are configured.
  RAZORPAY_MODE: z.enum(['disabled', 'test', 'live']).default('disabled'),
  RAZORPAY_KEY_ID: optionalTrimmedString,
  RAZORPAY_KEY_SECRET: optionalTrimmedString,
  RAZORPAY_WEBHOOK_SECRET: optionalTrimmedString,
  COMMUNICATION_CREDIT_PURCHASES_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  COMMUNICATION_CREDIT_PURCHASE_MIN_MICRO_PAISE: z.string().regex(/^\d+$/).optional(),
  COMMUNICATION_CREDIT_PURCHASE_MAX_MICRO_PAISE: z.string().regex(/^\d+$/).optional(),
  COMMUNICATION_CREDIT_PURCHASE_TAX_BPS: z.string().regex(/^\d{1,5}$/).optional(),
  COMMUNICATION_CREDIT_PURCHASE_TAX_POLICY_VERSION: optionalTrimmedString,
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
  // Worker-only values remain raw here so invalid worker settings cannot stop
  // the existing API process; the separate worker entrypoint validates them.
  COMMUNICATION_WORKER_ENABLED: z.string().optional(),
  COMMUNICATION_WORKER_POLL_INTERVAL_MS: z.string().optional(),
  COMMUNICATION_WORKER_BATCH_SIZE: z.string().optional(),
  COMMUNICATION_WORKER_CONCURRENCY: z.string().optional(),
  COMMUNICATION_WORKER_LEASE_SECONDS: z.string().optional(),
  COMMUNICATION_WORKER_MAX_ATTEMPTS: z.string().optional(),
  COMMUNICATION_WORKER_RETRY_BASE_DELAY_MS: z.string().optional(),
  COMMUNICATION_WORKER_RETRY_MAX_DELAY_MS: z.string().optional(),
  COMMUNICATION_WORKER_SHUTDOWN_TIMEOUT_MS: z.string().optional(),
  COMMUNICATION_SCHEDULER_ENABLED: z.string().optional(),
  COMMUNICATION_SCHEDULER_INTERVAL_MS: z.string().optional(),
  COMMUNICATION_SCHEDULER_BATCH_SIZE: z.string().optional(),
  COMMUNICATION_SCHEDULER_LEASE_SECONDS: z.string().optional(),
  COMMUNICATION_DELIVERY_WORKER_ENABLED: z.string().optional(),
  COMMUNICATION_DELIVERY_POLL_INTERVAL_MS: z.string().optional(),
  COMMUNICATION_DELIVERY_BATCH_SIZE: z.string().optional(),
  COMMUNICATION_DELIVERY_CONCURRENCY: z.string().optional(),
  COMMUNICATION_DELIVERY_LEASE_SECONDS: z.string().optional(),
  COMMUNICATION_DELIVERY_MAX_ATTEMPTS: z.string().optional(),
  COMMUNICATION_DELIVERY_RETRY_BASE_DELAY_MS: z.string().optional(),
  COMMUNICATION_DELIVERY_RETRY_MAX_DELAY_MS: z.string().optional(),
  COMMUNICATION_DELIVERY_PROVIDER_TIMEOUT_MS: z.string().optional(),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  throw new Error("Invalid environment configuration: " + z.prettifyError(parsed.error))
}

export const env = parsed.data

const baseDomain = env.WEBSITE_BASE_DOMAIN
if (env.NODE_ENV === "production") {
  if (env.WEBSITE_PROTOCOL !== "https") {
    throw new Error("WEBSITE_PROTOCOL must be https in production")
  }
  if (env.WEBSITE_PORT !== undefined) {
    throw new Error("WEBSITE_PORT must not be set in production")
  }
  if (baseDomain === "localhost" || baseDomain.endsWith(".localhost")) {
    throw new Error("WEBSITE_BASE_DOMAIN must be a public hostname in production")
  }
} else if (baseDomain === "localhost" && env.WEBSITE_PROTOCOL !== "http") {
  throw new Error("WEBSITE_PROTOCOL must be http for localhost development")
} else if (baseDomain === "localhost" && env.WEBSITE_PORT === undefined) {
  throw new Error("WEBSITE_PORT is required when WEBSITE_BASE_DOMAIN is localhost")
}
if (env.NODE_ENV !== "production") {
  const previewUrl = new URL(env.WEBSITE_PREVIEW_ORIGIN)
  if (previewUrl.protocol === "http:" && !["localhost", "127.0.0.1"].includes(previewUrl.hostname)) {
    throw new Error("WEBSITE_PREVIEW_ORIGIN may use HTTP only on localhost in development")
  }
}

if (env.NODE_ENV === "production" && new URL(env.WEBSITE_PREVIEW_ORIGIN).protocol !== "https:") {
  throw new Error("WEBSITE_PREVIEW_ORIGIN must use HTTPS in production")
}
