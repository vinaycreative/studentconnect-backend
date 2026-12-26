# Communication Providers & Credential Security API

Provider configuration supports two ownership models over `communication_provider_configs`:
- **StudentConnect-managed (`ownership_model = 'managed'`)**: `institute_id IS NULL`; managed by platform administrators with `communication.providers.manage`.
- **Institute-owned (`ownership_model = 'institute'`)**: scoped strictly to one institute; viewed with `communication.providers.read` and mutated with `communication.providers.manage`.

Credentials are encrypted at rest with dedicated **AES-256-GCM** envelopes (`COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY`, completely independent of `SUPABASE_JWT_SECRET`). Plaintext credentials, ciphertext, IVs, authentication tags, and `encryption_key_version` are **never** returned by any API endpoint, and `authenticated` clients have zero `SELECT` privilege on `credential_envelope` or `encryption_key_version`.

External delivery adapters belong to **COM-BE-12–14** and sender identity management belongs to **COM-BE-07**. No endpoint here sends live messages or calls real provider APIs.

## Supported provider registry

| Channel | Provider | Ownership models | Required credentials | Optional credentials |
|---|---|---|---|---|
| `email` | `smtp` | `managed`, `institute` | `username`, `password` | — |
| `email` | `ses` | `managed`, `institute` | `access_key_id`, `secret_access_key` | — |
| `sms` | `msg91` | `managed`, `institute` | `auth_key` | — |
| `whatsapp` | `meta_cloud` | `managed`, `institute` | `access_token` | `app_secret` |
| `whatsapp` | `msg91` | `managed`, `institute` | `auth_key` | — |

`in_app` is built-in and requires no external provider configuration.

WhatsApp provider configuration uses a non-secret WABA ID for Meta and an optional account/integrated-number reference for MSG91. Meta's phone-number ID is held by the sender identity's `provider_identity_ref`, distinct from WABA ID and E.164 sender display number. Configured rate/quota fields are operator inputs; provider-specific production limits are not inferred. Both WhatsApp adapters are internally registered, but the integration status remains `adapter_ready_dispatch_disabled` and the delivery worker continues to execute only simulated sends. Provider template approval remains simulated-only in the current API. See [`communication-whatsapp.md`](communication-whatsapp.md).

## Platform APIs (`/v1/platform/communication/providers`)

Read operations accept `communication.platform.read` or `communication.providers.manage`; mutations require `communication.providers.manage`.

- `GET /supported` — returns supported provider/channel capability metadata.
- `GET /` — lists managed provider configurations (`channel`, `provider`, `status`, `limit`, `offset`).
- `POST /` — creates a managed provider configuration (`status: 'draft'`).
- `GET /:id` — returns safe configuration details (never credential material).
- `PATCH /:id` — updates `account_label` or non-secret `config` (`expected_version`). Non-secret config changes invalidate prior verification back to `draft`.
- `PUT /:id/credentials` — replaces encrypted credentials (`expected_version`, `credentials`). Invalidates prior verification back to `draft` (or stays `disabled`).
- `POST /:id/validate` — performs local structural validation only (`{ expected_version?, simulate_verification? }`). Simulated verification is allowed **only** when `is_simulated = true` outside production; real providers are never marked remotely verified here.
- `POST /:id/activate` — activates a verified configuration (`real` providers require `verification_mode = 'remote'`).
- `POST /:id/disable` — disables a configuration (cannot be selected for new use; history preserved).

## Institute APIs (`/v1/institutes/:instituteId/communication/providers`)

Requires institute auth, active membership and active subscription context.

- `GET /supported` (`communication.providers.read`) — returns supported provider/channel metadata.
- `GET /managed` (`communication.providers.read`) — lists active/verified StudentConnect-managed providers selectable by the institute (no credentials).
- `GET /` (`communication.providers.read`) — lists institute-owned configurations only.
- `POST /` (`communication.providers.manage`) — creates an institute-owned configuration (`status: 'draft'`).
- `GET /:id` (`communication.providers.read`) — returns safe institute-owned configuration details.
- `PATCH /:id` (`communication.providers.manage`) — updates `account_label` or non-secret `config` (`expected_version`).
- `PUT /:id/credentials` (`communication.providers.manage`) — replaces encrypted credentials (`expected_version`, `credentials`).
- `POST /:id/validate` (`communication.providers.manage`) — structural validation (and simulated verification when `is_simulated = true` outside production).
- `POST /:id/activate` (`communication.providers.manage`) — activates a verified institute-owned provider.
- `POST /:id/disable` (`communication.providers.manage`) — disables an institute-owned provider.
- `POST /select` (`communication.providers.manage`) — selects one provider config per external channel in `communication_settings` (`{ expected_version, channel, provider_config_id }`). Enforces global-or-same-tenant ownership, channel match, and non-disabled/non-invalid status via both service checks and a DB trigger.

## Key management & rotation runbook

- Generate a 256-bit key locally or in your secret manager (e.g. `openssl rand -hex 32`); **never** commit keys or reuse `SUPABASE_JWT_SECRET`.
- Configure:
  - `COMMUNICATION_CREDENTIAL_KEY_VERSION` (e.g. `v2`)
  - `COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY` (64 hex characters for the active version)
  - `COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS` (JSON map `{"v1":"<64-hex>"}` during rotation transitions only)
  - `COMMUNICATION_SIMULATED_PROVIDERS_ENABLED` (`true` default outside production, `false` in production)
- `META_WHATSAPP_ACCESS_TOKEN` (optional managed provisioning reference only; it is never used as runtime delivery credentials)
- Rotation procedure (internal CLI only — no public HTTP endpoint):
  1. Provision the new key version as active and move the old key into `COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS`.
  2. Dry-run: `npx tsx src/modules/communication/providers/rotate-keys.ts --dry-run`.
  3. Execute: `npx tsx src/modules/communication/providers/rotate-keys.ts`. Each row rotates atomically via `service_rotate_provider_credential` guarded by `version` and `encryption_key_version`.
  4. Verify zero rows remain on the old `encryption_key_version` before retiring it from `COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS`.
- Missing or invalid keys fail closed with `503 CREDENTIAL_KEY_UNAVAILABLE` without affecting unrelated APIs or existing SMTP authentication emails.

## Internal provider resolver

`resolveInstituteChannelProvider(instituteId, channel)` in `src/modules/communication/providers/resolver.service.ts` returns safe metadata plus a stable reason code:
- `CHANNEL_DISABLED`
- `PROVIDER_NOT_SELECTED`
- `PROVIDER_UNAVAILABLE`
- `PROVIDER_INVALID`
- `PROVIDER_NOT_VERIFIED`
- `SIMULATED_ONLY`
- `INTEGRATION_NOT_IMPLEMENTED`
