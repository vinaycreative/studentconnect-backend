import { z } from 'zod';
import { env } from '../../../config/env.js';

const booleanEnv = z.preprocess(
  (value) => (value === undefined || value === '' ? false : value),
  z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((value) =>
    typeof value === 'boolean' ? value : value === 'true' || value === '1'),
);

export type CommunicationSchedulerConfig = {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
  leaseSeconds: number;
};

const schedulerConfigSchema = z.object({
  enabled: booleanEnv,
  intervalMs: z.coerce.number().int().min(1_000).max(300_000).default(15_000),
  batchSize: z.coerce.number().int().min(1).max(200).default(20),
  leaseSeconds: z.coerce.number().int().min(10).max(600).default(60),
});

export function parseCommunicationSchedulerConfig(input: Record<string, unknown>): CommunicationSchedulerConfig {
  return schedulerConfigSchema.parse(input);
}

export const communicationSchedulerConfig = parseCommunicationSchedulerConfig({
  enabled: env.COMMUNICATION_SCHEDULER_ENABLED,
  intervalMs: env.COMMUNICATION_SCHEDULER_INTERVAL_MS,
  batchSize: env.COMMUNICATION_SCHEDULER_BATCH_SIZE,
  leaseSeconds: env.COMMUNICATION_SCHEDULER_LEASE_SECONDS,
});
