# External Delivery Processing, Attempts & Retries API

Centralized external communication delivery processing uses `institute_notification_deliveries` (durable per-destination/channel send queue) and `communication_delivery_attempts` (append-only provider attempt history).

Resend, SMTP, MSG91 SMS, Meta WhatsApp and MSG91 WhatsApp adapter foundations exist. Manual requests can now prepare StudentConnect-managed Resend email delivery rows after provider, sender, policy, contact and consent checks. Preparation persists `is_simulated = false` rows in the existing `queued` state; it does not reserve pricing/credits or call Resend. The worker remains simulated-only, and the execution billing guard rejects managed rows without a reservation, so prepared rows are not claimable or executable. COM-BE-17 accounting and real worker integration remain prerequisites. Only simulated provider execution (`is_simulated = true` outside production) is currently permitted.

## Permissions

- `communication.deliveries.read` — View masked deliveries, uncertain outcomes, and attempt history.
- `communication.deliveries.manage` — Retry eligible failed deliveries and cancel unprocessed deliveries.

Direct `authenticated` table reads on `institute_notification_deliveries` and `communication_delivery_attempts` are denied; raw `destination_snapshot` values and credentials are never returned by APIs.

## Endpoints (`/v1/institutes/:instituteId/communication/deliveries`)

- `GET /` (`read`) — Paginated delivery listing (`request_id`, `channel`, `provider`, `status`, `recipient_type`, `from`, `to`, `limit`, `offset`).
- `GET /:deliveryId` (`read`) — Safe delivery details (masked destination, status, timestamps, provider message ID, latest error classification, simulated flag).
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
