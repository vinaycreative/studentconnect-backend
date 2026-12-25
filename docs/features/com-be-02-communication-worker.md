# COM-BE-02 — Communication Worker & Background Processing

- **Status:** Implemented locally; full-suite verification has one unrelated existing attendance failure
- **Branch:** `feat/com-be-02-communication-worker`
- **Depends on:** COM-BE-01, migration `20261225100000_com_be_01_transactional_outbox.sql`

## Scope

Adds a separately runnable PostgreSQL outbox worker, atomic claim/lease RPCs, a typed event handler registry, retry and shutdown behavior, and local integration coverage. The worker entry point intentionally registers no production business handlers. It does not migrate notification triggers or add provider delivery.

## Execution model and configuration

The API process remains unchanged. Run the worker as a separate Node process in the same backend repository. Local command: `COMMUNICATION_WORKER_ENABLED=true npm run worker`; compiled command: `COMMUNICATION_WORKER_ENABLED=true npm run worker:start`. Worker processing is disabled by default. When enabled without registered handlers, recognized events are marked terminal with an unsupported-version outcome, so do not enable this empty registry against an event queue expected to be processed. COM-BE-03 supplies the first business handlers.

| Environment variable | Default | Bounds / meaning |
| --- | --- | --- |
| `COMMUNICATION_WORKER_ENABLED` | `false` | Explicit worker process enablement |
| `COMMUNICATION_WORKER_POLL_INTERVAL_MS` | `2000` | Idle or database-error wait, 100–300000 ms |
| `COMMUNICATION_WORKER_BATCH_SIZE` | `10` | Maximum claim size, 1–500 |
| `COMMUNICATION_WORKER_CONCURRENCY` | `4` | Maximum simultaneous handlers, 1–100 |
| `COMMUNICATION_WORKER_LEASE_SECONDS` | `60` | Lease duration, 1–3600 seconds |
| `COMMUNICATION_WORKER_MAX_ATTEMPTS` | `5` | Total claims before terminal exhaustion, 1–100 |
| `COMMUNICATION_WORKER_RETRY_BASE_DELAY_MS` | `1000` | Exponential retry base, 100–3600000 ms |
| `COMMUNICATION_WORKER_RETRY_MAX_DELAY_MS` | `60000` | Delay cap, 100–86400000 ms and at least the base |
| `COMMUNICATION_WORKER_SHUTDOWN_TIMEOUT_MS` | `10000` | Grace period before active handlers receive abort, 100–300000 ms |

Retry delays double per attempt, add bounded ±20% jitter, and cap at the configured maximum. No provider retry behavior is included.

## Database lifecycle and guarantees

Migration `20261225110000_com_be_02_outbox_worker.sql` adds service-role-only `SECURITY DEFINER` RPCs with fixed search paths. Claims select due `pending` rows ordered by availability and use `FOR UPDATE SKIP LOCKED`; one transaction marks them `processing`, sets the worker lease, and increments attempts and fencing tokens. Each claim size is capped at `min(batch size, concurrency)` so the worker does not hold unstarted in-memory leases.

Expired processing leases are recovered in a separate bounded, locked update. Events below the attempt limit return to `pending`; exhausted events become `failed`. Lease renewal, completion, and failure transitions require the current worker ID, fencing token, processing state, and an unexpired lease. A stale worker receives no successful transition. Database time determines lease expiry and retry availability.

Processing is at least once. A crash after handler work but before completion can cause the handler to run again after lease expiry; handlers must be idempotent. A handler with durable database side effects must call a handler-specific PostgreSQL function that applies the side effect and marks its event processed in the same transaction, then return `completed_atomically`. The generic `success` outcome is for handlers whose required work is complete before the worker's fenced completion RPC. No business handler is registered in COM-BE-02.

Unknown event types, unsupported versions, invalid envelopes and invalid handler payloads are terminal failures with safe category codes. Retryable handler outcomes and unexpected handler errors are rescheduled until attempts are exhausted. Event payloads and raw handler/DB error messages are not logged or persisted as failure metadata.

## Shutdown and operational limits

Each process uses a random UUID worker ID. Poll cycles are serialized; idle polling waits for the configured interval, and database errors are logged by safe error code before waiting. Shutdown stops new claims, aborts any in-flight poll RPC, wakes idle polling, lets active handlers finish during the configured grace period, then aborts active handler and database-operation signals. Any claim that cannot complete remains recoverable through lease expiry. Supabase service-role RPCs are the database access path; no public worker API or extra infrastructure is introduced.

## Verification

Worker unit tests cover enablement, typed registry resolution, unsupported type/version and invalid payload behavior, success, retry scheduling, atomic-handler completion, shutdown cancellation, database interruption handling and bounded backoff. Local PostgreSQL integration tests cover real worker processing, due-time filtering, bounded claims, concurrent disjoint claims, lease renewal/recovery, fencing rejection, retry exhaustion and client-role denial. Full suite: 89 files, 301/302 tests pass; the remaining failure is in `tests/institute-attendance.integration.test.ts:357` (manual attendance expects 201 but receives 409) and reproduces when that test is run alone. The communication worker tests pass.
