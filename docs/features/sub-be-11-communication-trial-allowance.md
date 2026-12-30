# SUB-BE-11 — Communication Allowance & Trial Consumption

- **Status:** Implemented; local migration and focused integration verification passed
- **Branch:** `feat/sub-be-11-communication-allowance-trial`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230170000_sub_be_11_communication_trial_allowance.sql` (applied locally without reset)

## Approved communication allowances

| Allowance | Trial (30d) | Starter | Growth | Professional |
|---|---:|---:|---:|---:|
| Managed email recipients | 100 per entire trial (`communication.email.trial_allowance`) | 500/month | 1,000/month | 2,000/month |
| Managed SMS segments | 0 | 0 | 0 | 0 |
| Managed WhatsApp messages | 0 | 0 | 0 | 0 |
| In-app notifications | Unlimited | Unlimited | Unlimited | Unlimited |
| Prepaid credits | Enabled | Enabled | Enabled | Enabled |
| Managed & institute-owned providers | Enabled | Enabled | Enabled | Enabled |

## Trial-wide allowance period

- Registered `communication.email.trial_allowance` (`feature_type = 'limit'`, `entitlement_scope = 'institute'`, `unit = 'email_recipients'`).
- Published a successor 30-day Trial version adding `communication.email.trial_allowance = 100` (copying all existing entitlements verbatim). Paid plans retain `communication.email.monthly_allowance` (`500` / `1,000` / `2,000`) and do not carry `communication.email.trial_allowance`.
- Extended `public.communication_usage_periods` with `period_type IN ('calendar_month', 'trial_period')` (default `'calendar_month'`, backward-compatible) and unique index `uq_communication_usage_period_trial_scope (institute_id, channel, subscription_id, is_test) WHERE period_type = 'trial_period'`.
- Updated `public.service_resolve_communication_usage_period` with optional trailing parameters `(p_period_type, p_period_start, p_period_end)`. Trial periods are keyed strictly to `subscription_id`: crossing calendar months, calendar years, or changing institute timezone never resets trial consumption.

## Entitlement & accounting integration

- `resolveCommunicationEntitlements` returns `period: 'trial_period'` for Trial email and `period: 'institute_calendar_month'` for paid plans (and SMS/WhatsApp), along with `subscription_starts_at` and `subscription_ends_at`.
- `resolveCommunicationUsagePeriod` and `getReadOnlyAccountingEstimate` route Trial email through `period_type = 'trial_period'` using the effective subscription bounds.
- Existing `service_reserve_communication_usage_batch` (allowance-first, prepaid-credit fallback, atomic rollback), `service_settle_communication_usage_reservation`, idempotent credit ledger, and institute-owned provider exclusions are preserved unchanged.
- Zero included SMS/WhatsApp allowance does not disable those channels.
- Scheduled paid subscriptions do not become effective until trial expiry, so paid monthly allowances are never granted early.

## Unresolved commercial decisions

- Allowance proration, rollover, and mid-month plan-upgrade transitions remain deferred pending product approval.
- Administrative trial-extension allowance policy (whether extending a trial grants extra units) remains undefined; this task does not grant additional trial units on extension.
- Existing 14-day historical trial subscriptions retain their original immutable `plan_version_id`.
- No real external communications, credit purchases, or payment transactions occurred.
