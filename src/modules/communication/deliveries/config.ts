import { z } from 'zod';
import { env } from '../../../config/env.js';

const booleanEnv = z.preprocess(
  (value) => (value === undefined || value === '' ? false : value),
  z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((value) =>
    typeof value === 'boolean' ? value : value === 'true' || value === '1'),
);
const optionalNumber = (schema: z.ZodType<number>, fallback: number) => z.preprocess(
  (value) => value === '' || value === undefined ? undefined : value,
  z.union([schema, z.undefined()]),
).transform((value) => value ?? fallback);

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
  realDispatchEnabled: boolean;
};

const schema = z.object({
  enabled: booleanEnv,
  pollIntervalMs: optionalNumber(z.coerce.number().int().min(100).max(300_000), 2_000),
  batchSize: optionalNumber(z.coerce.number().int().min(1).max(200), 20),
  concurrency: optionalNumber(z.coerce.number().int().min(1).max(50), 4),
  leaseSeconds: optionalNumber(z.coerce.number().int().min(10).max(600), 60),
  maxAttempts: optionalNumber(z.coerce.number().int().min(1).max(10), 3),
  retryBaseDelayMs: optionalNumber(z.coerce.number().int().min(100).max(3_600_000), 1_000),
  retryMaxDelayMs: optionalNumber(z.coerce.number().int().min(100).max(86_400_000), 60_000),
  providerTimeoutMs: optionalNumber(z.coerce.number().int().min(500).max(60_000), 10_000),
  // This is an internal release gate. The production entrypoint keeps it false
  // until COM-BE-44 is implemented and the external activation is approved.
  realDispatchEnabled: z.boolean().default(false),
}).refine((c) => c.retryMaxDelayMs >= c.retryBaseDelayMs, {
  message: 'retryMaxDelayMs must be at least retryBaseDelayMs',
}).transform((config) => ({ ...config, onlySimulated: !config.realDispatchEnabled }));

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
  realDispatchEnabled: false,
});
