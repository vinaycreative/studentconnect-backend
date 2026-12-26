# COM-BE-06 — Provider Configuration & Credential Security

- **Status:** Implemented locally
- **Branch:** `feat/com-be-06-provider-config-credentials` (from `features/notification-module`)
- **Depends on:** COM-BE-01 outbox, COM-BE-02 worker, COM-BE-03 CRM in-app notifications, COM-BE-04 settings/preferences/consent, COM-BE-05 announcements/audience targeting
- **API contract:** [`docs/api/communication-providers.md`](../api/communication-providers.md)

## Scope

Implements StudentConnect-managed (`ownership_model = 'managed'`) and institute-owned (`ownership_model = 'institute'`) provider configurations over `communication_provider_configs`, dedicated AES-256-GCM credential encryption with key versioning and rotation CLI, structural validation vs simulated verification, channel selection integrated into `communication_settings`, the internal `resolveInstituteChannelProvider` resolver, and platform/institute management APIs.

Sender identities (COM-BE-07), templates (COM-BE-08), actual provider delivery adapters (COM-BE-12–14), billing/credits, and real remote verification remain out of scope. Existing SMTP authentication emails and notifications are unchanged.

## Database and security

Migration [`20261226140000_com_be_06_provider_configs.sql`](../../supabase/migrations/20261226140000_com_be_06_provider_configs.sql) is applied to local Supabase without reset and synchronized in `src/types/supabase.ts`:

- Adds platform permission `communication.providers.manage` (seeded to `super_admin`) and institute permissions `communication.providers.read` / `communication.providers.manage` (seeded to `administrator`).
- Adds `public.communication_provider_configs` with strict ownership/actor/provider/channel/verification CHECK constraints, null-aware duplicate account unique indexes per ownership scope, and `is_simulated` protection preventing remote verification flag on simulated configs.
- Revokes all client access to secret columns: `authenticated` receives column-level `SELECT` only on non-secret metadata (never `credential_envelope` or `encryption_key_version`).
- Drops COM-BE-04's `IS NULL` checks on `communication_settings.{email,sms,whatsapp}_provider_config_id`, adds `ON DELETE RESTRICT` FKs, and enforces global-or-same-tenant ownership, channel match, and non-disabled/non-invalid status via `private.validate_communication_settings_providers()`.
- Adds `service_role`-only atomic `public.service_rotate_provider_credential(...)` RPC guarded by `version` and `encryption_key_version`.

## Implementation modules

- `src/modules/communication/providers/registry.ts` — approved provider/channel registry (`smtp`/`email`, `ses`/`email`, `msg91`/`sms`, `meta_cloud`/`whatsapp`, `msg91`/`whatsapp`), strict non-secret config schemas rejecting sensitive keys, loopback/private SMTP host blocking outside simulation mode, and credential schemas.
- `src/modules/communication/providers/crypto.ts` — dedicated AES-256-GCM encryption/decryption (random 12-byte IV, 16-byte tag, AAD bound to `{ configId, ownershipModel, instituteId, channel, provider }`, strict 64-hex key validation, keyring with `COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS`, zero fallback to `SUPABASE_JWT_SECRET`).
- `src/modules/communication/providers/credentials.service.ts` — internal-only decryption and atomic per-config key rotation.
- `src/modules/communication/providers/providers.service.ts` — lifecycle management (`draft` → `validated` → `verified` → `active` → `disabled` / `invalid`), credential replacement (clears prior verification), and optimistic-concurrency channel selection.
- `src/modules/communication/providers/resolver.service.ts` — reusable internal resolver returning `CHANNEL_DISABLED`, `PROVIDER_NOT_SELECTED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_INVALID`, `PROVIDER_NOT_VERIFIED`, `SIMULATED_ONLY`, or `INTEGRATION_NOT_IMPLEMENTED`.
- `src/modules/communication/providers/rotate-keys.ts` — internal CLI key rotation script (`--dry-run` supported; no public HTTP endpoint).
- `src/modules/communication/providers/platform-providers.routes.ts` — mounted at `/v1/platform/communication/providers`.
- `src/modules/communication/providers/institute-providers.routes.ts` — mounted at `/v1/institutes/:instituteId/communication/providers`.
- `src/config/env.ts`, `.env.example`, and `src/shared/logger.ts` — env vars and secret redaction keys.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm run build` — passed
- `tests/communication-providers.unit.test.ts` — **4/4 passed**
- `tests/communication-providers.integration.test.ts` — **1/1 passed** (after updating fixture to use a dedicated non-`super_admin` test role with `communication.providers.manage`)
- Full suite (`npx vitest run`): **96/97 files passed (346/347 tests)**.
  - Sole failure: `tests/platform-auth.integration.test.ts` (`SUPER_ADMIN_ALREADY_ACTIVE`) because an earlier run of `communication-providers.integration.test.ts` had assigned a temporary `prov-admin-*` account to `super_admin`. One of the two temp accounts (`dd150505...`) was removed; the final remaining temp account (`cde60fd3...`) is protected by the DB's `LAST_ACTIVE_SUPER_ADMIN_REQUIRED` trigger and requires either an explicit local DB reset (`npm run supabase:reset`, not run without user confirmation) or manual trigger-safe cleanup. Our updated test no longer touches `super_admin`.
- Local migration `20261226140000` applied without database reset. No remote database operations were performed.

## Remaining dependencies

- Production provisioning, backup, recovery and rotation approval for `COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY`.
- Sender identity management belongs to **COM-BE-07**.
- Real provider delivery adapters and remote verification belong to **COM-BE-12–14**.
