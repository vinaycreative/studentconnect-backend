# COM-BE-08 — Message Templates & Provider Approvals

- **Status:** Implemented locally
- **Branch:** `feat/com-be-08-message-templates-approvals` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-07
- **API contract:** [`docs/api/communication-templates.md`](../api/communication-templates.md)

## Scope

Implements centralized communication template management (`communication_templates`), provider-scoped approval tracking (`communication_template_approvals`), an idempotently seeded system template catalogue (32 baseline rows across student, enquiry, fees, attendance, academic, exam, announcement, platform, and communication categories, including `en` and `hi` email variants and SMS/WhatsApp variants), typed variable registry, channel-specific content validation, safe rendering and preview, atomic version activation, internal `resolveTemplate`, and platform/institute management APIs.

Individual/bulk communication (COM-BE-09), scheduled execution (COM-BE-10), remote provider template submission/sync, and actual external delivery adapters (COM-BE-12–14) remain out of scope. Existing authentication email templates, SMTP auth delivery, CRM/Student Portal notifications, and COM-BE-01–07 behavior remain unchanged.

## Database and security

Migration [`20261226180000_com_be_08_message_templates_approvals.sql`](../../supabase/migrations/20261226180000_com_be_08_message_templates_approvals.sql) is applied to local Supabase without reset and synchronized surgically in `src/types/supabase.ts`:

- Adds platform permission `communication.templates.manage` (seeded to `super_admin`) and institute permissions `communication.templates.{read,manage}` (seeded to `administrator`).
- `public.communication_templates` stores one row per version with ownership/tenant/actor/channel/language/version/status CHECK constraints, null-aware unique version indexes, partial unique active-version indexes, and `private.protect_communication_template()` locking immutable content/identity columns after activation and blocking `DELETE`.
- `public.communication_template_approvals` binds approvals to exact `(ownership_model, institute_id, template_id, provider_config_id, sender_identity_id, language)` scope, with `private.validate_template_approval()` enforcing template/provider/sender/channel/language/ownership/simulated consistency.
- `service_activate_template_version(p_template_id, p_expected_revision)` (`service_role` only) atomically disables the previously active version in scope and activates the target draft/disabled version.
- `service_apply_template_approval(...)` (`service_role` only) is the sole approval transition boundary and forbids marking `is_simulated = true` records as `remote`.
- Idempotently seeds 32 active system templates, including 4 protected operational/platform templates with `allow_customization = false`.

## Implementation modules

- `src/modules/communication/templates/variables.ts` — typed `TEMPLATE_VARIABLES` registry (24 variables with type, privacy, channel scope, and sample values) and `getSampleVariables`.
- `src/modules/communication/templates/contracts.ts` — strict Zod schemas for `in_app`, `email`, `sms`, and `whatsapp` content, header-injection and unsafe-HTML rejection, and CRUD/version/preview/activate/approval/restore-default schemas.
- `src/modules/communication/templates/renderer.ts` — placeholder extraction, content/variable validation, safe deterministic rendering (reusing `escapeHtml`, `renderStudentConnectEmail`, `sanitizeSingleLine` from `src/shared/email-template.ts`), and side-effect-free preview.
- `src/modules/communication/templates/templates.service.ts` — system and institute listing, retrieval, system template creation, customization, versioning, draft updates, activation, archiving, restore-default, preview, and approval management/simulation.
- `src/modules/communication/templates/resolver.service.ts` — deterministic `resolveTemplate` with precedence (active institute → active system → optional `'en'` fallback) and exact-scope provider approval enforcement for SMS/WhatsApp (`smtp`/`ses` email exempt).
- `src/modules/communication/templates/platform-templates.routes.ts` — mounted at `/v1/platform/communication/templates`.
- `src/modules/communication/templates/institute-templates.routes.ts` — mounted at `/v1/institutes/:instituteId/communication/templates`.

## Verification

- `npm run typecheck` — passed (prior to test-only edit; no `src/` changes since)
- `npm run lint` — passed (prior to test-only edit; no `src/` changes since)
- `npm run build` — passed (prior to test-only edit; no `src/` changes since)
- `npx vitest run tests/communication-templates.unit.test.ts tests/communication-templates.integration.test.ts` — **2/2 files, 3/3 tests passed** (1.92s)
- All 16 Milestone 06 communication unit & integration test suites (COM-BE-01 through COM-BE-08): **16/16 files, 70/70 tests passed** (11.60s)
- Local migration `20261226180000` applied without database reset. No remote DB operations were performed.
- Note: full repository suite was not re-run here; the pre-existing local temp `prov-admin-*` `super_admin` row from COM-BE-06 (`cde60fd3-19c4-4794-bb46-f800edd714b8`) remains protected by `LAST_ACTIVE_SUPER_ADMIN_REQUIRED`.

## Remaining dependencies

- Individual and bulk communication workflows belong to **COM-BE-09**.
- Automatic scheduled announcement execution belongs to **COM-BE-10**.
- Real remote template submission, approval synchronization, and external delivery adapters belong to **COM-BE-12–14**.
- Default recipient/institute language fallback policy beyond `'en'` remains pending final product confirmation.
