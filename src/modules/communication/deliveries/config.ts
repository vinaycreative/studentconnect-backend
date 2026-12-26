import { z } from 'zod';
import { env } from '../../../config/env.js';

const booleanEnv = z.preprocess(
  (value) => (value === undefined || value === '' ? false : value),
  z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((value) =>
    typeof value === 'boolean' ? value : value === 'true' || value === '1'),
);

export type DeliveryWorkerConfig = {
  enabled: boolean;
  pollIntervalMs: number;
  batchSize: number;
  concurrency: number;
  leaseSeconds: number;
  maxAttempts: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  providerTimeoutMs: number;
  onlySimulated: boolean;
};

const schema = z.object({
  enabled: booleanEnv,
  pollIntervalMs: z.coerce.number().int().min(100).max(300_000).default(2_000),
  batchSize: z.coerce.number().int().min(1).max(200).default(20),
  concurrency: z.coerce.number().int().min(1).max(50).default(4),
  leaseSeconds: z.coerce.number().int().min(10).max(600).default(60),
  maxAttempts: z.coerce.number().int().min(1).max(10).default(3),
  retryBaseDelayMs: z.coerce.number().int().min(100).max(3_600_000).default(1_000),
  retryMaxDelayMs: z.coerce.number().int().min(100).max(86_400_000).default(60_000),
  providerTimeoutMs: z.coerce.number().int().min(500).max(60_000).default(10_000),
  onlySimulated: z.boolean().default(true),
}).refine((c) => c.retryMaxDelayMs >= c.retryBaseDelayMs, {
  message: 'retryMaxDelayMs must be at least retryBaseDelayMs',
});

export function parseDeliveryWorkerConfig(input: Record<string, unknown>): DeliveryWorkerConfig {
  return schema.parse(input);
}

export const deliveryWorkerConfig = parseDeliveryWorkerConfig({
  enabled: env.COMMUNICATION_DELIVERY_WORKER_ENABLED,
  pollIntervalMs: env.COMMUNICATION_DELIVERY_POLL_INTERVAL_MS,
  batchSize: env.COMMUNICATION_DELIVERY_BATCH_SIZE,
  concurrency: env.COMMUNICATION_DELIVERY_CONCURRENCY,
  leaseSeconds: env.COMMUNICATION_DELIVERY_LEASE_SECONDS,
  maxAttempts: env.COMMUNICATION_DELIVERY_MAX_ATTEMPTS,
  retryBaseDelayMs: env.COMMUNICATION_DELIVERY_RETRY_BASE_DELAY_MS,
  retryMaxDelayMs: env.COMMUNICATION_DELIVERY_RETRY_MAX_DELAY_MS,
  providerTimeoutMs: env.COMMUNICATION_DELIVERY_PROVIDER_TIMEOUT_MS,
  onlySimulated: true, // Real external dispatch remains disabled until COM-BE-12..17.
});
