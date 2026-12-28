# COM-BE-36 — Subscription & Operational Notifications

## Overview

Completes institute-facing subscription lifecycle notifications, expiry reminders, and operational communication alerts using the existing transactional outbox, scheduler, reminder engine, system templates, and category-based settings. No new tables, workers, payment engines, or platform inboxes were added.

## Subscription Communication Category

- Added canonical category `subscription` across `policy.ts`, `private.is_valid_category_channels()`, `communication_templates`, and `communication_consent_events`.
- Default-enabled for `in_app` only; external channels (`email`, `sms`, `whatsapp`) remain disabled by default.
- Audience allowlist: `member` only (active institute owner by default; students/guardians excluded).

## Supported Events & Default Policies

| Event | Trigger / Producer | Default Recipients | Template Key |
|---|---|---|---|
| `subscription.trial_started` | `trg_com_be_36_subscription_notice` (`INSERT` with `status='trial'`) | Active owner | `subscription.trial_started` |
| `subscription.expiring` | `service_record_subscription_reminder_occurrence` via `CommunicationScheduler` (`days_before: [7, 1]`) | Active owner | `subscription.trial_expiring` / `subscription.expiring` |
| `subscription.expired` | `trg_com_be_36_subscription_notice` (`UPDATE` → `'expired'` via `service_sync_due_subscription_lifecycles`) | Active owner | `subscription.trial_expired` / `subscription.expired` |
| `subscription.renewed` | `trg_com_be_36_subscription_notice` (`INSERT` with `previous_subscription_id`) | Active owner | `subscription.renewed` |
| `communication.purchase_confirmed` | Existing COM-BE-22 verified purchase trigger | Active owner | `communication.purchase_confirmed` |
| `communication.credits_low` | `trg_com_be_36_credit_notice` (opt-in `low_credit_threshold_micro_paise`) | Active owner | `communication.credits_low` |
| `communication.credits_depleted` | `trg_com_be_36_credit_notice` (`before > 0` → `after <= 0`) | Active owner | `communication.credits_depleted` |
| `communication.manual_credit_adjusted` | `trg_com_be_36_credit_notice` (`adjustment` / `compensating_adjustment`) | Active owner | `communication.manual_credit_adjusted` |
| `communication.provider_config_status_changed` | `trg_com_be_36_provider_notice` (operational → `invalid`) | Active owner + `communication.settings.manage` admins | `communication.provider_config_status_changed` |
| `communication.delivery_terminal_failure` | `trg_com_be_36_terminal_delivery_notice` (all request deliveries terminal + >=1 actionable failure) | Active owner | `communication.delivery_terminal_failure` |

**Limitation (`subscription.payment_confirmed`):** The repository currently has no independent subscription payment or Razorpay subscription table (`platform_subscriptions` stores only subscription periods and agreed prices). Razorpay payment verification currently covers communication credit purchases (COM-BE-18) only.

## Expired Subscription Notification Accessibility

- Member notification routes (`src/modules/communication/notifications/member-notifications.routes.ts`) already enforce `requireInstituteAuthorization({ requireSubscription: false })`.
- Owners can read subscription notifications after expiry without restoring access to restricted academic, student, or financial routes.

## Credit Balance Threshold & Concurrency

- Added opt-in nullable column `communication_settings.low_credit_threshold_micro_paise` (`CHECK` between `1` and `9007199254740991`). Low-balance alerts remain inactive until configured.
- `private.enqueue_credit_operational_notice()` takes a per-institute `pg_advisory_xact_lock` so concurrent ledger inserts cannot miscalculate balance crossings.
- Test ledger entries (`is_test = true`) are ignored. Manual adjustment messages expose only the ledger UUID (`v_ledger.id::text`), never internal `evidence_reference` or notes.
- Full delivery reservation/settlement/release accounting wiring remains in **COM-BE-37**.

## Migrations

- `supabase/migrations/20261228042000_com_be_36_subscription_operational_notifications.sql`
- `supabase/migrations/20261228043000_com_be_36_notification_followups.sql`
- `supabase/migrations/20261228044000_com_be_36_operational_recovery_safety.sql`
- `supabase/migrations/20261228045000_com_be_36_scheduler_lifecycle_wrapper.sql`
- `supabase/migrations/20261228046000_com_be_36_credit_concurrency_and_polish.sql`
