export type ClaimedOutboxEvent = {
  id: string;
  institute_id: string | null;
  event_type: string;
  event_version: number;
  aggregate_type: string;
  aggregate_id: string;
  idempotency_key: string;
  payload: unknown;
  attempt_count: number;
  fencing_token: number;
  status: 'processing';
  locked_by: string;
};

export type HandlerOutcome =
  | { kind: 'success' }
  | { kind: 'completed_atomically' }
  | { kind: 'retryable_failure'; code: string }
  | { kind: 'terminal_failure'; code: string };

export type HandlerContext = {
  workerId: string;
  attempt: number;
  signal: AbortSignal;
};

export type WorkerEventHandler<TPayload> = (
  event: ClaimedOutboxEvent & { payload: TPayload },
  context: HandlerContext,
) => Promise<HandlerOutcome>;

export type WorkerRepository = {
  recoverExpired(batchSize: number, maxAttempts: number, signal?: AbortSignal): Promise<{ requeuedCount: number; failedCount: number }>;
  claim(workerId: string, batchSize: number, leaseSeconds: number, maxAttempts: number, signal?: AbortSignal): Promise<ClaimedOutboxEvent[]>;
  renew(eventId: string, workerId: string, fencingToken: number, leaseSeconds: number, signal?: AbortSignal): Promise<boolean>;
  complete(eventId: string, workerId: string, fencingToken: number, signal?: AbortSignal): Promise<boolean>;
  fail(input: {
    eventId: string;
    workerId: string;
    fencingToken: number;
    retryable: boolean;
    maxAttempts: number;
    retryDelayMs: number;
    errorCode: string;
  }, signal?: AbortSignal): Promise<'pending' | 'failed' | null>;
};
