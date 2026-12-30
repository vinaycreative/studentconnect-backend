# SUB-BE-09 — Communication Resource Quotas

- **Status:** Implemented; local migration and focused integration verification passed
- **Branch:** `feat/sub-be-09-communication-resource-quotas`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230150000_sub_be_09_communication_resource_quotas.sql` (applied locally without reset)

## Approved plan limits

Both entitlements are numeric (`feature_type = 'limit'`), institute-scoped (`entitlement_scope = 'institute'`), and use `null` (`is_enabled = true`) for unlimited capacity.

| Resource | Entitlement key | Counted unit | Trial (30d) | Starter | Growth | Professional |
|---|---|---|---:|---:|---:|---:|
| Communication templates | `communication.templates.limit` | Distinct `(template_key, channel, language)` with `ownership_model = 'institute'` and `status IN ('draft', 'active')` | 5 | Unlimited | Unlimited | Unlimited |
| Communication senders | `communication.senders.limit` | Rows with `ownership_model = 'institute'` and `activation_status IN ('inactive', 'active')` | 5 | Unlimited | Unlimited | Unlimited |

## Architecture & authoritative counting rules

- **`communication.templates.limit` (`public.communication_templates`):** One row exists per template version. Counting deduplicates by logical template `(institute_id, template_key, channel, language)` so new versions, edits, previews, rendering, approvals, and request usage never consume extra quota. Platform/system templates (`ownership_model = 'system'`, `institute_id IS NULL`) are excluded; institute customizations (`ownership_model = 'institute'`) count as 1 logical template. `disabled` and `archived` versions do not count.
- **`communication.senders.limit` (`public.communication_sender_identities`):** Counts institute-owned sender identities across `email`, `sms`, and `whatsapp` with `activation_status IN ('inactive', 'active')`. Shared platform-managed senders (`ownership_model = 'managed'`) and `communication_sender_assignments` are excluded. `disabled` senders do not count. Unverified/pending/inactive institute senders are counted to prevent quota bypass; verification status updates do not consume extra capacity.
- **Provider configurations (`communication_provider_configs`):** No provider configuration or credential quota was introduced.
- **Communication allowance independence:** Included email/SMS/WhatsApp allowances (`communication.*.monthly_allowance`) and prepaid credit accounting are completely untouched. Creating templates, versions, or senders consumes zero communication allowances or credits.

## Enforcement, concurrency & error contracts

- **`private.enforce_comm_template_entitlement_limit()`** locks `public.institutes FOR UPDATE` *before* checking whether another `draft`/`active` version of the same logical template already exists, preventing concurrent new-template bypass while allowing new versions at full capacity.
- **`private.enforce_comm_sender_entitlement_limit()`** invokes `private.lock_and_assert_institute_limit(new.institute_id, 'communication.senders.limit', 1)` only when inserting or transitioning an institute sender into `inactive`/`active`.
- Both `templates.service.ts` and `senders.service.ts` map `ENTITLEMENT_LIMIT_EXCEEDED` (403), `ENTITLEMENT_DISABLED` (403), and `SUBSCRIPTION_REQUIRED` (403).

## Usage API integration

- `GET /v1/institutes/:instituteId/usage` and `GET /v1/subscriptions/usage` both return `communication.templates.limit` (deduplicated logically) and `communication.senders.limit` with `used`, `limit_value`, `remaining`, `unlimited`, `exceeded`, and `tracked: true`.
- Existing over-quota data is never automatically deleted, disabled, or revoked.

## Product confirmations noted

1. Confirm exclusion of platform-provided system templates (`ownership_model = 'system'`) from institute template quota (recommended in SUB-BE-09).
2. Confirm exclusion of shared managed senders (`ownership_model = 'managed'`) and `communication_sender_assignments` from institute sender quota.
3. Confirm whether `disabled`/`archived` templates and `disabled` senders should release capacity (currently excluded).
4. Pending from SUB-BE-06: `staff_accounts.limit` counting policy.
