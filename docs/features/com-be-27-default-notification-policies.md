# COM-BE-27 — Default Notification Policies & Effective Settings

- **Status:** Implemented and verified locally
- **Branch:** `feat/com-be-27-default-notification-policies` (from `features/notification-module`)
- **Decision:** `DEC-2026-062`
- **API contract:** [`docs/api/communication-settings-consent.md`](../api/communication-settings-consent.md)
- **Migration:** [`supabase/migrations/20261227200000_com_be_27_default_in_app_policies.sql`](../../supabase/migrations/20261227200000_com_be_27_default_in_app_policies.sql)

## Summary

Aligns TypeScript policy resolution, settings API responses, quiet-hours evaluation, and all four existing SQL notification handlers (`COM-BE-19`, `COM-BE-20`, `COM-BE-21`, `COM-BE-22`) around one consistent default-enabled in-app policy contract. No database tables were added, no existing `communication_settings` rows were backfilled, and no historical outbox events were replayed.

## What changed

- **TypeScript policy registry (`src/modules/communication/settings/policy.ts`):**
  - Added `DEFAULT_EVENT_POLICIES` for all 23 implemented in-app events (`channels: ['in_app']` only).
  - Split `defaultStoredPolicy()` (persisted overrides) from `resolveEffectivePolicy()` (runtime effective policy) and `defaultPolicy()`.
  - External channels (`email`, `sms`, `whatsapp`), `guardians.enabled`, `reminders`, and unknown/unsupported/incomplete events remain disabled by default.
- **Settings service (`src/modules/communication/settings/settings.service.ts`):**
  - `loadSettings()` returns both effective `policy` and raw `storedPolicy`.
  - `manageSettings()` merges writes against `storedPolicy` so untouched default event policies are never frozen into `communication_settings.events`, while returning effective settings on both `GET` and `PATCH`/`PUT`.
  - `readPreferences()` handles `null`/`undefined` safely.
- **Quiet hours & eligibility (`eligibility.service.ts`, `audience.service.ts`, `targeting.ts`, `scheduler.ts`):**
  - `policyRestriction()` falls back to `DEFAULT_EVENT_POLICIES` for missing supported event entries and treats missing categories/personal preferences as enabled while respecting explicit `false` overrides.
  - `in_app` notifications are no longer deferred by quiet hours across eligibility, audience resolution, manual targeting, and in-app-only scheduled requests/reminders. External channels continue respecting quiet hours in `delivery-worker.ts` and `scheduler.ts`.
- **SQL migration (`20261227200000_com_be_27_default_in_app_policies.sql`):**
  - Added `private.default_in_app_event_policy`, `private.effective_event_policy`, `private.recipient_allows_in_app`, and `private.is_in_app_recipient_eligible` (all revoked from `public, anon, authenticated`).
  - Updated `service_handle_student_lifecycle_notification` (COM-BE-19), `service_handle_fee_communication_event` (COM-BE-20), `service_handle_academic_communication_event` (COM-BE-21), and `service_handle_com_be22_owner_notification` (COM-BE-22) to resolve effective defaults consistently and respect explicit institute channel/category/event and recipient personal preferences (including legacy `in_app_enabled` / `in_app` flags).
  - Preserved all existing event keys, idempotency constraints, recipient relationships, tenant isolation, fencing tokens, and external-channel safety exceptions.

## Mandatory / account-critical behavior

- `auth.member_invitation_issued` (`COM-BE-03`) and existing auth emails (`activation`, `password reset`, `student activation`, `invitations`) remain independent of `communication_settings` and communication credits.

## Out of scope / remaining gaps

- Unassigned website enquiry recipient fallback (`COM-BE-28`).
- Guardian and faculty recipient expansion.
- Missing reminder handlers and activation of approved reminder defaults (`DEC-2026-062`).
- Missing event producers and legacy direct trigger migration.
- Template rendering inside SQL event consumers.
- Category-level external channel settings and contextual request references.
- Subscription/operational alerts and `COM-BE-17` external delivery accounting integration.
- CRM frontend synchronization.
