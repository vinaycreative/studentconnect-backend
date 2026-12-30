# External Delivery Processing, Attempts & Retries API

Centralized external communication delivery processing uses `institute_notification_deliveries` (durable per-destination/channel send queue) and `communication_delivery_attempts` (append-only provider attempt history).

Resend, SMTP, MSG91 SMS, Meta WhatsApp and MSG91 WhatsApp adapter foundations exist. Immediate manual requests may prepare StudentConnect-managed Resend email rows after provider, sender, policy, contact and consent checks. The backend then resolves the active `email` / `resend` / `managed` / `GLOBAL` / `standard` / `email_recipient` selling price and reserves one unit per delivery through COM-BE-17. The reservation RPC snapshots the price ID/version and exact INR micro-paise amount, applies the institute-month allowance first, and reserves eligible prepaid credits for the remainder in one atomic batch. No client estimate or submitted price is used.

Request creation, delivery generation and reservation remain separate commits. On a price, entitlement, allowance-period or credit failure, generated rows stay queued and unreserved, the request response and persisted email preparation summary report `blocked` with a safe reason, and delivery read APIs report `accounting_reservation_status: "unreserved"`. Retrying the same idempotent request reuses delivery rows and can complete reservation. Existing active reservations are reused; a failed batch creates no partial reservations. In-app processing remains independent.

The worker's scoped claim RPC supports simulated rows and fully reserved immediate or executed scheduled manual managed Resend email rows, plus the separately source-validated automatic fee reminder event. Managed claims require an eligible request-recipient mapping, active remotely verified provider and assigned sender, and exact non-test reservation/price snapshots before they enter the bounded batch. The worker rechecks current request, contact, policy, preferences, consent and entitlement, validates private attachment references and loads authorized bytes, then atomically locks the request/reservation/delivery and creates a started attempt before provider I/O. The legacy boolean claim RPC now rejects `p_only_simulated: false`. These execution paths are available only behind the internal `realDispatchEnabled` gate; the production worker config hardcodes that gate to `false`, so production continues to claim simulated rows only. No credentials are decrypted and no Resend request is made while the production gate is off.

Manual request `attachments` are durable private file references, not public URLs. At provider execution the worker confirms tenant ownership and stored metadata, applies the existing 10-file/10-MiB-per-file allowlist and the provider's 40-MiB Base64 total limit, reads from the private academic file bucket and sends Resend `attachments` with `filename`, Base64 `content`, and `content_type`. Missing, changed, unauthorized or unsupported files fail closed before an attempt starts.

For managed Resend email, a completed accepted attempt enqueues accounting reconciliation transactionally with attempt persistence. The accounting handler settles only from durable accepted/delivered attempt evidence; terminal API rejection releases only when no accepted or unresolved attempt exists. A separate verified-webhook path can settle an unresolved reservation, with provider configuration, unique delivery, recipient and message matching. Resend request tags carry the delivery UUID for safe correlation if the worker response was not persisted. Unknown outcomes remain uncertain and held; no timeout-based charge/refund is performed. Eligible cancellation or suppression before any attempt releases through the existing resolver. See [`../features/com-be-44-delivery-outcome-accounting-reconciliation.md`](../features/com-be-44-delivery-outcome-accounting-reconciliation.md).

## Permissions

- `communication.deliveries.read` — View masked deliveries, uncertain outcomes, and attempt history.
- `communication.deliveries.manage` — Retry eligible failed deliveries and cancel unprocessed deliveries.

Direct `authenticated` table reads on `institute_notification_deliveries` and `communication_delivery_attempts` are denied; raw `destination_snapshot` values and credentials are never returned by APIs.

## Endpoints (`/v1/institutes/:instituteId/communication/deliveries`)

- `GET /` (`read`) — Paginated delivery listing (`request_id`, `channel`, `provider`, `status`, `recipient_type`, `from`, `to`, `limit`, `offset`). Includes safe `accounting_reservation_status` (`unreserved`, `reserved`, `uncertain`, `settled`, `released`, or `not_applicable`).
- `GET /:deliveryId` (`read`) — Safe delivery details (masked destination, status, accounting reservation status, timestamps, provider message ID, latest error classification, simulated flag).
- `GET /:deliveryId/attempts` (`read`) — Ordered append-only attempt history (`attempt_number`, `status`, `request_correlation_id`, `provider_message_id`, `safe_response_meta`, `error_code`, `retryable`, `uncertain`, `next_retry_at`, `is_simulated`).
- `GET /:deliveryId/events` (`read`) — Safe authenticated provider event history for this delivery; omits raw callback data and recipient addresses.
- `POST /:deliveryId/reconcile` (`manage`) — Request evidence-based recovery for an `uncertain` delivery (`{ reason }`, 10–500 characters). Requeues only matching unmatched/failed provider events and never retries/resends the delivery itself.
- `POST /:deliveryId/retry` (`manage`) — Manual retry for eligible `failed` deliveries only. Rejects `uncertain` (`409 UNCERTAIN_DELIVERY_NOT_RETRYABLE`), permanent failures (`INVALID_DESTINATION`, `CONSENT_REVOKED`, `CONSENT_MISSING`, `OPTED_OUT`, `UNSUPPORTED_CHANNEL`), and non-failed deliveries (`409 DELIVERY_NOT_RETRYABLE`).
- `POST /:deliveryId/cancel` (`manage`) — Cancels eligible `queued`, `deferred`, or `retry_scheduled` deliveries (`{ reason? }`). Cannot recall `provider_accepted`, `delivered`, or `uncertain` deliveries.

## Delivery lifecycle & crash recovery

Statuses: `queued`, `processing`, `deferred`, `retry_scheduled`, `provider_accepted`, `delivered`, `failed`, `suppressed`, `cancelled`, `uncertain`.

- `provider_accepted` (`accepted_at`) is strictly distinct from confirmed `delivered` (`delivered_at`).
- Temporary deferral (`QUIET_HOURS`, `PROVIDER_CONCURRENCY_LIMITED`) does **not** consume a provider attempt.
- Expired leases with **no** `started` attempt are reclaimed to `queued`.
- Expired leases **with** a `started` attempt transition to `uncertain` (`WORKER_CRASH_UNKNOWN_OUTCOME`) and are **never** blindly retried.
- Completed attempt rows are permanently immutable and non-deletable via DB trigger `private.protect_delivery_attempt()`.
- Authenticated provider callbacks, event processing, and the event history/reconciliation endpoints are documented in [Communication Provider Webhooks](./communication-webhooks.md). An unmatched callback does not change delivery state until it correlates uniquely.

## Runtime configuration

Runs inside the existing worker entrypoint (`src/modules/communication/worker/main.ts`), disabled by default and restricted to `onlySimulated: true`:

- `COMMUNICATION_DELIVERY_WORKER_ENABLED` (default `false`)
- `COMMUNICATION_DELIVERY_POLL_INTERVAL_MS` (default `2000`)
- `COMMUNICATION_DELIVERY_BATCH_SIZE` (default `20`)
- `COMMUNICATION_DELIVERY_CONCURRENCY` (default `4` per provider configuration)
- `COMMUNICATION_DELIVERY_LEASE_SECONDS` (default `60`)
- `COMMUNICATION_DELIVERY_MAX_ATTEMPTS` (default `3`)
- `COMMUNICATION_DELIVERY_RETRY_BASE_DELAY_MS` (default `1000`)
- `COMMUNICATION_DELIVERY_RETRY_MAX_DELAY_MS` (default `60000`)
- `COMMUNICATION_DELIVERY_PROVIDER_TIMEOUT_MS` (default `10000`)
