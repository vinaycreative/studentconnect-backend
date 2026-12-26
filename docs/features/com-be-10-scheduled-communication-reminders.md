# COM-BE-10 — Scheduled Communication & Reminders

- **Status:** Implemented locally
- **Branch:** `feat/com-be-10-scheduled-communication-reminders` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-09
- **API contract:** [`docs/api/communication-scheduling.md`](../api/communication-scheduling.md)

## Scope

Implements bounded, multi-instance-safe execution of scheduled announcements, scheduled individual/bulk communication requests, quiet-hours deferral, schedule rescheduling/cancellation concurrency guards, and a reusable domain reminder occurrence & revalidation framework.

Domain-specific automated reminder producers (COM-BE-19–22), external delivery queues/retries/adapters (COM-BE-11–14), callbacks, pricing, allowances, and credits remain out of scope. Existing `pg_cron` jobs are untouched; external provider calls never occur from PostgreSQL or `pg_cron`.

## Database and security

Forward migrations [`20261226220000_com_be_10_scheduled_communication_reminders.sql`](../../supabase/migrations/20261226220000_com_be_10_scheduled_communication_reminders.sql) and [`20261226220001_com_be_10_submit_scheduled_request.sql`](../../supabase/migrations/20261226220001_com_be_10_submit_scheduled_request.sql) are applied to local Supabase without reset and synchronized surgically in `src/types/supabase.ts`.

## Implementation modules

- `src/modules/communication/scheduler/config.ts` — validated scheduler runtime config (disabled by default).
- `src/modules/communication/scheduler/reminder-engine.ts` — bounded deterministic occurrence calculator reusing COM-BE-04 reminder policies.
- `src/modules/communication/scheduler/reminder-registry.ts` — typed `DomainReminderHandler` contract with mandatory `revalidate()`.
- `src/modules/communication/scheduler/scheduler.ts` — `CommunicationScheduler` (overlap-guarded, injectable clock, graceful shutdown, missed-schedule detection, quiet-hours deferral, multi-instance `SKIP LOCKED` claims, safe structured logging).
- Extended `src/modules/communication/requests/{contracts,requests.service,requests.routes}.ts` (`scheduled_at`, `/reschedule`, shared execution snapshot builder preserving pinned template versions).
- Extended `src/modules/communication/announcements/announcements.service.ts` (`execution_status: 'scheduled'`).
- Wired optional scheduler into `src/modules/communication/worker/main.ts` and raw env vars into `src/config/env.ts`.

## Verification

- `npm run typecheck`, `npm run lint`, and `npm run build` — **passed**.
- `tests/communication-scheduler.unit.test.ts` — **2/2 passed**.
- `tests/communication-scheduler.integration.test.ts` — **1/1 passed** (covers scheduled announcement due gating, concurrent 2-scheduler `SKIP LOCKED` publication, rescheduling & cross-institute `404`, quiet-hours deferral & resumption, bulk cancellation, and controlled reminder handler revalidation/suppression/dedup).
- All 20 M06 communication test suites (COM-BE-01 through COM-BE-10): 19/20 passed on first run (76/77 tests); after updating COM-BE-05's old `'pending_scheduler_com_be_10'` assertion to `'scheduled'`, `tests/announcements.integration.test.ts` passes (**77/77** combined).

## Remaining dependencies

- External delivery processing, attempts, retries, and provider adapters: **COM-BE-11–14**.
- Callbacks/reconciliation, pricing, allowances, and credits: **COM-BE-15–17**.
- Domain reminder producers: **COM-BE-19** (student/enquiry), **COM-BE-20** (fees), **COM-BE-21** (academic/exam), **COM-BE-22** (website/subscription/operational).
- Specific missed-reminder expiration grace periods per category remain pending product confirmation.
