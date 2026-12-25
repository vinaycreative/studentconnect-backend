# COM-BE-04 — Communication Settings, Preferences & Consent

- **Status:** Implemented locally; full suite has one unrelated existing attendance failure
- **Branch:** `feat/com-be-04-communication-settings-consent` (from `features/notification-module`)
- **Depends on:** COM-BE-01 outbox, COM-BE-02 worker, COM-BE-03 CRM in-app notifications
- **API contract:** [`docs/api/communication-settings-consent.md`](../api/communication-settings-consent.md)

## Scope

Implements institute-level communication settings, validated event and reminder policies, versioned student/member preference JSON management, append-only contact-specific consent evidence and revocation, timezone-aware quiet-hours calculation, and the internal recipient eligibility evaluation service under `DEC-2026-060`. Delivery, event producers, reminder scheduling, provider configuration, and billing remain future work.

## Database and security

Migration [`20261225120002_com_be_04_communication_settings_consent.sql`](../../supabase/migrations/20261225120002_com_be_04_communication_settings_consent.sql) is applied to local Supabase and synchronized in `src/types/supabase.ts`:

- Adds permissions `communication.settings.manage` and `communication.consent.manage`, assigned to existing `administrator` roles.
- Adds `public.communication_settings` (PK `institute_id`, positive `version`, validated `channels`, `categories`, `events`, `reminders`, `guardians`, `quiet_hours`, deferred null-checked provider config columns `email_provider_config_id` / `sms_provider_config_id` / `whatsapp_provider_config_id`, composite tenant FK on `updated_by_member_id`, `updated_at` trigger). RLS allows `SELECT` for authenticated members with `communication.settings.manage`; writes are `service_role` only.
- Adds `private.protect_communication_preferences()` triggers on `public.students` and `public.institute_members` so non-`service_role` updates cannot overwrite the reserved `notification_preferences.communication_v1` namespace.
- Adds append-only `public.communication_consent_events` (composite tenant FKs to `students`, `institute_members`, actor member, and `student_documents`; `destination_hash` and `guardian_key` constrained to 64-char hex; evidence document required iff `source = 'staff' AND action = 'consent'`). RLS enabled; `service_role` receives `SELECT` only (no `UPDATE` or `DELETE` grants).
- Adds `public.can_manage_communication_consent(p_institute_id, p_student_id)` (`authenticated`, checks permission + owner/`all`/branch-scoped active or `on_hold` enrollment) and `public.service_record_communication_consent(...)` (`service_role`, locks subject row, enforces `p_expected_updated_at` concurrency guard and verified private `communication_consent` document checks).

## Implementation modules

- `src/modules/communication/settings/policy.ts` — Zod schemas for channels (`in_app`, `email`, `sms`, `whatsapp`), 9 categories, configurable `OUTBOX_EVENT_TYPES` (excluding `auth.*` and `platform.*`), 5 reminder categories, guardian targeting (`primary` | `all`), quiet hours (default `21:00`–`08:00`), deterministic defaults (honoring legacy `institutes.settings.communication`), and partial merge rules.
- `src/modules/communication/settings/settings.service.ts` — Institute settings loader/writer with optimistic concurrency (`expected_version`) and self-preference reader/writer preserving unrelated JSON keys and honoring legacy flags.
- `src/modules/communication/settings/consent.service.ts` — HMAC-SHA256 destination/reference/guardian fingerprinting using `COMMUNICATION_CONSENT_KEY` (local dev falls back to service-role secret only for localhost Supabase; non-local fails closed with `503 CONSENT_KEY_UNAVAILABLE`), normalization via existing `emailSchema`/`phoneSchema`, guardian deduplication preferring `is_primary`, and append-only consent recording.
- `src/modules/communication/settings/eligibility.service.ts` — Internal-only `evaluateCommunicationEligibility` and DST-safe `quietUntil` using `Intl.DateTimeFormat` against `institutes.timezone`. Returns `eligible`, `deferred` (with `next_eligible_at`), `invalid`, or `suppressed` with stable reason codes. External channels fail closed with `EXTERNAL_POLICY_PENDING` after consent verification.
- `src/modules/communication/settings/settings.routes.ts` — Mounted into `institutes.routes.ts` and `student-portal.routes.ts`.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm run build` — passed
- `npx vitest run` — **92/93 test files, 334/335 tests passed** in 89.41s (all COM-BE-01 through COM-BE-04 unit and integration tests passed, including `tests/communication-settings.unit.test.ts` and `tests/communication-settings.integration.test.ts`).
  - Only failure: pre-existing unrelated `tests/institute-attendance.integration.test.ts:357` (manual attendance receives `409` instead of expected `201`).
- Integration tests cover defaults, RBAC, concurrent version conflicts, cross-institute isolation, RLS, student/member preference isolation and legacy JSON preservation, guardian deduplication and reorder stability, shared-destination suppression, evidence validation, consent history immutability (`UPDATE` and `DELETE` denied), member-self `consent`/`revoke`/`opt_out`, contact-change invalidation, branch-restricted denied and allowed access, and DST-aware quiet-hours evaluation via `evaluateCommunicationEligibility`.
- Local migration `20261225120002` applied without database reset.

## Remaining dependencies

- Regulatory/legal-basis approval for external communications (external channels fail closed with `EXTERNAL_POLICY_PENDING`).
- Production provisioning and rotation policy for `COMMUNICATION_CONSENT_KEY`.
- Urgent/essential communication quiet-hours exception policy (none invented; only `auth.*` and `platform.*` stay on independent paths).
- Provider configuration, templates, sender verification, billing/credits, announcements, producers, and reminder scheduling belong to COM-BE-05 and subsequent tasks.
