# Email Integration — Resend & SMTP

Approved provider direction:
- **StudentConnect-managed email:** **Resend** (`provider = 'resend'`)
- **Institute-owned email:** **SMTP** (`provider = 'smtp'`)
- **Amazon SES (`provider = 'ses'`):** **deferred** (existing DB identifiers retained for backward compatibility; rejected by `resolveEmailAdapter('ses')` with `PROVIDER_DEFERRED`).
- **Platform auth & invitation emails:** remain unchanged on `src/shared/email.service.ts`.

No separate email sending API is introduced; institute email requests use the centralized communication request and delivery pipeline. The Resend and SMTP adapters are implemented, but real dispatch remains disabled by the explicit delivery execution guard. In particular, COM-BE-17 reservation wiring and production credential/provider gates are not complete.

## Resend configuration & adapter

- **Config fields** (non-secret): `sending_domain`, optional `account_ref`, optional `daily_quota_limit`, `monthly_quota_limit`, `rate_limit_per_second`.
- **Credential field** (encrypted via COM-BE-06 AES-256-GCM envelope): `api_key`.
- **API endpoint:** `POST https://api.resend.com/emails` (Node native `fetch`, bounded timeout, zero extra SDK bloat).
- **Idempotency:** Sends `Idempotency-Key` (`sc-email-<deliveryId>-<sha256>` ≤ 256 chars). Per official Resend docs, retention is **24 hours**; retries after 24h on uncertain outcomes fail closed with `IDEMPOTENCY_WINDOW_EXPIRED`.
- **Published free-tier reference (account-scoped, not per-institute, not hardcoded):** 3,000 emails/month, 100 emails/day, 3 sending domains, 10 req/s default team rate limit, 1 webhook endpoint.
- **Error mapping:**
  - `200`/`201` `{ id }` → `accepted` (never `delivered`).
  - `401` → `config_failed` (`RESEND_AUTH_FAILED`).
  - `403` → `config_failed` (`RESEND_SENDER_FORBIDDEN`).
  - `429` `daily_quota_exceeded` → `config_failed` (`DAILY_QUOTA_EXCEEDED`).
  - `429` `monthly_quota_exceeded` → `config_failed` (`MONTHLY_QUOTA_EXCEEDED`).
  - `429` `rate_limit_exceeded` → `rate_limited` (honors `retry-after`).
  - `400`/`422` → `permanent_failed` (`INVALID_DESTINATION` / `RESEND_VALIDATION_ERROR`).
  - `5xx` → `retryable_failed` (`RESEND_SERVER_ERROR`).
  - Timeout/network abort → `uncertain` (`RESEND_TIMEOUT_UNKNOWN`).
- **Webhook mapping contract (for COM-BE-15):**
  - `email.sent` → `provider_accepted`
  - `email.delivered` → `delivered`
  - `email.delivery_delayed` → `deferred`
  - `email.bounced` → `failed`
  - `email.complained` / `email.suppressed` → `suppressed`
  - `email.failed` → `failed`
  - `email.opened` / `email.clicked` → `ignored` (not delivery confirmation).

## Manual Resend domain verification

1. Add the sending domain in Resend Dashboard and configure SPF/DKIM/DMARC DNS records manually.
2. Confirm domain shows **Verified** in Resend before creating verified sender identities.
3. Keep sending-only API keys separate from administrative domain-inspection keys; never store unrestricted credentials for routine delivery.

## Institute-owned SMTP adapter & security

- Reuses existing `nodemailer` dependency; completely isolated from platform auth SMTP config.
- Live execution-time SSRF/DNS-rebinding defense (`assertSafeSmtpTarget`) blocks:
  - `localhost`, `*.localhost`, `*.local`
  - IPv4 loopback (`127.0.0.0/8`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local / cloud metadata (`169.254/16`), unspecified (`0/8`), multicast
  - IPv6 `::`, `::1`, `fc00::/7`, `fd00::/8`, `fe80::/10`, multicast, and IPv4-mapped IPv6 (`::ffff:127.0.0.1`)
- Enforces TLS (`secure: true` or `requireTLS: true`, `tls: { rejectUnauthorized: true }`); rejects plaintext authentication (`SMTP_TLS_REQUIRED`).
- SMTP acceptance is strictly `accepted` (never `delivered`). `EAUTH`/`535` → `config_failed`, `ETIMEDOUT`/`ESOCKET` → `uncertain`, `4xx` → `retryable_failed`, `5xx` → `permanent_failed`.

## Optional future real-provider smoke test

Do **not** execute during automated tests/CI: once COM-BE-15–17 safeguards are live and an explicit test recipient is approved, provision an encrypted Resend config, verify domain DNS manually, send a single test message to the authorized recipient, and inspect `provider_message_id` and webhook event receipt.
