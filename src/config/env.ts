import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: z.string().default(''),
  SUPABASE_URL: z.url().optional().or(z.literal('')),
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SESSION_COOKIE_NAME: z.string().default('sc_session'),
  SESSION_IDLE_HOURS: z.coerce.number().default(8),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().default(24),
  INVITATION_EXPIRY_HOURS: z.coerce.number().default(24),
  RESET_EXPIRY_MINUTES: z.coerce.number().default(15),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error('Invalid environment configuration: ' + z.prettifyError(parsed.error));
}

export const env = parsed.data;
