import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { publishOutboxEvent } from '../src/modules/communication/outbox/index.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { CommunicationWorker } from '../src/modules/communication/worker/worker.js';
import { createWorkerRepository } from '../src/modules/communication/worker/worker.repository.js';
import { describeLive } from './helpers/live-supabase.js';

const live = describeLive;

live('COM-BE-02 PostgreSQL communication worker integration', () => {
  const suffix = randomUUID().slice(0, 8);
  const eventKeys: string[] = [];

  afterAll(async () => {
    if (eventKeys.length) await adminDb().from('shared_outbox_events').delete().in('idempotency_key', eventKeys);
  });

  async function createEvent(label: string, availableAt?: string): Promise<string> {
    const idempotencyKey = `com-be-02.${suffix}:${label}`;
    eventKeys.push(idempotencyKey);
    const result = await publishOutboxEvent({
      institute_id: null,
      event_type: 'platform.subscription.expired',
      aggregate_type: 'platform_subscription',
      aggregate_id: randomUUID(),
      idempotency_key: idempotencyKey,
      ...(availableAt ? { available_at: availableAt } : {}),
    });
    return result.event_id;
  }

  it('claims only due pending events and enforces the requested bounded batch', async () => {
    const firstId = await createEvent('eligible-1');
    const secondId = await createEvent('eligible-2');
    const deferredId = await createEvent('future', new Date(Date.now() + 60_000).toISOString());
    const repository = createWorkerRepository({ claimEventIds: [firstId, secondId, deferredId] });

    const firstBatch = await repository.claim(`batch-a-${suffix}`, 1, 60, 5);
    expect(firstBatch).toHaveLength(1);
    expect([firstId, secondId]).toContain(firstBatch[0]?.id);
    const secondBatch = await repository.claim(`batch-b-${suffix}`, 10, 60, 5);
    expect(secondBatch).toHaveLength(1);
    expect([firstId, secondId]).toContain(secondBatch[0]?.id);
    expect(firstBatch[0]?.id).not.toBe(secondBatch[0]?.id);
    expect([...firstBatch, ...secondBatch].some((event) => event.id === deferredId)).toBe(false);
    const deferred = await repository.claim(`batch-c-${suffix}`, 10, 60, 5);
    expect(deferred).toHaveLength(0);
  });

  it('uses SKIP LOCKED claims so concurrent workers receive disjoint event sets', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, (_, index) => createEvent(`parallel-${index}`)));
    const repository = createWorkerRepository({ claimEventIds: ids });
    const [left, right] = await Promise.all([
      repository.claim(`parallel-a-${suffix}`, 3, 60, 5),
      repository.claim(`parallel-b-${suffix}`, 3, 60, 5),
    ]);
    const claimed = [...left, ...right].map((event) => event.id);
    expect(left).toHaveLength(3);
    expect(right).toHaveLength(3);
    expect(new Set(claimed).size).toBe(6);
    expect(new Set(claimed)).toEqual(new Set(ids));
    expect(left.every((event) => event.status === 'processing' && event.locked_by === `parallel-a-${suffix}`)).toBe(true);
    expect(right.every((event) => event.status === 'processing' && event.locked_by === `parallel-b-${suffix}`)).toBe(true);
  });

  it('recovers expired leases, increments the fence on re-claim, and rejects stale updates', async () => {
    const id = await createEvent('lease-recovery');
    const repository = createWorkerRepository({ claimEventIds: [id] });
    const oldClaim = await repository.claim(`lease-old-${suffix}`, 1, 1, 3);
    expect(oldClaim).toHaveLength(1);
    expect(oldClaim[0]?.id).toBe(id);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    await expect(repository.recoverExpired(10, 3)).resolves.toMatchObject({ requeuedCount: 1, failedCount: 0 });
    const newClaim = await repository.claim(`lease-new-${suffix}`, 1, 60, 3);
    expect(newClaim).toHaveLength(1);
    expect(newClaim[0]?.fencing_token).toBe((oldClaim[0]?.fencing_token ?? 0) + 1);

    await expect(repository.renew(id, `lease-old-${suffix}`, oldClaim[0]!.fencing_token, 60)).resolves.toBe(false);
    await expect(repository.complete(id, `lease-old-${suffix}`, oldClaim[0]!.fencing_token)).resolves.toBe(false);
    await expect(repository.fail({
      eventId: id,
      workerId: `lease-old-${suffix}`,
      fencingToken: oldClaim[0]!.fencing_token,
      retryable: true,
      maxAttempts: 3,
      retryDelayMs: 1000,
      errorCode: 'STALE_TEST',
    })).resolves.toBeNull();
    await expect(repository.complete(id, `lease-new-${suffix}`, newClaim[0]!.fencing_token)).resolves.toBe(true);
  });

  it('renews a valid lease and prevents premature recovery', async () => {
    const id = await createEvent('lease-renewal');
    const repository = createWorkerRepository({ claimEventIds: [id] });
    const claim = await repository.claim(`renew-worker-${suffix}`, 1, 1, 3);
    expect(claim[0]?.id).toBe(id);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await expect(repository.renew(id, `renew-worker-${suffix}`, claim[0]!.fencing_token, 1)).resolves.toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const { data: row } = await adminDb().from('shared_outbox_events').select('status,locked_by,locked_until').eq('id', id).single();
    expect(row?.status).toBe('processing');
    expect(row?.locked_by).toBe(`renew-worker-${suffix}`);
    await expect(repository.complete(id, `renew-worker-${suffix}`, claim[0]!.fencing_token)).resolves.toBe(true);
  });

  it('records retry scheduling, retry exhaustion, and denies client worker RPC access', async () => {
    const retryId = await createEvent('retry');
    const retryRepo = createWorkerRepository({ claimEventIds: [retryId] });
    const retryClaim = await retryRepo.claim(`retry-worker-${suffix}`, 1, 60, 3);
    expect(retryClaim[0]?.id).toBe(retryId);
    await expect(retryRepo.fail({
      eventId: retryId,
      workerId: `retry-worker-${suffix}`,
      fencingToken: retryClaim[0]!.fencing_token,
      retryable: true,
      maxAttempts: 3,
      retryDelayMs: 60000,
      errorCode: 'TEMPORARY_FAILURE',
    })).resolves.toBe('pending');
    const { data: deferred } = await adminDb().from('shared_outbox_events').select('status,available_at,last_error').eq('id', retryId).single();
    expect(deferred?.status).toBe('pending');
    expect(new Date(deferred?.available_at ?? 0).getTime()).toBeGreaterThan(Date.now());
    expect(deferred?.last_error).toBe('TEMPORARY_FAILURE');

    const terminalId = await createEvent('exhausted');
    const terminalRepo = createWorkerRepository({ claimEventIds: [terminalId] });
    const terminalClaim = await terminalRepo.claim(`terminal-worker-${suffix}`, 1, 60, 1);
    expect(terminalClaim[0]?.id).toBe(terminalId);
    await expect(terminalRepo.fail({
      eventId: terminalId,
      workerId: `terminal-worker-${suffix}`,
      fencingToken: terminalClaim[0]!.fencing_token,
      retryable: true,
      maxAttempts: 1,
      retryDelayMs: 1000,
      errorCode: 'RETRY_EXHAUSTED',
    })).resolves.toBe('failed');

    const client = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const deniedClaim = await client.rpc('service_claim_shared_outbox_events', {
      p_worker_id: `unauthorized-${suffix}`,
      p_batch_size: 1,
      p_lease_seconds: 5,
      p_max_attempts: 3,
    });
    expect(deniedClaim.error).toBeTruthy();
    expect((await client.from('shared_outbox_events').select('id').limit(1)).error).toBeTruthy();
  });

  it('processes a controlled handler against the real outbox and fails invalid handler payloads terminally', async () => {
    const completedId = await createEvent('worker-success');
    const repository = createWorkerRepository({ claimEventIds: [completedId] });
    const registry = new CommunicationHandlerRegistry();
    const handler = vi.fn().mockResolvedValue({ kind: 'success' as const });
    registry.register('platform.subscription.expired', 1, z.object({}).strict(), handler);
    const worker = new CommunicationWorker({
      enabled: true,
      pollIntervalMs: 100,
      batchSize: 2,
      concurrency: 2,
      leaseSeconds: 10,
      maxAttempts: 3,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 1000,
      shutdownTimeoutMs: 1000,
    }, repository, registry, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, `controlled-${suffix}`);
    const running = worker.run();
    await vi.waitFor(async () => {
      const { data } = await adminDb().from('shared_outbox_events').select('status,processed_at').eq('id', completedId).single();
      expect(data?.status).toBe('processed');
      expect(data?.processed_at).toBeTruthy();
    });
    expect(handler).toHaveBeenCalledOnce();
    await worker.stop();
    await running;

    const invalidId = await publishOutboxEvent({
      institute_id: null,
      event_type: 'platform.subscription.expired',
      aggregate_type: 'platform_subscription',
      aggregate_id: randomUUID(),
      payload: { source: 'platform' },
      idempotency_key: `com-be-02.${suffix}:invalid-handler-payload`,
    }).then((result) => {
      eventKeys.push(`com-be-02.${suffix}:invalid-handler-payload`);
      return result.event_id;
    });
    const invalidRepository = createWorkerRepository({ claimEventIds: [invalidId] });
    const invalidRegistry = new CommunicationHandlerRegistry();
    const invalidHandler = vi.fn();
    invalidRegistry.register('platform.subscription.expired', 1, z.object({ source: z.literal('api') }).strict(), invalidHandler);
    const validationWorker = new CommunicationWorker({
      enabled: true,
      pollIntervalMs: 100,
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 10,
      maxAttempts: 3,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 1000,
      shutdownTimeoutMs: 1000,
    }, invalidRepository, invalidRegistry, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, `invalid-${suffix}`);
    const validationRun = validationWorker.run();
    await vi.waitFor(async () => {
      const { data } = await adminDb().from('shared_outbox_events').select('status,last_error').eq('id', invalidId).single();
      expect(data?.status).toBe('failed');
      expect(data?.last_error).toBe('INVALID_EVENT_PAYLOAD');
    });
    expect(invalidHandler).not.toHaveBeenCalled();
    await validationWorker.stop();
    await validationRun;
  });
});
