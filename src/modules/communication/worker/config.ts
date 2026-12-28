import { z } from 'zod';
import { env } from '../../../config/env.js';
import type { CommunicationWorkerConfig } from './worker.js';

const booleanEnv = z.preprocess(
  (value) => value === undefined || value === '' ? false : value,
  z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((value) => {
    if (typeof value === 'boolean') return value;
    return value === 'true' || value === '1';
  }),
);
const optionalNumber = (schema: z.ZodType<number>, fallback: number) => z.preprocess(
  (value) => value === '' || value === undefined ? undefined : value,
  z.union([schema, z.undefined()]),
).transform((value) => value ?? fallback);

const configSchema = z.object({
  enabled: booleanEnv,
  pollIntervalMs: optionalNumber(z.coerce.number().int().min(100).max(300_000), 2_000),
  batchSize: optionalNumber(z.coerce.number().int().min(1).max(500), 10),
  concurrency: optionalNumber(z.coerce.number().int().min(1).max(100), 4),
  leaseSeconds: optionalNumber(z.coerce.number().int().min(1).max(3_600), 60),
  maxAttempts: optionalNumber(z.coerce.number().int().min(1).max(100), 5),
  retryBaseDelayMs: optionalNumber(z.coerce.number().int().min(100).max(3_600_000), 1_000),
  retryMaxDelayMs: optionalNumber(z.coerce.number().int().min(100).max(86_400_000), 60_000),
  shutdownTimeoutMs: optionalNumber(z.coerce.number().int().min(100).max(300_000), 10_000),
}).superRefine((config, context) => {
  if (config.retryMaxDelayMs < config.retryBaseDelayMs) {
    context.addIssue({ code: 'custom', path: ['retryMaxDelayMs'], message: 'must be at least retryBaseDelayMs' });
  }
});

export function parseCommunicationWorkerConfig(input: Record<string, unknown>): CommunicationWorkerConfig {
  return configSchema.parse(input);
}

export const communicationWorkerConfig = parseCommunicationWorkerConfig({
  enabled: env.COMMUNICATION_WORKER_ENABLED,
  pollIntervalMs: env.COMMUNICATION_WORKER_POLL_INTERVAL_MS,
  batchSize: env.COMMUNICATION_WORKER_BATCH_SIZE,
  concurrency: env.COMMUNICATION_WORKER_CONCURRENCY,
  leaseSeconds: env.COMMUNICATION_WORKER_LEASE_SECONDS,
  maxAttempts: env.COMMUNICATION_WORKER_MAX_ATTEMPTS,
  retryBaseDelayMs: env.COMMUNICATION_WORKER_RETRY_BASE_DELAY_MS,
  retryMaxDelayMs: env.COMMUNICATION_WORKER_RETRY_MAX_DELAY_MS,
  shutdownTimeoutMs: env.COMMUNICATION_WORKER_SHUTDOWN_TIMEOUT_MS,
});

if (communicationWorkerConfig.enabled && (!env.SUPABASE_URL || !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY))) {
  throw new Error('Enabled communication worker requires SUPABASE_URL and a server-side Supabase key');
}
