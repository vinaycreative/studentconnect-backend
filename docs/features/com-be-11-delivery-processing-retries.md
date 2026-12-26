# COM-BE-11 — Delivery Processing, Attempts & Retries

- **Status:** Implemented locally
- **Branch:** `feat/com-be-11-delivery-processing-retries` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-10
- **API contract:** [`docs/api/communication-deliveries.md`](../api/communication-deliveries.md)

## Scope

Implements the durable external delivery queue (`institute_notification_deliveries`), immutable append-only attempt log (`communication_delivery_attempts`), common `ProviderDeliveryAdapter` contract, deterministic `SimulatedProviderAdapter`, centralized retry classification & exponential backoff with jitter/`Retry-After`, mandatory billing readiness guard blocking all real dispatch, safe crash recovery (`no attempt → requeued`, `started attempt → uncertain`), optional `DeliveryWorker` inside the existing worker process, idempotent delivery generation, and masked delivery/attempt history APIs.

Real SMTP/SES/MSG91/Meta adapters (COM-BE-12–14), provider callbacks/reconciliation (COM-BE-15), pricing, allowances, and credits (COM-BE-16–17) remain out of scope.

## Database and security

Migration [`20261226240000_com_be_11_delivery_processing_retries.sql`](../../supabase/migrations/20261226240000_com_be_11_delivery_processing_retries.sql) is applied to local Supabase without reset and synchronized surgically in `src/types/supabase.ts`:

- Permissions: `communication.deliveries.{read,manage}` (seeded to `administrator`).
- `public.institute_notification_deliveries`: tenant-safe FKs, reserved nullable billing snapshot columns (`price_id`, `billable_unit`, `currency`, `price_micro_paise`, `estimated_units`, `settled_units`, `settled_amount_micro_paise`, `usage_reservation_id`), unique `(institute_id, idempotency_key)`, partial due & stale-lease indexes, `service_role`-only access.
- `public.communication_delivery_attempts`: unique `(delivery_id, attempt_number)`, `private.protect_delivery_attempt()` immutability/delete-blocking trigger, `service_role`-only access.
- `service_role`-only RPCs: `service_claim_due_deliveries`, `service_start_delivery_attempt`, `service_finish_delivery_attempt`, `service_defer_or_suppress_delivery`, `service_recover_stale_deliveries`, `service_cancel_delivery`, `service_manual_retry_delivery`.

## Implementation modules

- `src/modules/communication/deliveries/adapter.ts` — `ProviderDeliveryAdapter`, normalized outcomes, `evaluateExecutionBillingGuard()`.
- `src/modules/communication/deliveries/simulated-adapter.ts` — deterministic zero-network `SimulatedProviderAdapter`.
- `src/modules/communication/deliveries/retry-policy.ts` — `classifyDeliveryOutcome()`, `computeRetryDelayMs()`.
- `src/modules/communication/deliveries/config.ts` — validated worker config (disabled by default, `onlySimulated: true`).
- `src/modules/communication/deliveries/delivery-generation.service.ts` — idempotent `generateDeliveriesForRequest()` (fails closed for `isSimulated: false`).
- `src/modules/communication/deliveries/delivery-worker.ts` — strict 10-step attempt execution boundary with lease fencing and per-provider concurrency tracking.
- `src/modules/communication/deliveries/deliveries.service.ts` & `deliveries.routes.ts` — mounted at `/v1/institutes/:instituteId/communication/deliveries`.

## Verification

- `npm run typecheck`, `npm run lint`, and `npm run build` — **passed**.
- `tests/communication-deliveries.unit.test.ts` (**3/3**) + `tests/communication-deliveries.integration.test.ts` (**1/1**) — **passed** (2.08s).
- Full 22-file M06 communication regression suite (COM-BE-01 through COM-BE-11): **22/22 files, 81/81 tests passed** (16.72s).

## Remaining dependencies

- Email integration (SMTP & Amazon SES): **COM-BE-12**.
- SMS integration (MSG91): **COM-BE-13**.
- WhatsApp integration (Meta Cloud & MSG91): **COM-BE-14**.
- Callbacks & remote reconciliation: **COM-BE-15**.
- Pricing, allowances & prepaid credits: **COM-BE-16–17**.
