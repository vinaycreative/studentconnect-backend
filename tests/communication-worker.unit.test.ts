import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { parseCommunicationWorkerConfig } from '../src/modules/communication/worker/config.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { CommunicationWorker, retryDelayMs, type CommunicationWorkerConfig } from '../src/modules/communication/worker/worker.js';
import type { ClaimedOutboxEvent, WorkerRepository } from '../src/modules/communication/worker/types.js';

const id = '2f7a422e-e695-4ee2-a378-4bd4699b23b2';
const config: CommunicationWorkerConfig = {
  enabled: true,
  pollIntervalMs: 5000,
  batchSize: 3,
  concurrency: 2,
  leaseSeconds: 60,
  maxAttempts: 3,
  retryBaseDelayMs: 1000,
  retryMaxDelayMs: 10000,
  shutdownTimeoutMs: 25,
};

function event(overrides: Partial<ClaimedOutboxEvent> = {}): ClaimedOutboxEvent {
  return {
    id,
    institute_id: null,
    event_type: 'platform.subscription.expired',
    event_version: 1,
    aggregate_type: 'platform_subscription',
    aggregate_id: id,
    payload: { source: 'platform' },
    idempotency_key: 'worker.test:1',
    attempt_count: 1,
    fencing_token: 1,
    status: 'processing',
    locked_by: 'worker-test',
    ...overrides,
  };
}

function repository(overrides: Partial<WorkerRepository> = {}): WorkerRepository {
  return {
    recoverExpired: vi.fn().mockResolvedValue({ requeuedCount: 0, failedCount: 0 }),
    claim: vi.fn().mockResolvedValue([]),
    renew: vi.fn().mockResolvedValue(true),
    complete: vi.fn().mockResolvedValue(true),
    fail: vi.fn().mockResolvedValue('pending'),
    ...overrides,
  };
}

const noLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('communication worker handler registry', () => {
  it('validates a typed payload and resolves an exact event version', async () => {
    const registry = new CommunicationHandlerRegistry();
    const handler = vi.fn().mockResolvedValue({ kind: 'success' as const });
    registry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), handler);
    const resolution = registry.resolve(event());
    expect(resolution.kind).toBe('handler');
    if (resolution.kind === 'handler') await resolution.execute(event(), { workerId: 'test-worker', attempt: 1, signal: new AbortController().signal });
    expect(handler).toHaveBeenCalledOnce();
    expect(() => registry.register('platform.subscription.expired', 1, z.object({}), handler)).toThrow('already registered');
  });

  it('classifies unsupported types, versions, and invalid payloads without running a handler', () => {
    const registry = new CommunicationHandlerRegistry();
    const handler = vi.fn();
    registry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), handler);
    expect(registry.resolve(event({ event_type: 'unknown.event' })).kind).toBe('unsupported');
    expect(registry.resolve(event({ event_version: 2 })).kind).toBe('unsupported');
    expect(registry.resolve(event({ payload: { source: 'other' } })).kind).toBe('invalid');
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('communication worker', () => {
  it('validates conservative environment defaults and dependent retry limits', () => {
    expect(parseCommunicationWorkerConfig({})).toMatchObject({
      enabled: false,
      pollIntervalMs: 2000,
      batchSize: 10,
      concurrency: 4,
      leaseSeconds: 60,
      maxAttempts: 5,
      retryBaseDelayMs: 1000,
      retryMaxDelayMs: 60000,
      shutdownTimeoutMs: 10000,
    });
    expect(parseCommunicationWorkerConfig({ enabled: 'true', concurrency: '8' })).toMatchObject({ enabled: true, concurrency: 8 });
    expect(parseCommunicationWorkerConfig({ batchSize: '', pollIntervalMs: '' })).toMatchObject({ batchSize: 10, pollIntervalMs: 2000 });
    expect(() => parseCommunicationWorkerConfig({ retryBaseDelayMs: '5000', retryMaxDelayMs: '1000' })).toThrow();
  });

  it('does not access the repository when disabled', async () => {
    const db = repository({ recoverExpired: vi.fn() });
    const worker = new CommunicationWorker({ ...config, enabled: false }, db, new CommunicationHandlerRegistry(), noLog, 'worker-disabled');
    await worker.run();
    expect(db.recoverExpired).not.toHaveBeenCalled();
  });

  it('completes a successful handler and bounds claim size by configured concurrency', async () => {
    const db = repository({ claim: vi.fn().mockResolvedValueOnce([event()]).mockResolvedValue([]) });
    const registry = new CommunicationHandlerRegistry();
    registry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), async () => ({ kind: 'success' }));
    const worker = new CommunicationWorker(config, db, registry, noLog, 'worker-success');
    const running = worker.run();
    await vi.waitFor(() => expect(db.complete).toHaveBeenCalledOnce());
    expect(db.claim).toHaveBeenCalledWith('worker-success', 2, 60, 3, expect.any(AbortSignal));
    await worker.stop();
    await running;
  });

  it('marks unsupported handlers terminal and schedules retryable failures', async () => {
    const unsupportedDb = repository({ claim: vi.fn().mockResolvedValueOnce([event()]).mockResolvedValue([]) });
    const unsupportedWorker = new CommunicationWorker(config, unsupportedDb, new CommunicationHandlerRegistry(), noLog, 'worker-unsupported');
    const unsupportedRun = unsupportedWorker.run();
    await vi.waitFor(() => expect(unsupportedDb.fail).toHaveBeenCalledOnce());
    expect(unsupportedDb.fail).toHaveBeenCalledWith(expect.objectContaining({ retryable: false, errorCode: 'UNSUPPORTED_EVENT_VERSION' }), expect.any(AbortSignal));
    await unsupportedWorker.stop();
    await unsupportedRun;

    const retryDb = repository({ claim: vi.fn().mockResolvedValueOnce([event()]).mockResolvedValue([]) });
    const retryRegistry = new CommunicationHandlerRegistry();
    retryRegistry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), async () => ({ kind: 'retryable_failure', code: 'TEMPORARY_FAILURE' }));
    const retryWorker = new CommunicationWorker(config, retryDb, retryRegistry, noLog, 'worker-retry');
    const retryRun = retryWorker.run();
    await vi.waitFor(() => expect(retryDb.fail).toHaveBeenCalledOnce());
    expect(retryDb.fail).toHaveBeenCalledWith(expect.objectContaining({ retryable: true, errorCode: 'TEMPORARY_FAILURE' }), expect.any(AbortSignal));
    await retryWorker.stop();
    await retryRun;
  });

  it('leaves handler completion to an atomic handler and supports graceful cancellation', async () => {
    const atomicDb = repository({ claim: vi.fn().mockResolvedValueOnce([event()]).mockResolvedValue([]) });
    const atomicRegistry = new CommunicationHandlerRegistry();
    atomicRegistry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), async () => ({ kind: 'completed_atomically' }));
    const atomicWorker = new CommunicationWorker(config, atomicDb, atomicRegistry, noLog, 'worker-atomic');
    const atomicRun = atomicWorker.run();
    await vi.waitFor(() => expect(atomicDb.claim).toHaveBeenCalled());
    await vi.waitFor(() => expect(noLog.info).toHaveBeenCalledWith(expect.objectContaining({ eventId: id }), 'Communication event completed atomically by handler'));
    expect(atomicDb.complete).not.toHaveBeenCalled();
    await atomicWorker.stop();
    await atomicRun;

    const shutdownDb = repository({ claim: vi.fn().mockResolvedValueOnce([event()]).mockResolvedValue([]) });
    const shutdownRegistry = new CommunicationHandlerRegistry();
    shutdownRegistry.register('platform.subscription.expired', 1, z.object({ source: z.literal('platform') }).strict(), async (_outboxEvent, context) => {
      await new Promise<void>((resolve) => context.signal.addEventListener('abort', () => resolve(), { once: true }));
      return { kind: 'retryable_failure', code: 'HANDLER_ABORTED' };
    });
    const shutdownWorker = new CommunicationWorker({ ...config, shutdownTimeoutMs: 10 }, shutdownDb, shutdownRegistry, noLog, 'worker-shutdown');
    const shutdownRun = shutdownWorker.run();
    await vi.waitFor(() => expect(shutdownDb.claim).toHaveBeenCalled());
    await shutdownWorker.stop();
    await shutdownRun;
    expect(shutdownDb.fail).not.toHaveBeenCalled();
    expect(shutdownDb.complete).not.toHaveBeenCalled();
  });

  it('uses capped exponential retry delays with bounded jitter', () => {
    expect(retryDelayMs(1, 1000, 5000, () => 0)).toBe(800);
    expect(retryDelayMs(2, 1000, 5000, () => 0.5)).toBe(2000);
    expect(retryDelayMs(20, 1000, 5000, () => 1)).toBe(5000);
  });

  it('continues after database interruptions and never overlaps polling cycles', async () => {
    let recoveryCalls = 0;
    let activeRecovery = 0;
    let maximumActiveRecovery = 0;
    const db = repository({
      recoverExpired: vi.fn(async () => {
        recoveryCalls += 1;
        activeRecovery += 1;
        maximumActiveRecovery = Math.max(maximumActiveRecovery, activeRecovery);
        await new Promise((resolve) => setTimeout(resolve, 5));
        activeRecovery -= 1;
        if (recoveryCalls === 1) throw Object.assign(new Error('private database detail'), { code: '08006' });
        return { requeuedCount: 0, failedCount: 0 };
      }),
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const worker = new CommunicationWorker({ ...config, pollIntervalMs: 100 }, db, new CommunicationHandlerRegistry(), log, 'worker-recovery');
    const running = worker.run();
    await vi.waitFor(() => expect(recoveryCalls).toBeGreaterThanOrEqual(2));
    await worker.stop();
    await running;
    expect(maximumActiveRecovery).toBe(1);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ errorCode: '08006' }), 'Communication worker database cycle failed');
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('private database detail');
  });
});
