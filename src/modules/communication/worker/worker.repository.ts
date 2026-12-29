import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import type { WorkerRepository, ClaimedOutboxEvent } from './types.js';

class WorkerDatabaseError extends Error {
  constructor(readonly code: string) {
    super(`Communication worker database operation failed (${code})`);
  }
}

const eventRowSchema = z.object({
  id: z.uuid(),
  event_type: z.string(),
  event_version: z.number().int().positive(),
  aggregate_type: z.string(),
  aggregate_id: z.uuid(),
  institute_id: z.uuid().nullable(),
  payload: z.unknown(),
  idempotency_key: z.string(),
  attempt_count: z.number().int().positive(),
  fencing_token: z.number().int().positive(),
  status: z.literal('processing'),
  locked_by: z.string(),
}).passthrough();

const recoveryResultSchema = z.object({
  requeued_count: z.number().int().nonnegative(),
  failed_count: z.number().int().nonnegative(),
}).strict();

function safeCode(value: unknown): string {
  return typeof value === 'string' && /^[A-Z0-9]{5}$/.test(value) ? value : 'DB_ERROR';
}

function throwDatabaseError(error: { code?: string | null } | null): never {
  throw new WorkerDatabaseError(safeCode(error?.code));
}

export function createWorkerRepository(options: { claimEventIds?: string[] } = {}): WorkerRepository {
  const eventIds = options.claimEventIds;
  if (eventIds && (!eventIds.length || eventIds.length > 500)) throw new Error('Scoped outbox test fixture requires 1-500 event ids');
  return {
  async recoverExpired(batchSize, maxAttempts, signal) {
    const request = eventIds
      ? adminDb().rpc('service_recover_expired_shared_outbox_events_scoped', {
        p_batch_size: batchSize, p_max_attempts: maxAttempts, p_event_ids: eventIds,
      })
      : adminDb().rpc('service_recover_expired_shared_outbox_events', { p_batch_size: batchSize, p_max_attempts: maxAttempts });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throwDatabaseError(error);
    const result = recoveryResultSchema.safeParse(data);
    if (!result.success) throw new WorkerDatabaseError('INVALID_RESPONSE');
    return { requeuedCount: result.data.requeued_count, failedCount: result.data.failed_count };
  },

  async claim(workerId, batchSize, leaseSeconds, maxAttempts, signal) {
    const request = eventIds
      ? adminDb().rpc('service_claim_shared_outbox_events_scoped', {
        p_worker_id: workerId, p_batch_size: batchSize, p_lease_seconds: leaseSeconds,
        p_max_attempts: maxAttempts, p_event_ids: eventIds,
      })
      : adminDb().rpc('service_claim_shared_outbox_events', {
        p_worker_id: workerId, p_batch_size: batchSize, p_lease_seconds: leaseSeconds, p_max_attempts: maxAttempts,
      });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throwDatabaseError(error);
    if (!Array.isArray(data)) throw new WorkerDatabaseError('INVALID_RESPONSE');
    const parsed = z.array(eventRowSchema).safeParse(data);
    if (!parsed.success) throw new WorkerDatabaseError('INVALID_RESPONSE');
    return parsed.data as ClaimedOutboxEvent[];
  },

  async renew(eventId, workerId, fencingToken, leaseSeconds, signal) {
    const request = adminDb().rpc('service_renew_shared_outbox_lease', {
      p_event_id: eventId,
      p_worker_id: workerId,
      p_fencing_token: fencingToken,
      p_lease_seconds: leaseSeconds,
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throwDatabaseError(error);
    if (typeof data !== 'boolean') throw new WorkerDatabaseError('INVALID_RESPONSE');
    return data;
  },

  async complete(eventId, workerId, fencingToken, signal) {
    const request = adminDb().rpc('service_complete_shared_outbox_event', {
      p_event_id: eventId,
      p_worker_id: workerId,
      p_fencing_token: fencingToken,
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throwDatabaseError(error);
    if (typeof data !== 'boolean') throw new WorkerDatabaseError('INVALID_RESPONSE');
    return data;
  },

  async fail(input, signal) {
    const request = adminDb().rpc('service_fail_shared_outbox_event', {
      p_event_id: input.eventId,
      p_worker_id: input.workerId,
      p_fencing_token: input.fencingToken,
      p_retryable: input.retryable,
      p_max_attempts: input.maxAttempts,
      p_retry_delay_ms: input.retryDelayMs,
      p_error_code: input.errorCode,
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) throwDatabaseError(error);
    if (data === null) return null;
    if (data === 'pending' || data === 'failed') return data;
    throw new WorkerDatabaseError('INVALID_RESPONSE');
  },
  };
}

export const workerRepository: WorkerRepository = createWorkerRepository();
