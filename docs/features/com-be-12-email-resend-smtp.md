# COM-BE-12 — Email Integration — Resend & SMTP

- **Status:** Implemented locally
- **Branch:** `feat/com-be-12-email-resend-smtp` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-11
- **API contract:** [`docs/api/communication-email.md`](../api/communication-email.md)

## Scope

Implements the approved provider pivot from Amazon SES to **Resend** as the initial StudentConnect-managed email provider, alongside **institute-owned SMTP**, using existing COM-BE-06–11 infrastructure. Amazon SES is marked **deferred** while preserving historical DB identifiers. Platform authentication/invitation emails (`src/shared/email.service.ts`) remain completely unchanged.

Public webhook endpoints (COM-BE-15), SMS/WhatsApp adapters (COM-BE-13–14), pricing, allowances, and credits (COM-BE-16–17) remain out of scope. Real external dispatch remains blocked by COM-BE-11's billing execution guard.

## Database and security

Migrations [`20261226260000_com_be_12_resend_email_provider.sql`](../../supabase/migrations/20261226260000_com_be_12_resend_email_provider.sql) and [`20261226260001_com_be_12_drop_old_provider_combo_check.sql`](../../supabase/migrations/20261226260001_com_be_12_drop_old_provider_combo_check.sql) are applied locally without reset and additively add `'resend'` alongside `'ses'` on `communication_provider_configs`, `communication_sender_identities`, `communication_template_approvals`, and `institute_notification_deliveries` (dropping the superseded `chk_comm_provider_combo` constraint). No existing migrations were modified and no DB type columns changed.

## Implementation modules

- `src/modules/communication/providers/registry.ts` — added `resend` (`adapter_ready_dispatch_disabled`), updated `smtp` (`adapter_ready_dispatch_disabled`), marked `ses` `deferred`.
- `src/modules/communication/deliveries/email/smtp-security.ts` — live execution-time SSRF/DNS-rebinding IPv4/IPv6 validator.
- `src/modules/communication/deliveries/email/resend-adapter.ts` — `ResendEmailAdapter` (native `fetch`, `Idempotency-Key`, 24h retention guard, rate-limit vs daily/monthly quota mapping, error redaction, `RESEND_WEBHOOK_EVENT_MAP`).
- `src/modules/communication/deliveries/email/smtp-adapter.ts` — `SmtpEmailAdapter` (reuses `nodemailer`, TLS enforcement, SSRF checks, safe error classification).
- `src/modules/communication/deliveries/email/email-adapter-registry.ts` — `resolveEmailAdapter()`.
- Updated `senders/contracts.ts`, `templates/resolver.service.ts`, `templates/templates.service.ts`, `providers/providers.service.ts`, `requests/requests.service.ts`, and `.env.example`.

## Verification

- `npm run typecheck` — passed.
- `npm run lint` — passed.
- `npm run build` — passed.
- `npx vitest run tests/communication-email-adapters.unit.test.ts tests/communication-email-resend.integration.test.ts` — 2/2 files, 4/4 tests passed (1.78s).
- Full M06 communication regression suite (COM-BE-01 through COM-BE-12) — 24/24 files, 85/85 tests passed (17.38s).

## Remaining dependencies

- SMS integration (MSG91): **COM-BE-13**.
- WhatsApp integration (Meta Cloud & MSG91): **COM-BE-14**.
- Webhooks & remote reconciliation: **COM-BE-15**.
- Pricing, allowances & prepaid credits: **COM-BE-16–17**.
