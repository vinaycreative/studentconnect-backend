# Platform Communication Administration API

This is the backend contract handoff for the Platform Administration application. It describes only routes registered in `src/app.ts`. The backend is authoritative; institute CRM and Student Portal routes are separate and are not platform-wide substitutes.

## Authentication and access

Every route below requires a valid platform administrator bearer token (`requirePlatformAuth`). No institute context header is required. Read permissions are checked on every request; platform authentication alone does not grant communication access.

| Permission | Access |
|---|---|
| `communication.platform.read` | Platform communication reads listed below, including safe managed provider/sender/template reads and pricing reads. |
| `communication.credits.adjust` | Credit adjustment only. Finance has read and adjustment access; super admin has both. |
| `communication.providers.manage` | Managed provider and sender writes; also permits their reads. |
| `communication.templates.manage` | System template and managed approval writes; also permits their reads. |
| `plans.manage` | Communication price writes; also permits price reads. |
| `subscriptions.read` | The accounting inspection route only, alongside `communication.platform.read`. |

All success responses use `{ "data": ... }`; paged resources use `{ "data": [...], "pagination": { "limit", "offset", "total" } }`. Query parsers are strict: unknown query/body keys are rejected. UUID path parameters are validated. Validation errors use the shared API error envelope. The admin read routes map database failures to `500 PLATFORM_COMMUNICATION_READ_FAILED`.

## Overview and platform-wide inspection

All routes in this section require `communication.platform.read`.

| Method and path | Query / response | Behavior |
|---|---|---|
| `GET /v1/platform/communication/overview` | Optional `from`, `to` ISO datetimes with offsets. Returns RPC overview data. | Defaults to a 30-day interval ending at `to` or now; interval cannot exceed 366 days (`400 DATE_RANGE_TOO_LARGE`). Overview includes request/delivery counts, dimensions, institutes with non-simulated deliveries, allowance use, settled prepaid micro-paise, funded purchases and outstanding reconciliation counts. Success rate counts delivered over `provider_accepted + delivered + failed + uncertain` non-simulated deliveries. |
| `GET /v1/platform/communication/requests` | `institute_id?`, `status?` (1–32 chars), `channel?` (`in_app\|email\|sms\|whatsapp`), `from?`, `to?`, `limit?` (1–100, default 50), `offset?` (0–1,000,000, default 0). | Newest first. Returns request metadata and exact total. `from` is inclusive and `to` exclusive on `created_at`. |
| `GET /v1/platform/communication/usage` | `institute_id?`, `channel?` (`email\|sms\|whatsapp`), `from?`, `to?`, page fields as above. | Production usage periods only (`is_test=false`), newest `period_start` first. Adds derived `remaining_units` (`null` for unlimited; otherwise max of limit minus reserved and consumed). Date bounds filter `period_start`. |
| `GET /v1/platform/communication/deliveries` | `institute_id?`, `channel?`, `provider?` (`resend\|smtp\|ses\|msg91\|meta_cloud`), `provider_ownership_model?` (`managed\|institute`), `status?` (`queued\|processing\|deferred\|retry_scheduled\|provider_accepted\|delivered\|failed\|suppressed\|cancelled\|uncertain`), `is_simulated?` (coerced boolean), `from?`, `to?`, page fields. | Newest first; destination is already masked. Date bounds filter `created_at`. |
| `GET /v1/platform/communication/deliveries/:deliveryId` | UUID path. | Safe delivery projection including masked destination and status/timing/error metadata. `404 NOT_FOUND` if absent. |
| `GET /v1/platform/communication/deliveries/:deliveryId/attempts` | UUID path. | Up to 100 rows ordered by attempt number. Includes safe response metadata and correlation/status fields; excludes provider payload and contact destination. |
| `GET /v1/platform/communication/deliveries/:deliveryId/provider-events` | UUID path. | Up to 100 newest event metadata rows. Raw webhook body is excluded. |
| `GET /v1/platform/communication/purchases` | `institute_id?`, `purchase_status?` (1–32 chars), `payment_status?` (1–32 chars), `funding_status?` (`not_funded\|funded`), `from?`, `to?`, page fields. | Newest first. Monetary values are serialized as decimal strings. |
| `GET /v1/platform/communication/purchases/:purchaseId` | UUID path. | `{ purchase, payment_events }`; at most 20 newest safe event projections. No payment instrument data. `404 NOT_FOUND` if purchase absent. |
| `GET /v1/platform/communication/operational-alerts` | `institute_id?`, `status?` (`pending\|processing\|processed\|failed`), `from?`, `to?`, page fields. | Read-only selected communication outbox events. This is event inspection, not an alert-resolution workflow. |

Date filters are strict ISO datetimes with an explicit offset; when both are supplied, `to` must be later than `from`. There is no sorting parameter: each list has a fixed newest-first order.

## Institute-scoped platform inspection

These routes still use platform authentication and `communication.platform.read`. They allow a platform operator to inspect one institute by UUID; they do not issue an institute token or reuse CRM routes.

| Method and path | Query / response | Behavior |
|---|---|---|
| `GET /v1/platform/communication/institutes/:instituteId/providers` | Provider filters `channel?`, `provider?`, `status?`, `limit?` (1–100, default 20), `offset?` (0–100,000, default 0). | Only provider configs with institute ownership and that exact institute ID. Uses safe provider projections. |
| `GET /v1/platform/communication/institutes/:instituteId/providers/:providerConfigId` | UUID path parameters. | Safe config metadata for the specified institute-owned provider. Credentials and encrypted envelopes are never returned. |
| `GET /v1/platform/communication/institutes/:instituteId/credits/balance` | UUID path. | Ledger-derived available and reserved balance from the accounting service. |
| `GET /v1/platform/communication/institutes/:instituteId/credits/ledger` | `type?` (`verified_funding\|verified_test_purchase\|reservation\|settlement\|release\|adjustment\|compensating_adjustment`), `from?`, `to?`, page fields. | Immutable ledger history; monetary values are decimal strings. |
| `GET /v1/platform/communication/accounting/:instituteId` | Optional `is_test?` (coerced boolean, default false). | Existing reconciliation/period/recent ledger snapshot; requires either `communication.platform.read` or `subscriptions.read`. This is a distinct accounting inspection route. |

## Credit adjustment

`POST /v1/platform/communication/institutes/:instituteId/credits/adjustments` requires platform auth and `communication.credits.adjust`.

Required `Idempotency-Key` header: 1–200 characters matching `[A-Za-z0-9][A-Za-z0-9._:/-]*`.

Strict JSON body:

```json
{
  "adjustment_type": "goodwill_credit_grant",
  "direction": "grant",
  "amount_micro_paise": "100000000",
  "reason": "Approved customer service credit",
  "evidence_reference": "CASE-123",
  "is_test": false,
  "related_entry_id": "optional UUID for compensating_adjustment"
}
```

`adjustment_type`: `promotional_credit_grant | goodwill_credit_grant | accounting_correction | authorized_credit_deduction | compensating_adjustment`. `direction`: `grant | deduction`. `amount_micro_paise` is a positive decimal string, up to 16 digits and within the safe exact integer range. `reason` is trimmed, 10–500 chars; `evidence_reference` is trimmed, 1–500 chars. `is_test` defaults false. `related_entry_id` is a UUID and is required exactly for `compensating_adjustment`.

Returns `201` for a newly inserted ledger entry and `200` for an identical idempotent replay. The response includes the entry, `inserted`, and optional available/reserved balances as decimal strings. The operation appends an actor-attributed ledger entry; it does not mutate history. Test-scope adjustments are rejected in production (`403 TEST_ADJUSTMENT_FORBIDDEN`). Stable conflict errors include `409 ADJUSTMENT_IDEMPOTENCY_CONFLICT`, `409 CREDIT_BALANCE_INSUFFICIENT`, and `409 COMPENSATION_INVALID`; missing/invalid key is `400 IDEMPOTENCY_KEY_REQUIRED`, malformed compensating linkage is `400 ADJUSTMENT_REFERENCE_INVALID`.

## Reused managed provider and sender APIs

These are platform-owned management APIs, not test-send or health-check APIs. Reads accept `communication.platform.read` or the corresponding management permission. Writes require `communication.providers.manage`.

### Managed providers — `/v1/platform/communication/providers`

- `GET /supported` returns registry capability metadata. `GET /` accepts `channel?`, `provider?`, `status?`, `limit?` (1–100, default 20), `offset?` (0–100,000, default 0). `GET /:id` returns safe metadata.
- `POST /` creates a managed draft. Body: `channel` (`email|sms|whatsapp`), `provider` (`smtp|resend|ses|msg91|meta_cloud` subject to supported channel), `account_label` (1–120), `provider_account_id` (1–160), optional `is_simulated` (default false), `config` (object, default `{}`), and optional provider-validated `credentials` object. Response excludes secrets.
- `PATCH /:id` body requires `expected_version` positive integer and at least one of `account_label` or `config`; a config change resets verification.
- `PUT /:id/credentials` body requires `expected_version` and `credentials` object; credentials are encrypted and never returned.
- `POST /:id/validate` accepts optional `expected_version` and `simulate_verification`. This performs structural validation; simulation is restricted to simulated configurations outside production. It is not a provider health check.
- `POST /:id/activate` and `POST /:id/disable` accept optional `expected_version`. Activation requires the appropriate verified state.

Provider states include `draft`, `validated`, `verified`, `active`, `disabled`, and `invalid`. Status conflicts generally return `409`; unsupported channel/provider and invalid configuration return `400`; simulated configurations can return `403 SIMULATED_PROVIDERS_DISABLED`.

Resend is present in the supported provider registry for managed email. The API does not expose a Resend-specific health, quota, DNS/domain verification, or test-email endpoint. `credentials_configured` and provider status metadata are not proof that real sending is operational. The delivery worker remains simulated-only and real external dispatch is guarded off.

### Managed sender identities — `/v1/platform/communication/sender-identities`

- `GET /` accepts `channel?`, `provider_config_id?`, `verification_status?`, `activation_status?`, `limit?` (1–100, default 20), `offset?` (0–100,000, default 0). `GET /:id` returns sender metadata.
- `POST /` body requires `provider_config_id`, `identity_type` (`email_address|email_domain|sms_sender_id|whatsapp_phone`), `display_name` (1–120), `sender_value` (1–320), optional `reply_to_email`, `provider_identity_ref`, scalar-only safe `metadata`, and `is_simulated` (default false). Returns `201`.
- `PATCH /:id` requires positive `expected_version` and at least one supported mutable field. Verification-sensitive edits invalidate prior verification.
- `POST /:id/assignments` body `{ "institute_id": "UUID" }`; `DELETE /:id/assignments/:instituteId` changes a managed sender assignment.
- `POST /:id/simulate-verification` requires `expected_version` and `outcome` (`verified|rejected|revoked|pending_verification`), with optional `failure_reason`. Simulation is allowed only for simulated sender identities outside production.
- `POST /:id/activate` and `POST /:id/disable` accept optional `expected_version`.

Verification states are `unverified|pending_verification|verified|rejected|revoked`; activation states are `inactive|active|disabled`. Simulation is not remote provider verification and does not establish send readiness.

## System templates and managed approvals

All routes use `/v1/platform/communication/templates`. Reads accept `communication.platform.read` or `communication.templates.manage`; mutations require `communication.templates.manage`.

- `GET /variables` returns the typed variable registry.
- `GET /` accepts `template_key?`, `category?`, `channel?`, `language?`, `status?`, `limit?` (1–100, default 30), `offset?` (0–100,000, default 0). Status: `draft|active|disabled|archived`; categories are `announcement|enquiry|student|fees|attendance|academic|exam|website|communication|platform`.
- `POST /` creates a system template draft. Required: `template_key`, `category`, `channel`, `name`, `content`; optional `event_type`, `language` (default `en`), `subject`, `variable_schema`, `mandatory_variables`, `allow_customization` (default true). Content is validated for channel-specific structure and unsafe values.
- `GET /:id`, `PATCH /:id`, `POST /:id/versions`, `POST /:id/preview`, `POST /:id/activate`, and `POST /:id/archive` operate on system templates only. Patch requires `expected_revision` and a changed field; version creation requires `content` and optional `name`/`subject`; preview accepts optional `variables` and `timezone` (default `Asia/Kolkata`); activation requires `expected_revision`.
- `GET /approvals?template_id=UUID` lists managed approval records. `POST /approvals` creates a record from `template_id`, `provider_config_id`, optional `sender_identity_id`, `provider_template_ref`, `provider_template_category`, and `is_simulated` (default false). `POST /approvals/:approvalId/simulate-outcome` requires `expected_version` and outcome `pending_approval|approved|rejected|paused|revoked`, with optional provider reference/rejection reason.

Approval lifecycle statuses are `not_submitted|pending_approval|approved|rejected|paused|revoked`. The simulate-outcome route only supports simulated records outside production; it does not contact providers. Template lifecycle and provider approval do not enable real delivery.

## Communication pricing reuse

`/v1/platform/communication/prices` reads accept `communication.platform.read` or `plans.manage`; writes require `plans.manage`.

- `GET /` lists price versions. Filters include channel/provider/category/destination scope/status plus pagination; response is `{ data: { prices }, pagination }`.
- `GET /:priceId` returns `{ data: { price } }`.
- `POST /` creates a version using the validated price schema (channel, provider and ownership, destination scope, category, billable unit, currency, effective start, and managed selling price; provider cost is optional where permitted). Monetary inputs are decimal integer strings.
- `POST /:priceId/activate` activates an eligible scheduled price. `POST /:priceId/retire` requires `{ "reason": "10 to 500 characters" }`.

Plan feature and entitlement controls remain in `/v1/platform/plans` and `/v1/platform/features`; there is no separate communication entitlement administration API. The institute-side entitlement/pricing routes are not platform-wide inspection APIs.

## Capability audit and frontend scope

| Proposed capability | Status | Evidence / boundary |
|---|---|---|
| Communication overview and operational statistics | Fully supported for read-only overview | Overview RPC plus request, usage, delivery, purchase and outbox inspection. No aggregate alert resolution. |
| Platform announcements and supported audiences | Not supported | Announcement routes are institute-scoped (`/v1/institutes/:instituteId/announcements`) with institute authorship/audience rules. No platform-owned announcement route or audience contract. |
| Platform-owned system templates | Partially supported | System template CRUD/version/preview/archive and managed approvals exist. No remote approval submission/synchronization; simulated approval only remains simulated. |
| Global delivery logs and delivery details | Fully supported for inspection | Platform-wide filters and safe detail/attempt/provider-event views. Destinations are masked and raw webhook payloads excluded. |
| Institute-specific delivery filtering | Fully supported | `institute_id` filter on global delivery/request/usage/purchase/alert lists; explicit institute provider and ledger routes. |
| Failed delivery management and retries | Not supported for platform actors | Existing retry/reconcile/cancel routes require institute context and do not provide platform actor attribution. Platform API is read-only here. |
| Resend provider configuration and operational health | Partially supported | Managed provider config CRUD and safe state, plus simulated validation. No Resend health/quota/DNS verification API or real dispatch readiness signal. |
| Test email delivery | Not supported | No platform test-send route. Simulated worker outcomes are internal/test mechanisms, not a user-facing delivery API. |
| Global communication policies and channel availability | Not supported as platform-global controls | Institute settings/preferences and platform plan/feature entitlements exist separately. No global policy override or consolidated platform channel-availability endpoint. |
| Platform administrator notifications | Not supported | Backend notices target institute owners/members/students; no platform admin inbox/persistence API. Outbox inspection does not notify an admin. |
| Relevant audit history | Partial/backend-only | Credit adjustment ledger rows include actor and evidence; delivery attempts and provider events are inspectable. No general platform audit-history API. Existing operational/audit records need no additional frontend screen. |
| Institute provider/accounting inspection | Fully supported for safe read-only operations | Exact-institute provider projections, balance, ledger and accounting snapshot. |

### Essential and optional gaps

**Essential to a genuine platform-wide announcement screen:** approved platform ownership, audience/eligibility/consent rules, routes, persistence/projection and audit attribution. This is a new backend capability; institute announcement APIs cannot safely be reused as global operations.

**Essential only if operators must take delivery action:** platform-actor retry/reconcile/cancel authorization, eligibility, idempotency and audit contracts. Until then the UI can inspect failure and attempt history only.

**Optional operational enhancements:** a Resend health/quota/domain verification source and explicit test-email action. They are not required to build a configuration/metadata view, and test sending must remain gated while real dispatch is disabled. Alert resolution and a general audit API are also optional until an approved operational workflow requires them.

### Recommended Platform Administration navigation

- **Communication**
  - **Overview** — metrics and links into filtered requests, usage, purchases and deliveries.
  - **Delivery Logs** — global delivery list/detail with institute, channel, provider, status and simulation filters; read-only attempt and provider-event inspection.
  - **System Templates** — system template drafts, versions, previews and current approval/simulation state.
  - **Providers** — managed provider and sender configuration/status, with clear simulation and verification indicators. No test-send, quota, or health controls.

Do not add **Announcements** until platform-owned announcement APIs and audience rules exist. Do not add a global **Settings** page for policies/channel availability until a platform policy API exists. Keep price/plan entitlements in existing plan administration; credit adjustments belong in the existing finance/accounting workflow rather than a broad communication settings page.

### Minimum frontend task breakdown

1. Add the platform communication API client/types using platform auth and existing platform permission gates; model `communication.platform.read`, `communication.providers.manage`, `communication.templates.manage`, `plans.manage`, and `communication.credits.adjust` separately.
2. Build Overview using the overview endpoint and link to prefiltered request, usage, purchase, alert and delivery views.
3. Build read-only Delivery Logs and detail drawer for attempts/provider events; visibly distinguish simulated, provider accepted, delivered, failed and uncertain statuses. Do not show retry controls.
4. Build System Templates with draft/version/preview/activation/archive and managed approval simulation state, gated by template management permission. Label simulated approval as non-production evidence.
5. Build Providers for managed provider/sender config and assignment/status, keeping credential values write-only and never retaining them in UI state after submission. Clearly indicate that validation/verification metadata does not mean production delivery is enabled.
6. Defer platform announcements, provider health/test-send, global policy settings and platform notification UI until the corresponding backend contracts are approved and implemented.

## CRM and Student Portal boundary

CRM communication APIs under `/v1/institutes/:instituteId` support institute-owned announcements, staff communication, institute provider/settings and institute delivery actions under institute permissions. Student Portal announcement/notification APIs are self-scoped. Neither API family grants platform-wide audience scope. Platform UI must call `/v1/platform/...` endpoints above for platform operations and must not widen institute route usage by iterating over institute IDs.

## Verification source

Routes were cross-checked against router registration in `src/app.ts` and implementations in `platform-admin.routes.ts`, `providers/platform-providers.routes.ts`, `senders/platform-senders.routes.ts`, `templates/platform-templates.routes.ts`, `pricing/pricing.routes.ts`, and `accounting/accounting.routes.ts`. Existing detailed contracts are in [provider APIs](./communication-providers.md), [sender APIs](./communication-senders.md), [template APIs](./communication-templates.md), and [pricing/accounting references](./communication-pricing.md). The Platform Administration frontend repository is not present in the workspace, so this document is the backend handoff and does not alter frontend architecture.
