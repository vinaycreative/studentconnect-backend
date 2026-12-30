# Scheduled Communication & Reminders

Centralized scheduling enables automatic execution of scheduled announcements, scheduled individual/bulk manual communication requests, and a reusable domain reminder occurrence framework — reusing existing PostgreSQL tables, `shared_outbox_events`, the backend communication worker, `communication_settings.reminders`, and quiet-hours evaluation.

**No generic job queue table** or separate scheduler microservice is created. Production real external delivery remains disabled by the worker's hardcoded dispatch gate.

## Infrastructure reuse & schema

Migrations [`20261226220000_com_be_10_scheduled_communication_reminders.sql`](../../supabase/migrations/20261226220000_com_be_10_scheduled_communication_reminders.sql) and [`20261226220001_com_be_10_submit_scheduled_request.sql`](../../supabase/migrations/20261226220001_com_be_10_submit_scheduled_request.sql):

- `public.institute_announcements`: adds `execution_locked_until`, `execution_locked_by`, `execution_fencing_token`.
- `public.communication_requests`: adds `scheduled_at`, `schedule_revision`, `executed_at`, `execution_locked_until`, `execution_locked_by`, `execution_fencing_token`, `deferred_until` and partial due index `idx_communication_requests_scheduled_due`.
- `public.communication_reminder_occurrences`: minimal tenant-safe deduplication ledger keyed by `(institute_id, occurrence_key)` (service-role only).
- `service_role`-only RPCs:
  - `service_claim_due_scheduled_announcements(p_scheduler_id, p_batch_size, p_lease_seconds)` (`FOR UPDATE SKIP LOCKED`)
  - `service_claim_due_scheduled_requests(p_scheduler_id, p_batch_size, p_lease_seconds)` (`FOR UPDATE SKIP LOCKED`)
  - `service_reschedule_communication_request(p_institute_id, p_request_id, p_actor_member_id, p_expected_schedule_revision, p_scheduled_at)` (validates future DB time, increments `schedule_revision`, clears stale lease)
  - `service_finalize_scheduled_request(...)` (fenced state transition, recipient snapshot insert, optional outbox enqueue with `available_at` deferral)
  - `service_release_scheduled_announcement(...)`
  - Updated `service_submit_communication_request(...)` persists `scheduled_at` and skips premature recipient snapshotting/outbox enqueue when `status = 'scheduled'`.

## API additions

- `POST /v1/institutes/:instituteId/announcements/:id/schedule` (COM-BE-05) — now returns `execution_status: 'scheduled'`.
- `POST /v1/institutes/:instituteId/communication/requests` (COM-BE-09) — accepts optional `scheduled_at` (future ISO timestamp with offset). Creates `status: 'scheduled'`, `schedule_revision: 1` without freezing recipients or enqueuing outbox until due time.
- Scheduled manual requests with email revalidate recipients and current eligibility when due. The scheduler finalizes the recipient snapshot, creates managed Resend delivery rows, then reserves current authoritative allowance/credit pricing before the worker may claim them. Email-only requests are finalized as published; combined in-app/email requests retain the in-app outbox flow. Recovery scans finalized scheduled requests and idempotently completes missing delivery preparation/reservations. Existing claim fencing requires `executed_at` for any request retaining `scheduled_at`, so a not-yet-due request cannot execute.
- `POST /v1/institutes/:instituteId/communication/requests/:requestId/reschedule` (`communication.requests.send`) — `{ scheduled_at, expected_schedule_revision? }`. Invalidates prior schedule occurrence by incrementing `schedule_revision`.
- `POST /v1/institutes/:instituteId/communication/requests/:requestId/cancel` — cancels eligible `scheduled` requests; workers and scheduler ignore cancelled rows.
- Reminder policies continue to use COM-BE-04's existing `/v1/institutes/:instituteId/communication/settings` and `/reminders` endpoints.

## Runtime configuration

Disabled by default; runs inside the existing worker entrypoint (`src/modules/communication/worker/main.ts`):

- `COMMUNICATION_SCHEDULER_ENABLED` (default `false`)
- `COMMUNICATION_SCHEDULER_INTERVAL_MS` (default `15000`, range `1000`–`300000`)
- `COMMUNICATION_SCHEDULER_BATCH_SIZE` (default `20`, range `1`–`200`)
- `COMMUNICATION_SCHEDULER_LEASE_SECONDS` (default `60`, range `10`–`600`)

## Reminder occurrence & handler framework

- `calculateReminderOccurrences(...)` in `src/modules/communication/scheduler/reminder-engine.ts` computes deterministic, bounded occurrences (`before_*`, `at_due`/`on_due_date`, `after_*`) from COM-BE-04 reminder policies with stable keys `${category}:${resourceType}:${resourceId}:v${deadlineRevision}:${intervalKey}`.
- `DomainReminderHandler` / `ReminderHandlerRegistry` in `src/modules/communication/scheduler/reminder-registry.ts` enforces mandatory `revalidate()` before any reminder occurrence is queued so paid installments, completed follow-ups, cancelled lectures, rescheduled exams, submitted assignments, and renewed subscriptions suppress obsolete reminders.
- Domain-specific reminder producers are pending **COM-BE-19 through COM-BE-22**.
