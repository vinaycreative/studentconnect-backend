import { randomUUID } from 'node:crypto';
import { logger as applicationLogger } from '../../../shared/logger.js';
import { CommunicationHandlerRegistry } from './handler-registry.js';
import type { WorkerRepository, ClaimedOutboxEvent, HandlerOutcome } from './types.js';

export type CommunicationWorkerConfig = {
  enabled: boolean;
  pollIntervalMs: number;
  batchSize: number;
  concurrency: number;
  leaseSeconds: number;
  maxAttempts: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  shutdownTimeoutMs: number;
};

type WorkerLogger = Pick<typeof applicationLogger, 'info' | 'warn' | 'error'>;

export function retryDelayMs(attempt: number, baseMs: number, maxMs: number, random = Math.random): number {
  const exponent = Math.min(Math.max(attempt - 1, 0), 30);
  const unjittered = Math.min(maxMs, baseMs * (2 ** exponent));
  const jittered = unjittered * (0.8 + random() * 0.4);
  return Math.max(0, Math.min(maxMs, Math.round(jittered)));
}

function failureCode(value: string): string {
  return /^[A-Z][A-Z0-9_]{0,79}$/.test(value) ? value : 'HANDLER_FAILURE';
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

export class CommunicationWorker {
  readonly workerId: string;
  private stopping = false;
  private loopPromise?: Promise<void>;
  private readonly wakeController = new AbortController();
  private readonly activeControllers = new Set<AbortController>();

  constructor(
    private readonly config: CommunicationWorkerConfig,
    private readonly repository: WorkerRepository,
    private readonly registry: CommunicationHandlerRegistry,
    private readonly log: WorkerLogger = applicationLogger,
    workerId: string = randomUUID(),
  ) {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(workerId)) throw new Error('Worker identity is invalid');
    this.workerId = workerId;
  }

  async run(): Promise<void> {
    if (!this.config.enabled) {
      this.log.info({}, 'Communication worker disabled; no events were claimed');
      return;
    }
    if (this.loopPromise) throw new Error('Communication worker is already running');
    this.log.info({ workerId: this.workerId }, 'Communication worker started');
    this.loopPromise = this.pollLoop();
    try {
      await this.loopPromise;
    } finally {
      this.log.info({ workerId: this.workerId }, 'Communication worker stopped');
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.wakeController.abort();
    const running = this.loopPromise;
    if (!running) return;

    let completed = false;
    const settled = running.then(() => { completed = true; }, () => { completed = true; });
    await Promise.race([settled, wait(this.config.shutdownTimeoutMs)]);
    if (!completed) {
      this.log.warn({ workerId: this.workerId, activeCount: this.activeControllers.size }, 'Worker shutdown grace period elapsed');
      for (const controller of this.activeControllers) controller.abort();
      await Promise.race([settled, wait(1000)]);
    }
  }

  private async pollLoop(): Promise<void> {
    while (!this.stopping) {
      try {
        const recovery = await this.repository.recoverExpired(this.config.batchSize, this.config.maxAttempts, this.wakeController.signal);
        if (recovery.requeuedCount > 0 || recovery.failedCount > 0) {
          this.log.info({ workerId: this.workerId, ...recovery }, 'Expired communication event leases recovered');
        }

        if (this.stopping) break;
        const claimLimit = Math.min(this.config.batchSize, this.config.concurrency);
        const events = await this.repository.claim(
          this.workerId,
          claimLimit,
          this.config.leaseSeconds,
          this.config.maxAttempts,
          this.wakeController.signal,
        );
        if (events.length === 0) {
          await wait(this.config.pollIntervalMs, this.wakeController.signal);
          continue;
        }
        if (this.stopping) break;
        await Promise.all(events.map((event) => this.processEvent(event)));
      } catch (error) {
        this.log.warn({ workerId: this.workerId, errorCode: this.databaseErrorCode(error) }, 'Communication worker database cycle failed');
        if (!this.stopping) await wait(this.config.pollIntervalMs, this.wakeController.signal);
      }
    }
  }

  private async processEvent(event: ClaimedOutboxEvent): Promise<void> {
    const startedAt = Date.now();
    const controller = new AbortController();
    this.activeControllers.add(controller);
    let leaseLost = false;
    let renewalRunning = false;
    const heartbeatMs = Math.max(100, Math.floor((this.config.leaseSeconds * 1000) / 3));
    const heartbeat = setInterval(() => {
      if (renewalRunning || leaseLost) return;
      renewalRunning = true;
      void this.repository.renew(event.id, this.workerId, event.fencing_token, this.config.leaseSeconds, controller.signal)
        .then((renewed) => {
          if (!renewed) {
            leaseLost = true;
            controller.abort();
            this.log.warn(this.eventFields(event), 'Communication worker lost an event lease');
          }
        })
        .catch((error: unknown) => {
          leaseLost = true;
          controller.abort();
          this.log.warn({ ...this.eventFields(event), errorCode: this.databaseErrorCode(error) }, 'Communication worker could not renew an event lease');
        })
        .finally(() => { renewalRunning = false; });
    }, heartbeatMs);
    heartbeat.unref();

    try {
      const resolution = this.registry.resolve(event);
      let outcome: HandlerOutcome;
      if (resolution.kind === 'unsupported') {
        outcome = { kind: 'terminal_failure', code: resolution.code };
      } else if (resolution.kind === 'invalid') {
        outcome = { kind: 'terminal_failure', code: resolution.code };
      } else {
        outcome = await resolution.execute(event, {
          workerId: this.workerId,
          attempt: event.attempt_count,
          signal: controller.signal,
        });
      }

      if (leaseLost || controller.signal.aborted) return;
      if (outcome.kind === 'completed_atomically') {
        this.log.info({ ...this.eventFields(event), durationMs: Date.now() - startedAt }, 'Communication event completed atomically by handler');
        return;
      }
      if (outcome.kind === 'success') {
        const completed = await this.repository.complete(event.id, this.workerId, event.fencing_token, controller.signal);
        if (completed) {
          this.log.info({ ...this.eventFields(event), durationMs: Date.now() - startedAt }, 'Communication event processed');
        } else {
          this.log.warn(this.eventFields(event), 'Stale communication worker completion rejected');
        }
        return;
      }
      await this.recordFailure(event, outcome.kind === 'retryable_failure', failureCode(outcome.code), startedAt, controller.signal);
    } catch {
      if (!leaseLost) await this.recordFailure(event, true, controller.signal.aborted ? 'HANDLER_ABORTED' : 'HANDLER_ERROR', startedAt, controller.signal);
    } finally {
      clearInterval(heartbeat);
      this.activeControllers.delete(controller);
    }
  }

  private async recordFailure(event: ClaimedOutboxEvent, retryable: boolean, code: string, startedAt: number, signal?: AbortSignal): Promise<void> {
    const delayMs = retryable
      ? retryDelayMs(event.attempt_count, this.config.retryBaseDelayMs, this.config.retryMaxDelayMs)
      : 0;
    try {
      const state = await this.repository.fail({
        eventId: event.id,
        workerId: this.workerId,
        fencingToken: event.fencing_token,
        retryable,
        maxAttempts: this.config.maxAttempts,
        retryDelayMs: delayMs,
        errorCode: code,
      }, signal);
      if (state === null) {
        this.log.warn(this.eventFields(event), 'Stale communication worker failure update rejected');
      } else if (state === 'pending') {
        this.log.warn({ ...this.eventFields(event), errorCode: code, retryDelayMs: delayMs, durationMs: Date.now() - startedAt }, 'Communication event retry scheduled');
      } else {
        this.log.error({ ...this.eventFields(event), errorCode: code, durationMs: Date.now() - startedAt }, 'Communication event reached terminal failure');
      }
    } catch (error) {
      this.log.warn({ ...this.eventFields(event), errorCode: this.databaseErrorCode(error) }, 'Communication event failure state could not be recorded');
    }
  }

  private eventFields(event: ClaimedOutboxEvent) {
    return {
      workerId: this.workerId,
      eventId: event.id,
      eventType: event.event_type,
      attempt: event.attempt_count,
      fencingToken: event.fencing_token,
    };
  }

  private databaseErrorCode(error: unknown): string {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code;
    return 'WORKER_ERROR';
  }
}
