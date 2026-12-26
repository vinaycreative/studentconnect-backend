# SMS Integration — MSG91

Approved provider direction:
- **SMS provider (managed & institute-owned):** **MSG91** (`provider = 'msg91'`, `channel = 'sms'`)
- **SMS vs WhatsApp separation:** `('sms', 'msg91')` and `('whatsapp', 'msg91')` have separate COM-BE-13/14 adapter foundations; both remain dispatch-disabled. WhatsApp has its own template, sender and consent requirements.
- No separate SMS sending API is introduced; all SMS requests flow through existing centralized communication requests and delivery queue (`COM-BE-09` through `COM-BE-11`).
- **Real external SMS dispatch remains disabled** until `COM-BE-15`–`17` safeguards and regulatory/DLT approvals are complete.

## Official MSG91 references

- Official docs entry point: https://docs.msg91.com/
- Flow API v5 (template-based SMS): `POST https://control.msg91.com/api/v5/flow/` (`authkey` header, `template_id`, `short_url`, `recipients: [{ mobiles, VAR1, ... }]`, optional `sender`, optional `unicode: '1'`).
- Account info/balance API (read-only operational check): `GET https://control.msg91.com/api/v1/account` (`cash_credits`). Never conflated with StudentConnect institute communication credits.
- Webhooks / DLR requirements: JSON payload, respond within 8s (`2XX` stops retries; `4XX`/`5XX` triggers retry). Public webhook endpoints belong to **COM-BE-15**.

## Provider configuration & ownership

- **Config fields** (non-secret): `route` (`transactional` | `promotional`), `country_code` (default `'91'`), `region` (default `'IN'`), optional numeric `dlt_entity_id` (10–25 digits), optional `daily_quota_limit`, `monthly_quota_limit`, `rate_limit_per_second`.
- **Credential field** (encrypted via COM-BE-06 AES-256-GCM envelope): `auth_key`. Never exposed in API responses or logs.
- **Managed vs institute-owned:** Both ownership models are supported on `communication_provider_configs` with strict global-or-same-tenant isolation and no automatic failover.
- **Per-service config & env placeholder:** `src/config/msg91.ts` centralizes MSG91 endpoints and defaults (`env.MSG91_AUTH_KEY` is validated in `src/config/env.ts` as a managed provisioning reference only; institute-owned keys belong exclusively in encrypted DB storage).

## Sender identities & DLT compliance

- Reuses `communication_sender_identities` (`identity_type = 'sms_sender_id'`) and `communication_template_approvals` bound to exact template version, provider config, language, and sender identity scope.
- Structural validator `validateMsg91DltMetadata()` checks numeric Principal Entity ID (10–25 digits), numeric DLT Content Template ID (10–25 digits), and sender header format (`^[A-Za-z0-9_-]{3,20}$`).
- Structural validation or simulated verification **never** asserts live TRAI/DLT/provider approval. Managed MSG91 accounts cannot legally send using arbitrary institute sender IDs without explicit PE–TM–sender–template authorization.
- Custom SMS content is rejected (`CUSTOM_CHANNEL_NOT_PERMITTED`); all SMS messages must use an approved template.

## Phone normalization & SMS segment estimation

- `normalizeSmsPhone()` (`src/modules/communication/deliveries/sms/phone.ts`):
  - India-first: accepts 10-digit Indian mobiles (`[6-9]\d{9}`), `91`-prefixed 12-digit Indian mobiles, and explicit `+91` E.164 numbers.
  - Emits canonical `e164` (`+919876543210`) and MSG91 `providerNumber` (`919876543210`, no leading `+`).
  - Rejects ambiguous non-`+` numbers (`AMBIGUOUS_COUNTRY_CODE`) instead of silently prepending `91`.
  - Rejects non-Indian E.164 numbers unless explicitly allowed (`INTERNATIONAL_ROUTE_NOT_APPROVED`).
- `estimateSmsSegments()` (`src/modules/communication/deliveries/sms/segments.ts`):
  - **GSM-7:** 160 septets single, 153 septets per concatenated segment; extension chars (`\f^{}\\[~]|€`) count as 2 septets.
  - **Unicode (UCS-2 / UTF-16):** 70 code units single, 67 code units per concatenated segment (handles Hindi, Marathi, mixed scripts, and supplementary emoji surrogate pairs).
  - Exposed on `POST /v1/institutes/:instituteId/communication/preview` under `channel_readiness.sms.sms_estimate` (informational only; **not** authoritative provider billing evidence).

## MSG91 adapter, idempotency, error mapping & DLR contract

- Implemented in `src/modules/communication/deliveries/sms/msg91-adapter.ts` using Node native `fetch` (zero extra SDK dependency).
- **No provider-side idempotency key:** `capabilities.supportsIdempotencyKey = false`. Network timeouts, aborts, and HTTP `5xx` responses map to `uncertain` so the delivery worker never blinds-retries and creates duplicate SMS charges/sends.
- **Request-level tracking:** MSG91 returns a request-level `request_id` (`safeMeta.id_scope = 'request'`), saved as `provider_message_id` and `safeMeta.provider_request_id` (`provider_accepted`, never `delivered`).
- **Error mapping (inspects JSON `type` and `code` even on HTTP `200`):**
  - `101`/`202` → `permanent_failed` (`INVALID_DESTINATION`)
  - `102` → `permanent_failed` (`SMS_BODY_MISSING`)
  - `201`/`207` / HTTP `401` → `config_failed` (`MSG91_AUTH_FAILED`)
  - `208` → `config_failed` (`MSG91_IP_BLOCKED`)
  - `203`/`211` → `config_failed` (`MSG91_DLT_OR_SENDER_INVALID`)
  - `301` → `config_failed` (`PROVIDER_BALANCE_EXHAUSTED`)
  - `302`/`303` → `config_failed` (`MSG91_ACCOUNT_RESTRICTED`)
  - `306` → `retryable_failed` (`MSG91_ROUTE_TIME_RESTRICTED`)
  - `310` → `permanent_failed` (`SMS_TOO_LONG`)
  - `311` → `retryable_failed` (`MSG91_DUPLICATE_WINDOW`, 15s delay)
  - `400`/`401`/`403` → `config_failed` (`MSG91_TEMPLATE_INVALID_OR_UNAPPROVED`)
  - `402` → `permanent_failed` (`MSG91_CONTENT_BLOCKED`)
  - HTTP `429` → `rate_limited` (honors `retry-after`)
  - HTTP `5xx` / timeout → `uncertain`
- **DLR webhook mapping contract (`MSG91_DLR_STATUS_MAP`, for COM-BE-15):**
  - `under process`, `submitted` → `provider_accepted`
  - `sent`, `delivered` → `delivered`
  - `absent subscriber` → `deferred`
  - `failed`, `undelivered`, `expired`, `rejected by provider` → `failed`
  - `blocked number`, `dnd`, `ndnc error` → `suppressed`

## Local simulation

`SimulatedProviderAdapter` supports deterministic MSG91 scenarios without network calls: `accept`, `deliver`, `rate_limited`, `balance_exhausted`, `invalid_auth`, `invalid_sender`, `missing_dlt_approval`, `invalid_template_variables`, `invalid_destination`, `temporary_failure`, `permanent_failure`, `timeout_uncertain`, and `uncertain`.
