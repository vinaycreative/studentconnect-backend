# COM-BE-13 — SMS Integration — MSG91

- **Status:** Implemented locally
- **Branch:** `feat/com-be-13-sms-msg91` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-12
- **API contract:** [`docs/api/communication-sms.md`](../api/communication-sms.md)

## Scope

Implements **MSG91** (`provider = 'msg91'`, `channel = 'sms'`) as the initial SMS provider for StudentConnect across managed and institute-owned configurations, reusing existing COM-BE-06–11 infrastructure. Real SMS dispatch remains blocked by COM-BE-11's billing execution guard. WhatsApp (`('whatsapp', 'msg91')` / `meta_cloud`) remains out of scope for **COM-BE-14**, public DLR webhooks for **COM-BE-15**, and pricing/allowances/credits for **COM-BE-16–17**.

## Database and migrations

No database migration was required; existing schemas (`communication_provider_configs`, `communication_sender_identities`, `communication_template_approvals`, `institute_notification_deliveries`, `communication_delivery_attempts`) already support `('sms', 'msg91')`, `sms_sender_id`, DLT metadata, and simulated/real approval scoping. No DB types changed.

## Implementation modules

- `src/modules/communication/deliveries/sms/phone.ts` — India-first `normalizeSmsPhone()` (explicit E.164, rejects ambiguous non-`+` numbers, blocks unapproved international routes).
- `src/modules/communication/deliveries/sms/segments.ts` — `estimateSmsSegments()` (GSM-7 160/153 with 2-septet extension chars + Unicode/UTF-16 70/67 for Hindi, Marathi, mixed scripts, emoji).
- `src/config/msg91.ts` & `src/config/resend.ts` (plus validated optional env fields in `src/config/env.ts`) — per-service config files centralizing endpoints, defaults, and managed bootstrap refs without bypassing encrypted DB credentials.
- `src/modules/communication/deliveries/sms/msg91-adapter.ts` — `Msg91SmsAdapter` (Flow API v5 via native `fetch`, `id_scope: 'request'`, no assumed idempotency key, error mapping inside HTTP `200`, secret redaction, `validateMsg91DltMetadata()`, `parseMsg91AccountBalance()`, `MSG91_DLR_STATUS_MAP`).
- `src/modules/communication/deliveries/sms/sms-adapter-registry.ts` — `resolveSmsAdapter()`.
- Updated `providers/registry.ts` (`('sms', 'msg91')` → `adapter_ready_dispatch_disabled`, `('whatsapp', 'msg91')` stays `not_implemented`, validated `region`/`dlt_entity_id`/quota fields), `deliveries/simulated-adapter.ts` (added MSG91 scenarios), `requests/requests.service.ts` (`sms_estimate` on preview), and `.env.example` (`MSG91_AUTH_KEY` placeholder).

## Verification

- `npm run typecheck` — passed.
- `npm run lint` — passed.
- `npm run build` — passed.
- `npx vitest run tests/communication-sms-msg91.unit.test.ts tests/communication-sms-msg91.integration.test.ts` — 2/2 files, 6/6 tests passed.
- Full M06 communication regression suite (COM-BE-01 through COM-BE-13) — 26/26 files, 91/91 tests passed (19.48s).

## Remaining dependencies

- WhatsApp integration (Meta Cloud & MSG91): **COM-BE-14**.
- Public webhooks & DLR reconciliation: **COM-BE-15**.
- Pricing, allowances & prepaid credits: **COM-BE-16–17**.
- Production prerequisites: DLT Principal Entity / telemarketer chain / sender header / content template approvals, encrypted managed credential provisioning, and billing safeguards.
