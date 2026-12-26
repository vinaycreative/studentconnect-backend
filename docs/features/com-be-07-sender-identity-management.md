# COM-BE-07 — Sender Identity Management

- **Status:** Implemented locally
- **Branch:** `feat/com-be-07-sender-identity-management` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-06
- **API contract:** [`docs/api/communication-senders.md`](../api/communication-senders.md)

## Scope

Implements email (`smtp`, `ses`), SMS (`msg91`), and WhatsApp (`meta_cloud`, `msg91`) sender identity management over `communication_sender_identities`, explicit institute assignment for StudentConnect-managed senders (`communication_sender_assignments`), concurrency-safe default sender selection per `(institute_id, channel, provider_config_id)` (`communication_sender_defaults`), internal verification transition RPC (`service_apply_sender_verification`), reusable `resolveSenderIdentity`, and platform/institute management APIs.

Message templates and provider template approvals (COM-BE-08), real remote sender verification, and actual external delivery adapters (COM-BE-12–14) remain out of scope. Existing SMTP authentication emails and notifications are unchanged.

## Database and security

Migrations [`20261226160000_com_be_07_sender_identities.sql`](../../supabase/migrations/20261226160000_com_be_07_sender_identities.sql) and [`20261226160001_com_be_07_assignments_rls.sql`](../../supabase/migrations/20261226160001_com_be_07_assignments_rls.sql) are applied to local Supabase without reset and synchronized in `src/types/supabase.ts`:

- Reuses `communication.providers.manage` (platform) and `communication.providers.{read,manage}` (institute).
- `public.communication_sender_identities` stores no provider credentials; enforces ownership/actor/channel/provider/identity-type CHECK constraints, header-injection checks (`\r`, `\n`, `\0`), simulated-cannot-be-remote safety, active-requires-verified rule, and null-aware duplicate prevention.
- `private.validate_sender_identity_provider()` trigger enforces provider channel/provider/ownership compatibility and **automatically invalidates verification + deactivates** on verification-sensitive edits (`sender_value`, `identity_type`, `provider_config_id`, `provider_identity_ref`).
- `public.communication_sender_assignments` ensures managed senders are explicitly assigned to authorized institutes before visibility or selection (with RLS `SELECT` excluding `assigned_by_platform_auth_id`).
- `public.communication_sender_defaults` enforces one default per `(institute_id, channel, provider_config_id)` and validates active/verified status, channel/provider match, and ownership/assignment via `private.validate_sender_default()`.
- `service_apply_sender_verification(...)` (`service_role` only) is the sole verification transition boundary; ordinary update APIs cannot set `verification_status`.

## Implementation modules

- `src/modules/communication/senders/contracts.ts` — strict Zod schemas, email/domain/SMS header/WhatsApp E.164 normalization, header-injection prevention, and sensitive metadata rejection.
- `src/modules/communication/senders/senders.service.ts` — CRUD, explicit managed assignments (`ON CONFLICT DO NOTHING` via `ignoreDuplicates`), simulated verification (outside production only), activation/deactivation, and atomic default sender selection.
- `src/modules/communication/senders/resolver.service.ts` — reusable internal `resolveSenderIdentity` returning `SENDER_NOT_SELECTED`, `SENDER_NOT_FOUND`, `SENDER_NOT_AUTHORIZED`, `SENDER_DISABLED`, `SENDER_NOT_VERIFIED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_MISMATCH`, `CHANNEL_MISMATCH`, `SIMULATED_ONLY`, or `INTEGRATION_UNAVAILABLE`.
- `src/modules/communication/senders/platform-senders.routes.ts` — mounted at `/v1/platform/communication/sender-identities`.
- `src/modules/communication/senders/institute-senders.routes.ts` — mounted at `/v1/institutes/:instituteId/communication/sender-identities`.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm run build` — passed
- All Milestone 06 communication unit & integration tests (COM-BE-01 through COM-BE-07): **14/14 files, 67/67 tests passed** in 10.85s (including `tests/communication-senders.unit.test.ts` 2/2 and `tests/communication-senders.integration.test.ts` 1/1).
- Local migrations `20261226160000` and `20261226160001` applied without database reset. No remote DB operations were performed.
- Note: full 99-file suite was not re-run here; the pre-existing local temp `prov-admin-*` `super_admin` row from COM-BE-06 (`cde60fd3...`) remains protected by `LAST_ACTIVE_SUPER_ADMIN_REQUIRED`.

## Remaining dependencies

- Message templates & provider template approvals belong to **COM-BE-08**.
- Real remote email/SMS/WhatsApp verification and delivery adapters belong to **COM-BE-12–14**.
