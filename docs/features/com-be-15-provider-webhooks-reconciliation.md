# Feature: Provider Webhooks & Delivery Reconciliation

- **Status:** In progress — webhook ingestion and manual reconciliation implemented; provider status lookup and approved suppression integration remain unavailable.
- **Branch:** `feat/com-be-15-provider-webhooks-reconciliation`

## Goal & scope

Accept authenticated Resend, MSG91 SMS, Meta WhatsApp, and MSG91 WhatsApp callbacks; persist safe delivery evidence durably; process it through the existing communication outbox worker; expose institute-authorized provider event history and manual recovery for uncertain deliveries. Real outbound communication remains disabled.

SMTP has no universal delivery callback in the current implementation and therefore retains provider-acceptance evidence only. Bounce and complaint events are preserved, but do not mutate consent or suppression because no approved suppression service/table exists.

## Contracts

- Webhook routes are listed in [communication webhooks API](../api/communication-webhooks.md). They require no CRM session and authenticate against active, real provider configurations.
- Resend uses Svix headers and exact raw-body HMAC verification with a five-minute timestamp window. Meta uses its GET verification challenge and `X-Hub-Signature-256`. MSG91 callbacks require the configured `x-studentconnect-webhook-secret` custom header.
- The physical `communication_provider_events` table stores event/account identifiers, event type/status/time, raw-body SHA-256, normalized safe fields, limited billing evidence, recipient hashes, processing state, and optional tenant/delivery/attempt references. Raw callback bodies, destinations, message text, and provider secrets are not stored.
- `service_ingest_communication_provider_event` inserts each event and a shared outbox wake-up in one PostgreSQL transaction. `(provider_config_id, event_key)` is unique; identical retries are idempotent and conflicting reuse errors.
- Provider event processing uses `platform.communication.provider_event_received` and the existing worker lease/fencing infrastructure. Correlation requires provider configuration, provider, channel, message/request ID, and recipient hash when supplied. Ambiguous/unmatched events remain available for reconciliation.
- Manual recovery is limited to uncertain deliveries, requires an active institute member and reason, and requeues only matching unmatched/failed verified events. It never resends a message.
- Delivery history: `GET /v1/institutes/:instituteId/communication/deliveries/:deliveryId/events`. Recovery: `POST .../:deliveryId/reconcile` with `{ "reason": "..." }` and `communication.deliveries.manage`.

## Provider capability and limits

| Provider | Implemented callback | Status lookup | Limitation |
| --- | --- | --- | --- |
| Resend | Svix-authenticated email event callbacks | Retrieve Email API exists; not called by this task | SMTP transport has no shared callback contract |
| MSG91 SMS | Authenticated per-recipient delivery reports | SMS Logs endpoint supports requestId and a three-day date window; not called by this task | Production credentials and provider API verification are absent |
| Meta WhatsApp | Challenge, app-secret signature, WABA/phone validation, sent/delivered/read/failed evidence | No message lookup integration in this task | Callback configuration needs production Meta setup |
| MSG91 WhatsApp | Authenticated outbound status callbacks | No supported lookup integrated | Callback status can reconcile only when IDs match |

No actual provider API behavior was verified with production credentials. Provider status lookup is not implemented; uncertain deliveries remain uncertain until authenticated callback evidence or an authorized manual reconciliation request matches them. Suppression-list integration remains a dependency for automatic bounce/complaint suppression.

## Credential and runtime setup

Webhook secrets are encrypted provider credentials, never returned by provider management APIs. Configure `webhook_signing_secret` for Resend, `app_secret` and `webhook_verify_token` for Meta, and `webhook_secret` for MSG91. Configure MSG91 to send the custom header above. Provider callback URLs require deployed HTTPS and the provider configuration UUID in the path. A real active configuration is required; simulated configurations are rejected.

Local signed fixtures and normalization are covered by unit tests. No actual provider calls or real messages were sent. The callbacks are not end-to-end verified against an external provider account.

## Verification

| Check | Evidence | Status |
| --- | --- | --- |
| Resend signature, timestamp, body tamper checks | `tests/communication-provider-webhooks.unit.test.ts` | Pass |
| Meta challenge/signature and provider normalization | Same focused unit suite | Pass |
| MSG91 per-recipient normalization and evidence | Same focused unit suite | Pass |
| Local migrations | `supabase migration up --local` (no reset) | Pass |
| Typecheck, lint, build | `npm run typecheck`, `npm run lint`, `npm run build` | Pass |
| Full repository suite | `npm test` | 112/113 files, 386/387 tests pass; unrelated platform auth bootstrap fixture fails because an active super administrator already exists in the local DB |

## Remaining work

- Implement status lookup/reconciliation for provider APIs where supported, using stored encrypted credentials and bounded requests.
- Integrate bounce/complaint suppression after an approved tenant-safe suppression model exists.
- Run local database-backed webhook/outbox/delivery correlation and authorization tests, including cross-tenant and duplicate-event cases.
- Configure deployed HTTPS callback URLs and verify against provider test accounts before claiming production verification.

