# COM-BE-09 — Individual & Bulk Communication

- **Status:** Implemented locally
- **Branch:** `feat/com-be-09-individual-bulk-communication` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-08
- **API contract:** [`docs/api/communication-requests.md`](../api/communication-requests.md)

## Scope

Implements centralized individual and bulk manual communication over the shared `communication_requests` and `communication_request_recipients` tables created in COM-BE-05, supporting students, guardians, institute members, and enquiries with union-semantics targeting, deduplication, preview, transactional idempotent submission, functional in-app worker processing, cancellation, and masked request/recipient history.

Real external delivery (SMTP/SES/MSG91/Meta), provider callbacks, pricing, credit reservation/settlement, scheduled execution (COM-BE-10), and automated domain event producers remain out of scope.

## Database and security

Migration [`20261226200000_com_be_09_individual_bulk_communication.sql`](../../supabase/migrations/20261226200000_com_be_09_individual_bulk_communication.sql) is applied to local Supabase without reset and synchronized surgically in `src/types/supabase.ts`:

- Adds institute permissions `communication.requests.read` and `communication.requests.send` (seeded to `administrator`).
- Extends `public.communication_requests` additively with `category`, `composition_mode`, `subject`, template snapshot references, `audience_criteria`, `request_hash`, `deferred_count`, `invalid_count`, `processed_count`, `failed_count`, `provider_summary`, `external_simulation_only`, submission/cancellation metadata, and expanded status CHECK (`submitted`, `queued`, `partially_completed`, `failed`).
- Extends `public.communication_request_recipients` additively with `enquiry_id` (tenant-safe FK to `student_enquiries`), `destination_masked`, `template_id`, `rendered_title`, `rendered_message`, `processing_status`, `processing_reason`, `processed_at`, and `notification_id`. Direct `authenticated` SELECT remains denied.
- Adds nullable tenant-safe `institute_notifications.communication_request_id` with partial index.
- Updates `communication_requests_staff_read` RLS so manual requests require `communication.requests.read` while announcements keep `communication.announcements.read`.
- Adds `service_role`-only RPCs:
  - `service_submit_communication_request(...)` — advisory-locked idempotency (`request_hash` conflict detection), atomic request + recipient snapshot insert + optional `communication.request_submitted@1` outbox enqueue.
  - `service_cancel_communication_request(...)` — row-locked cancellation for `draft|submitted|queued|scheduled`.
  - `service_handle_communication_request_submitted(...)` — fenced worker handler revalidating cancellation, active status, `auth_id`, settings, and `communication_v1` opt-outs before creating `institute_notifications` and updating final counts/status.

## Implementation modules

- `src/modules/communication/outbox/contracts.ts` — added `communication.request_submitted` event type.
- `src/modules/communication/requests/contracts.ts` — strict Zod schemas, `MAX_BULK_RECIPIENTS = 500`, masking (`maskEmail`, `maskPhone`), canonical SHA-256 `computeRequestHash`.
- `src/modules/communication/requests/targeting.ts` — union-semantics individual/bulk targeting (including `enquiry` + permission check), bounded queries, HMAC guardian fingerprinting, and smart personalized vs non-personalized guardian deduplication.
- `src/modules/communication/requests/requests.service.ts` — preview, provider/sender/template stack resolution, external dispatch guard, transactional submission, cancellation, paginated history and masked recipient outcomes.
- `src/modules/communication/requests/request-submitted.handler.ts` — registered in `src/modules/communication/worker/main.ts`.
- `src/modules/communication/requests/requests.routes.ts` — mounted under `/v1/institutes/:instituteId/communication` in `src/modules/institutes/institutes.routes.ts`.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm run build` — passed
- `tests/communication-requests.unit.test.ts` — **3/3 passed**
- `tests/communication-requests.integration.test.ts` — **1/1 passed**
- Combined COM-BE-09 re-run: **2/2 files, 4/4 tests passed** (2.05s)
- Other 16 M06 communication test suites (COM-BE-01–08) — **16/16 files, 70/70 tests passed** (inside the 18-file run)
- Local migration `20261226200000` applied without reset. No remote DB operations or real external messages.

## Remaining dependencies

- Scheduled communication & reminders execution: **COM-BE-10**.
- External delivery queue, retries, and provider adapters: **COM-BE-11–14**.
- Callbacks/reconciliation, pricing, allowances, and credits: **COM-BE-15–17**.
