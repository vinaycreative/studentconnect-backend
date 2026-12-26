# Communication Backend — Frontend Integration Handoff

This handoff describes implemented backend groups and known unavailable behavior. Detailed request/response contracts live in the linked API documents. It does not imply production provider activation.

## API groups and authentication

| Consumer | Implemented API groups | Authentication and permissions | Readiness |
| --- | --- | --- | --- |
| Institute CRM | `/v1/institutes/:instituteId/notifications*`; `/announcements*`; `/communication/preview`, `/requests*`, `/cost-estimate`; `/communication/settings`, `/events`, `/reminders`; `/communication/providers*`; `/communication/sender-identities*`; `/communication/templates*`; `/communication/deliveries*`; `/communication/entitlements`, `/prices`, `/usage`, `/credits/*`, `/credit-purchases*` | Institute token + active institute context. Notification self-access uses the authenticated member. Other groups use documented permission keys such as `communication.requests.read/send`, `communication.settings.manage`, `communication.providers.*`, `communication.senders.*`, `communication.templates.*`, `communication.accounting.read`, `communication.credits.read/purchase`. | Core read and in-app workflows ready. External delivery and paid dispatch remain unavailable. |
| Platform administration | `/v1/platform/communication/overview`, requests, usage, providers, deliveries, provider events, purchases, ledger/accounting and credit adjustments | Platform token. `communication.platform.read` for inspection; `communication.credits.adjust` for the narrow adjustment API. Existing provider/template/price mutation permissions still apply. | Inspection and limited adjustment are implemented. Platform communication, alert resolution, and unsupported payment/delivery mutations are unavailable. |
| Student Portal | `/v1/student/notifications*`; `/v1/student/institutes/:instituteId/announcements*`; `/communication-preferences`; `/communication-preferences/effective`; `/communication-consent` | Student token and active institute context are derived from the authenticated student. No client student ID is accepted. | Notifications, announcement reads/attachment access and preferences are available. Consent status is read-only; no student consent write route exists. |
| Provider callbacks | `/v1/webhooks/communication/:provider`; `/v1/webhooks/payments/razorpay` | Provider-specific webhook authentication; Razorpay uses raw-body signature verification and event identity. | Durable communication callback ingestion and Razorpay evidence handling exist. Production endpoint registration and account secrets are not configured. |

## States and UI behavior

- Notification read state is `read` or `unread`; counts and read mutations are scoped to the authenticated recipient and institute.
- Delivery states include `queued`, `processing`, `deferred`, `retry_scheduled`, `provider_accepted`, `delivered`, `failed`, `suppressed`, `cancelled`, and `uncertain`. `provider_accepted` is not confirmed delivery. `uncertain` must not be described as failed or automatically retried.
- Request states include `draft`, `submitted`, `queued`, `scheduled`, `published`, `processing`, `completed`, `partially_completed`, `failed`, and `cancelled`.
- Provider configuration lifecycle includes `draft`, `validated`, `verified`, `active`, `disabled`, and `invalid`. Sender verification and activation are separate; simulated verification is not production verification.
- Template approvals are scoped to provider config/account, sender, channel, language and exact template version. Simulated approvals must be labeled as simulation.
- Announcement lifecycle includes `draft`, `scheduled`, `published`, `withdrawn`, and `archived`; read access follows the publication-time recipient snapshot, active student status, and expiration.
- Credit purchases and accounting values must preserve exact decimal strings. `*_micro_paise` are INR micro-paise; `1 INR = 100000000 micro-paise`. Do not convert money through floating point for financial decisions.
- Balance is ledger-derived available and reserved credit. An allowance is channel-specific and period-scoped; allowance reservation is designed to precede prepaid credit. Avoid presenting estimates as a final charge.

## Dependency order

1. Fetch institute or platform authorization context.
2. Read settings, entitlements and provider/sender/template readiness before showing actions.
3. Use preview and cost estimate before request submission.
4. Submit with a stable idempotency key and preserve conflict/error states.
5. Refresh request and delivery status from APIs; do not infer final delivery from provider acceptance.
6. Student Portal notification preferences affect notification creation; they do not change access to eligible published announcements.

## Local simulation and errors

Local simulated provider outcomes create no real message and do not prove production setup. Keep errors and empty states distinct: unavailable channel, missing consent, no eligible recipients, stale revision, insufficient entitlement/funds, rate limit, ambiguous provider outcome, and authorization failure have different meanings. Never expose provider credentials, raw webhook payloads, unmasked destinations or storage object keys.

## Known limitations

- Real external delivery remains disabled. COM-BE-17 reservations/settlements are not connected to delivery generation.
- COM-BE-14 WhatsApp provider-specific template component and media mapping is incomplete.
- Provider remote verification/template approval and some status lookup/reconciliation contracts are absent.
- Student self-service consent writes lack an approved actor/evidence contract.
- Platform-owned communication, platform alert resolution and several financial/delivery mutations lack approved authorization and audit contracts.
- Fee, academic, lifecycle and website event coverage has task-specific omissions documented in the COM-BE-19–22 feature notes.

See [`../features/com-be-25-final-backend-integration-verification.md`](../features/com-be-25-final-backend-integration-verification.md) for evidence and the task matrix.
