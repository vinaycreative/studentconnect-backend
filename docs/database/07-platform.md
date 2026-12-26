# Platform & Shared Infrastructure Schema

**Version:** 1.0
**Status:** Approved logical schema
**Tables:** 25
**Business requirements:** [Platform Domain](../domains/platform.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()` where present.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Monetary amounts use `NUMERIC(14,2)`.
- Status values use constrained TEXT.
- JSONB structures require validated application contracts.

## Part A — Platform Authentication and Authorization

## 1. platform_auth

Independent authentication and personal profiles for internal StudentConnect staff.

| Column                      | Type        | Constraint / Default  |
| --------------------------- | ----------- | --------------------- |
| id                          | UUID        | PK                    |
| first_name                  | TEXT        |                       |
| last_name                   | TEXT        | Nullable              |
| email                       | TEXT        | UQ                    |
| phone                       | TEXT        | Nullable              |
| password_hash               | TEXT        | Nullable while pending|
| avatar_url                  | TEXT        | Nullable              |
| email_verified_at           | TIMESTAMPTZ | Nullable              |
| mfa_secret_encrypted        | TEXT        | Nullable              |
| mfa_enabled_at              | TIMESTAMPTZ | Nullable              |
| activation_token_hash       | TEXT        | Nullable              |
| activation_token_expires_at | TIMESTAMPTZ | Nullable              |
| activation_sent_at          | TIMESTAMPTZ | Nullable              |
| status                      | TEXT        | Default: pending      |
| last_login_at               | TIMESTAMPTZ | Nullable              |
| created_at                  | TIMESTAMPTZ |                       |
| updated_at                  | TIMESTAMPTZ |                       |

**Statuses:** `pending`, `active`, `disabled`.

**Constraints:**

- Email must be normalized and globally unique within platform authentication.
- Active authentication requires non-null `password_hash`, verified email, and approved MFA enrollment (`DEC-2026-009`).
- Never store plaintext credentials.
- Public registration is prohibited.
- Platform authentication must remain independent of institute and student authentication.
- Authentication does not automatically authorize private customer access.

**Indexes:**

- `(status)`
- Partial unique index on `(activation_token_hash)` where `activation_token_hash` is not null.

**Scope:** Global platform entity.

Implemented in `supabase/migrations/20261203150500_platform_auth_and_rbac.sql` with native RFC 6238 TOTP (`mfa_secret_encrypted` via AES-256-GCM) and single-use SHA-256 onboarding tokens (`DEC-2026-009`).

## 2. platform_auth_sessions

Persistent, revocable internal authentication sessions.

| Column             | Type        | Constraint / Default  |
| ------------------ | ----------- | --------------------- |
| id                 | UUID        | PK                    |
| auth_id            | UUID        | FK → platform_auth.id |
| refresh_token_hash | TEXT        | UQ                    |
| ip_address         | INET        | Nullable              |
| user_agent         | TEXT        | Nullable              |
| created_at         | TIMESTAMPTZ |                       |
| last_used_at       | TIMESTAMPTZ | Default: now()        |
| expires_at         | TIMESTAMPTZ |                       |
| revoked_at         | TIMESTAMPTZ | Nullable              |

**Constraints:**

- `expires_at > created_at`.
- Store refresh-token hashes, never raw tokens.
- Session issuance requires successful authentication and applicable MFA verification.
- Revoked and expired sessions cannot authorize refresh operations.
- Disabled platform accounts cannot establish or refresh sessions.
- Platform sessions cannot authorize institute or student authentication flows.

**Indexes:**

- `(auth_id, expires_at)`
- `(expires_at)`

**Scope:** Global platform entity.

## 3. platform_roles

Configurable internal platform authorization roles.

| Column      | Type        | Constraint / Default |
| ----------- | ----------- | -------------------- |
| id          | UUID        | PK                   |
| name        | TEXT        | UQ                   |
| system_key  | TEXT        | Nullable, UQ         |
| description | TEXT        | Nullable             |
| status      | TEXT        | Default: active      |
| created_at  | TIMESTAMPTZ |                      |
| updated_at  | TIMESTAMPTZ |                      |

**Statuses:** `active`, `inactive`, `archived`.

**Suggested predefined roles:**

- `super_admin`
- `sales`
- `support`
- `finance`
- `operations`

**Constraints:**

- Role names must use approved normalized uniqueness rules.
- System keys identify predefined roles.
- Protected system roles require explicit modification safeguards.
- Internal roles must not grant unrestricted customer data access.

**Indexes:**

- `(status)`

**Scope:** Global platform entity.

## 4. platform_permissions

Global catalog of internal platform capabilities.

| Column      | Type | Constraint |
| ----------- | ---- | ---------- |
| id          | UUID | PK         |
| key         | TEXT | UQ         |
| module      | TEXT |            |
| description | TEXT | Nullable   |

**Permission key convention:** `<module>.<action>`.

Examples:

- `customers.read`
- `customers.manage`
- `subscriptions.manage`
- `billing.collect`
- `billing.refund`
- `support.manage`
- `support.access_customer`
- `plans.manage`
- `audit.read`

**Constraints:**

- Permission keys are stable application identifiers.
- Platform permissions remain independent of institute permissions.
- Arbitrary permission keys must not create new backend capabilities.

**Indexes:**

- `(module)`

**Scope:** Global platform catalog.

## 5. platform_role_permissions

Many-to-many relationship between platform roles and permissions.

| Column        | Type | Constraint                   |
| ------------- | ---- | ---------------------------- |
| role_id       | UUID | FK → platform_roles.id       |
| permission_id | UUID | FK → platform_permissions.id |

**Primary key:** `(role_id, permission_id)`.

**Constraints:**

- Prevent duplicate permission assignments.
- Permission changes require appropriate platform authorization.
- Prevent privilege escalation.
- Preserve applicable audit history.

**Indexes:**

- `(permission_id)`

## 6. platform_auth_roles

Many-to-many relationship between internal accounts and roles.

| Column  | Type | Constraint             |
| ------- | ---- | ---------------------- |
| auth_id | UUID | FK → platform_auth.id  |
| role_id | UUID | FK → platform_roles.id |

**Primary key:** `(auth_id, role_id)`.

**Constraints:**

- Prevent duplicate role assignments.
- Only active roles contribute effective permissions.
- Prevent unauthorized role escalation.
- Protect the availability of authorized platform administration.

**Indexes:**

- `(role_id)`

Effective platform permissions derive from applicable assigned roles.

## Part B — Customer Management and Subscriptions

## 7. platform_customer_notes

Internal customer management notes associated with institutes.

| Column       | Type        | Constraint / Default  |
| ------------ | ----------- | --------------------- |
| id           | UUID        | PK                    |
| institute_id | UUID        | FK → institutes.id    |
| category     | TEXT        |                       |
| content      | TEXT        |                       |
| created_by   | UUID        | FK → platform_auth.id |
| created_at   | TIMESTAMPTZ |                       |
| updated_at   | TIMESTAMPTZ |                       |

**Proposed categories:** `sales`, `onboarding`, `support`, `billing`, `general`.

**Constraints:**

- UQ `(institute_id, id)`.
- Notes require an authorized platform actor.
- Notes must not be accessible to institute CRM or Student Portal users.
- Important corrections require applicable audit history.

**Indexes:**

- `(institute_id, created_at)`
- `(institute_id, category)`
- `(created_by)`

Existing institutes remain the authoritative customer entities.

## 8. platform_plans

Stable commercial subscription plan definitions.

| Column      | Type        | Constraint / Default |
| ----------- | ----------- | -------------------- |
| id          | UUID        | PK                   |
| code        | TEXT        | UQ                   |
| name        | TEXT        |                      |
| description | TEXT        | Nullable             |
| sort_order  | INTEGER     | Default: 0           |
| status      | TEXT        | Default: active      |
| created_at  | TIMESTAMPTZ |                      |
| updated_at  | TIMESTAMPTZ |                      |

**Proposed statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- Plan code must remain globally unique.
- `sort_order >= 0`.
- Archived plans must preserve historical subscriptions.
- Commercial pricing and feature entitlements belong to plan versions.

**Indexes:**

- `(status, sort_order)`

**Scope:** Global platform catalog.

## 9. platform_plan_versions

Versioned commercial terms for subscription plans.

| Column           | Type          | Constraint / Default   |
| ---------------- | ------------- | ---------------------- |
| id               | UUID          | PK                     |
| plan_id          | UUID          | FK → platform_plans.id |
| version_number   | INTEGER       |                        |
| billing_interval | TEXT          |                        |
| price            | NUMERIC(14,2) |                        |
| currency         | TEXT          |                        |
| trial_days       | INTEGER       | Default: 0             |
| effective_from   | TIMESTAMPTZ   |                        |
| status           | TEXT          | Default: draft         |
| created_by       | UUID          | FK → platform_auth.id  |
| created_at       | TIMESTAMPTZ   |                        |

**Billing intervals:** `monthly`, `annual`.

**Proposed statuses:** `draft`, `published`, `retired`.

**Constraints:**

- UQ `(plan_id, billing_interval, version_number)`.
- `version_number > 0`.
- `price >= 0`.
- `trial_days >= 0`.
- Currency must use a valid supported identifier.
- Published commercial terms must remain immutable.
- Published plan entitlements must remain historically accurate.
- Commercial changes require a new plan version.
- Retired versions remain valid historical subscription references.

**Indexes:**

- `(plan_id, billing_interval, status)`
- `(plan_id, effective_from)`

## 10. platform_features

Global catalog of subscription-controlled product capabilities.

| Column            | Type        | Constraint / Default   |
| ----------------- | ----------- | ---------------------- |
| id                | UUID        | PK                     |
| key               | TEXT        | UQ                     |
| name              | TEXT        |                        |
| description       | TEXT        | Nullable               |
| feature_type      | TEXT        |                        |
| entitlement_scope | TEXT        | Default: institute     |
| unit              | TEXT        | Nullable               |
| status            | TEXT        | Default: active        |
| created_at        | TIMESTAMPTZ |                        |

**Feature types:** `boolean`, `limit`.

**Entitlement scopes:** `owner` (owner-level limits such as maximum owned institutes and subscription-wide boolean features), `institute` (per-institute resource limits such as branches, students, and employees).

**Proposed statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- Feature keys must remain stable.
- Numeric limit features require meaningful measurement units.
- Boolean features must use `owner` scope (applying across all institutes covered by the owner's subscription) and must not require numeric usage values.
- Feature type, key, and entitlement scope changes must not invalidate existing commercial terms.

Example feature keys:

- `institutes.limit` (`owner` scope)
- `branches.limit` (`institute` scope)
- `students.limit` (`institute` scope)
- `employees.limit` (`institute` scope)
- `academic.enabled` (`owner` scope, boolean)
- `fees.enabled` (`owner` scope, boolean)
- `student_portal.enabled` (`owner` scope, boolean)
- `website.enabled` (`owner` scope, boolean)
- `website.custom_domain` (`owner` scope, boolean)

Feature keys above are baseline capability identifiers, not a hardcoded commercial pricing catalog.

COM-BE-16 additionally registers these stable features in the existing catalog: `communication.email.enabled`, `communication.sms.enabled`, `communication.whatsapp.enabled`; matching `.managed_provider` and `.institute_provider` booleans; per-institute numeric `.monthly_allowance` limits measured in `email_recipient`, `sms_segment`, or `whatsapp_message`; and owner-level `communication.prepaid_credits.enabled`. They use the existing `platform_plan_entitlements`, subscription overrides and effective entitlement resolution. The migration creates feature definitions only: it does not assign entitlements to any plan or set commercial allowance values. See `features/com-be-16-communication-pricing-entitlements.md`.

**Indexes:**

- `(status)`
- `(feature_type)`

## 11. platform_plan_entitlements

Features included within individual commercial plan versions.

| Column          | Type    | Constraint / Default           |
| --------------- | ------- | ------------------------------ |
| plan_version_id | UUID    | FK → platform_plan_versions.id |
| feature_id      | UUID    | FK → platform_features.id      |
| is_enabled      | BOOLEAN | Default: true                  |
| limit_value     | BIGINT  | Nullable                       |

**Primary key:** `(plan_version_id, feature_id)`.

**Constraints:**

- Prevent duplicate feature assignments.
- Numeric limits must be nonnegative.
- Boolean features require a null `limit_value`.
- Disabled entitlements must not grant feature access.
- An enabled numeric entitlement with null `limit_value` represents unlimited usage.
- Missing entitlement records represent disabled features.
- Published plan entitlements must not be modified.
- `owner`-scoped limit entitlements constrain the owner account's total owned resources (e.g., `institutes.limit`); `institute`-scoped limit entitlements apply independently to each institute covered by the owner's subscription.

**Indexes:**

- `(feature_id)`

## 12. platform_subscriptions

Historical owner-level subscription periods and agreed customer commercial terms.

| Column                   | Type          | Constraint / Default                     |
| ------------------------ | ------------- | ---------------------------------------- |
| id                       | UUID          | PK                                       |
| owner_auth_id            | UUID          | FK → institute_auth.id                   |
| plan_version_id          | UUID          | FK → platform_plan_versions.id           |
| previous_subscription_id | UUID          | Nullable, FK → platform_subscriptions.id |
| subscription_code        | TEXT          | UQ                                       |
| agreed_price             | NUMERIC(14,2) |                                          |
| currency                 | TEXT          |                                          |
| billing_interval         | TEXT          |                                          |
| starts_at                | TIMESTAMPTZ   |                                          |
| ends_at                  | TIMESTAMPTZ   |                                          |
| trial_ends_at            | TIMESTAMPTZ   | Nullable                                 |
| grace_ends_at            | TIMESTAMPTZ   | Nullable                                 |
| cancelled_at             | TIMESTAMPTZ   | Nullable                                 |
| auto_renew               | BOOLEAN       | Default: false                           |
| status                   | TEXT          |                                          |
| cancellation_reason      | TEXT          | Nullable                                 |
| created_by               | UUID          | Nullable, FK → platform_auth.id          |
| created_at               | TIMESTAMPTZ   |                                          |
| updated_at               | TIMESTAMPTZ   |                                          |

**Statuses:** `scheduled`, `trial`, `active`, `past_due`, `expired`, `cancelled`, `superseded`.

**Billing intervals:** `monthly`, `annual`.

**Constraints:**

- UQ `(owner_auth_id, id)`.
- `agreed_price >= 0`.
- `ends_at > starts_at`.
- Trial expiration must fall within the applicable trial period (must be null under initial zero-trial policy).
- Grace expiration must follow the applicable expiration boundary (must be null under initial zero-grace policy).
- Previous subscription must belong to the same owner authentication account via composite FK `(owner_auth_id, previous_subscription_id)`.
- Prevent circular subscription history.
- Plan version must be `published`, effective (`effective_from <= now()`), and belong to an `active` plan when creating a new subscription.
- Billing interval and currency must match approved commercial terms.
- Cancelled subscriptions require cancellation timestamp and reason.
- Prevent overlapping effective subscription periods via `EXCLUDE USING gist (owner_auth_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status IN ('scheduled', 'trial', 'active', 'past_due'))`.
- Allow only one current subscription (`status IN ('active', 'trial', 'past_due')`) per owner account at any given time.
- Preserve agreed commercial terms after subscription activation.
- System-created or payment-workflow-created subscriptions may have a null `created_by`.

### Subscription transitions

Renewals establish chained historical subscription periods (`previous_subscription_id`).

Under the initial commercial policy (`DEC-2026-011`):

- Activation requires confirmed payment through authorized platform or trusted payment-confirmation workflows (never client-controlled).
- No free trial (`trial_ends_at` null) and no grace period (`grace_ends_at` null).
- Manual renewal (`auto_renew = false`); early renewal creates a `scheduled` period starting at the current subscription's `ends_at`.
- Immediate mid-cycle upgrades/downgrades requiring proration remain deferred.
- Subscription expiry immediately restricts paid business operations after `ends_at` without deleting customer or institute records.

**Indexes:**

- Partial unique `(owner_auth_id)` where `status in ('active', 'trial', 'past_due')`
- `(owner_auth_id, status)`
- `(owner_auth_id, starts_at, ends_at)`
- `(status, ends_at)`
- `(plan_version_id)`
- `(previous_subscription_id)` where `previous_subscription_id is not null`
- `(created_by)` where `created_by is not null`

## 13. platform_subscription_overrides

Customer-specific subscription entitlement overrides.

| Column          | Type        | Constraint / Default           |
| --------------- | ----------- | ------------------------------ |
| subscription_id | UUID        | FK → platform_subscriptions.id |
| owner_auth_id   | UUID        | FK → institute_auth.id         |
| feature_id      | UUID        | FK → platform_features.id      |
| is_enabled      | BOOLEAN     |                                |
| limit_value     | BIGINT      | Nullable                       |
| reason          | TEXT        |                                |
| created_by      | UUID        | FK → platform_auth.id          |
| created_at      | TIMESTAMPTZ |                                |
| updated_at      | TIMESTAMPTZ |                                |

**Primary key:** `(subscription_id, feature_id)`.

**Constraints:**

- Composite FK `(owner_auth_id, subscription_id) → platform_subscriptions (owner_auth_id, id)`.
- Prevent duplicate feature overrides.
- Numeric limits must be nonnegative.
- Boolean features require a null `limit_value`.
- Enabled numeric overrides with null limits represent unlimited usage.
- Override changes require explicit platform authorization (`subscriptions.manage`) and a nonempty reason.
- Overrides cannot be modified on terminal (`expired`, `cancelled`, `superseded`) subscriptions.
- Owner isolation is enforced via `owner_auth_id` and its composite FK to `platform_subscriptions`.

### Effective entitlement resolution

1. Resolve the institute's primary owner authentication account (`institutes.owner_member_id → institute_members.auth_id`), never the logged-in member's personal subscription.
2. Resolve the owner's applicable effective subscription (`platform_subscriptions`).
3. Resolve any subscription-specific feature override (`platform_subscription_overrides`).
4. Otherwise, resolve the published plan-version entitlement (`platform_plan_entitlements`).
5. Treat missing entitlements as disabled.
6. Enforce `owner`-scoped limits across all non-deactivated owned institutes, `institute`-scoped limits per institute, and boolean features across all covered institutes.
7. Apply subscription lifecycle restrictions.
8. Independently enforce user membership, branch access and RBAC authorization.

**Indexes:**

- `(feature_id)`
- `(owner_auth_id, subscription_id)`

## Part C — SaaS Subscription Billing

## 14. platform_subscription_invoices

Issued owner-level subscription billing obligations and historical invoice snapshots.

| Column          | Type          | Constraint / Default            |
| --------------- | ------------- | ------------------------------- |
| id              | UUID          | PK                              |
| owner_auth_id   | UUID          | FK → institute_auth.id          |
| subscription_id | UUID          | FK → platform_subscriptions.id  |
| invoice_number  | TEXT          | UQ                              |
| currency        | TEXT          |                                 |
| subtotal        | NUMERIC(14,2) |                                 |
| discount_amount | NUMERIC(14,2) | Default: 0                      |
| tax_amount      | NUMERIC(14,2) | Default: 0                      |
| total_amount    | NUMERIC(14,2) |                                 |
| invoice_data    | JSONB         |                                 |
| issued_at       | TIMESTAMPTZ   |                                 |
| due_date        | DATE          |                                 |
| file_id         | UUID          | Nullable, FK → shared_files.id  |
| voided_at       | TIMESTAMPTZ   | Nullable                        |
| void_reason     | TEXT          | Nullable                        |
| created_by      | UUID          | Nullable, FK → platform_auth.id |
| created_at      | TIMESTAMPTZ   |                                 |

**Constraints:**

- UQ `(owner_auth_id, id)`.
- Composite FK `(owner_auth_id, subscription_id) → platform_subscriptions (owner_auth_id, id)`.
- Optional invoice file must remain protected as a platform/owner billing document (`shared_files` with null tenant or authorized owner access).
- All monetary amounts must be nonnegative.
- Discount cannot exceed the applicable subtotal.
- Currency must match applicable subscription billing terms.
- Invoice totals must reconcile with their components.
- Issued invoices must preserve historical billing information.
- Invoice numbers must not be reused.
- Voiding requires an explicit reason.
- Invoices with allocations require approved financial reconciliation before voiding.
- Generated invoice files must remain private.

### Invoice calculation

`total_amount = subtotal - discount_amount + tax_amount`

Exact tax calculation, rounding and statutory invoice requirements remain pending.

### Invoice snapshot

`invoice_data` preserves:

- StudentConnect billing identity.
- Customer owner account and legal billing information.
- Applicable tax identifiers.
- Subscription plan and billing period.
- Line items, discounts and applicable taxes.
- Issued invoice details.

### Invoice status

Derive unpaid, partially paid, paid and overdue status from effective allocations, invoice due date and void information.

**Indexes:**

- `(owner_auth_id, subscription_id)`
- `(owner_auth_id, issued_at)`
- `(due_date)` for effective invoices.
- `(file_id)`

## 15. platform_subscription_payments

Actual SaaS subscription collections from customer owner accounts.

| Column                | Type          | Constraint / Default            |
| --------------------- | ------------- | ------------------------------- |
| id                    | UUID          | PK                              |
| owner_auth_id         | UUID          | FK → institute_auth.id          |
| payment_code          | TEXT          | UQ                              |
| amount                | NUMERIC(14,2) |                                 |
| currency              | TEXT          |                                 |
| payment_method        | TEXT          |                                 |
| provider              | TEXT          | Nullable                        |
| transaction_reference | TEXT          | Nullable                        |
| payment_date          | DATE          |                                 |
| status                | TEXT          |                                 |
| idempotency_key       | TEXT          | UQ within owner account         |
| recorded_by           | UUID          | Nullable, FK → platform_auth.id |
| recorded_at           | TIMESTAMPTZ   | Default: now()                  |
| voided_at             | TIMESTAMPTZ   | Nullable                        |
| void_reason           | TEXT          | Nullable                        |

**Statuses:** `pending`, `recorded`, `failed`, `voided`.

**Constraints:**

- UQ `(owner_auth_id, id)`.
- UQ `(owner_auth_id, idempotency_key)`.
- `amount > 0`.
- Currency must use a supported identifier.
- Only confirmed, non-voided payments contribute to collections.
- Confirmed payment amounts must not be silently overwritten.
- Voiding requires an explicit reason and financial reconciliation.
- Automated provider collections may have a null `recorded_by`.
- Repeated requests and provider events must not create duplicate financial effects.
- Do not store sensitive payment credentials.

**Indexes:**

- `(owner_auth_id, payment_date)`
- `(owner_auth_id, status, payment_date)`
- `(provider, transaction_reference)`
- `(status, payment_date)`

SaaS payment provider selection remains pending.

Unlike student payments, a subscription payment may cover multiple eligible invoices belonging to the same owner account and currency.

## 16. platform_subscription_payment_allocations

Append-only allocation and reversal entries connecting subscription payments and invoices.

| Column                 | Type          | Constraint / Default                                        |
| ---------------------- | ------------- | ----------------------------------------------------------- |
| id                     | UUID          | PK                                                          |
| owner_auth_id          | UUID          | FK → institute_auth.id                                      |
| payment_id             | UUID          | FK → platform_subscription_payments.id                      |
| invoice_id             | UUID          | FK → platform_subscription_invoices.id                      |
| amount                 | NUMERIC(14,2) |                                                             |
| entry_type             | TEXT          |                                                             |
| reverses_allocation_id | UUID          | Nullable, FK → platform_subscription_payment_allocations.id |
| refund_id              | UUID          | Nullable, FK → platform_subscription_refunds.id             |
| created_at             | TIMESTAMPTZ   |                                                             |

**Entry types:** `allocation`, `reversal`.

**Constraints:**

- UQ `(owner_auth_id, id)`.
- `amount > 0`.
- Payment and invoice must belong to the same owner account via composite FKs `(owner_auth_id, payment_id)` and `(owner_auth_id, invoice_id)`.
- Payment and invoice currencies must match.
- Allocation requires an eligible confirmed payment and effective invoice.
- Reversal entries require an original allocation reference.
- Original allocations cannot reference reversal entries.
- Reversals must match the original payment and invoice.
- Cumulative reversals cannot exceed the original allocation amount.
- Refund-related reversals must reference the applicable payment refund.
- Effective allocations cannot exceed available confirmed payment amounts.
- Effective invoice allocations cannot exceed the applicable invoice obligation.
- Preserve records as append-only financial history.

**Indexes:**

- `(owner_auth_id, payment_id)`
- `(owner_auth_id, invoice_id)`
- `(owner_auth_id, reverses_allocation_id)`
- `(owner_auth_id, refund_id)`

Responsible actors must remain traceable through the originating financial operation and applicable audit records.

## 17. platform_subscription_refunds

Actual money returned against confirmed SaaS subscription payments.

| Column                | Type          | Constraint / Default                   |
| --------------------- | ------------- | -------------------------------------- |
| id                    | UUID          | PK                                     |
| owner_auth_id         | UUID          | FK → institute_auth.id                 |
| payment_id            | UUID          | FK → platform_subscription_payments.id |
| refund_code           | TEXT          | UQ                                     |
| amount                | NUMERIC(14,2) |                                        |
| refund_method         | TEXT          |                                        |
| transaction_reference | TEXT          | Nullable                               |
| refund_date           | DATE          |                                        |
| reason                | TEXT          |                                        |
| idempotency_key       | TEXT          | UQ within owner account                |
| recorded_by           | UUID          | Nullable, FK → platform_auth.id        |
| created_at            | TIMESTAMPTZ   |                                        |

**Constraints:**

- UQ `(owner_auth_id, id)`.
- UQ `(owner_auth_id, idempotency_key)`.
- `amount > 0`.
- Original payment must belong to the same owner account via composite FK `(owner_auth_id, payment_id)`.
- Refund currency derives from the original payment.
- Refunds require eligible confirmed payments.
- Cumulative refunds cannot exceed available refundable amounts.
- Refund reason is mandatory.
- Reverse affected invoice allocations where necessary.
- Preserve original payment and refund history.
- Automated refunds require approved provider verification.

**Indexes:**

- `(owner_auth_id, payment_id)`
- `(owner_auth_id, refund_date)`
- `(transaction_reference)`

Refund correction, credit notes and statutory adjustment mechanisms remain pending.

A refund does not automatically cancel a subscription or reduce its invoice obligation.

## Part D — Customer Support

## 18. platform_support_tickets

Customer and internal support requests.

| Column                      | Type        | Constraint / Default                |
| --------------------------- | ----------- | ----------------------------------- |
| id                          | UUID        | PK                                  |
| institute_id                | UUID        | FK → institutes.id                  |
| ticket_number               | TEXT        | UQ                                  |
| subject                     | TEXT        |                                     |
| category                    | TEXT        |                                     |
| priority                    | TEXT        | Default: normal                     |
| status                      | TEXT        | Default: open                       |
| created_by_member_id        | UUID        | Nullable, FK → institute_members.id |
| created_by_platform_auth_id | UUID        | Nullable, FK → platform_auth.id     |
| assigned_auth_id            | UUID        | Nullable, FK → platform_auth.id     |
| resolved_at                 | TIMESTAMPTZ | Nullable                            |
| closed_at                   | TIMESTAMPTZ | Nullable                            |
| created_at                  | TIMESTAMPTZ |                                     |
| updated_at                  | TIMESTAMPTZ |                                     |

**Statuses:** `open`, `in_progress`, `waiting_for_customer`, `resolved`, `closed`.

**Proposed priorities:** `low`, `normal`, `high`, `urgent`.

**Proposed categories:** `technical`, `billing`, `account`, `onboarding`, `feature_request`, `other`.

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one creation actor must be populated.
- Customer creation actor must belong to the specified institute.
- Assigned platform staff must have applicable support authorization.
- Resolved tickets require `resolved_at`.
- Closed tickets require `closed_at`.
- Preserve ticket and conversation history.
- Ticket creation does not authorize access to private institute resources.

**Indexes:**

- `(institute_id, status, created_at)`
- `(assigned_auth_id, status)`
- `(status, priority, created_at)`
- `(institute_id, category)`

The initial ticket description may be recorded as the first support message.

## 19. platform_support_messages

Customer support conversations and internal support notes.

| Column           | Type        | Constraint / Default                |
| ---------------- | ----------- | ----------------------------------- |
| id               | UUID        | PK                                  |
| institute_id     | UUID        | FK → institutes.id                  |
| ticket_id        | UUID        | FK → platform_support_tickets.id    |
| member_id        | UUID        | Nullable, FK → institute_members.id |
| platform_auth_id | UUID        | Nullable, FK → platform_auth.id     |
| message          | TEXT        |                                     |
| attachments      | JSONB       | Default: []                         |
| is_internal      | BOOLEAN     | Default: false                      |
| created_at       | TIMESTAMPTZ |                                     |

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one message actor must be populated.
- Ticket and customer actor must belong to the same institute.
- Only authorized platform actors may create internal messages.
- Internal messages must never be exposed to customers.
- Attachments require validated file references and resource authorization.
- Preserve support conversation history.

**Indexes:**

- `(institute_id, ticket_id, created_at)`
- `(institute_id, ticket_id, is_internal)`
- `(platform_auth_id)`

## 20. platform_support_access_grants

Explicit, scoped and time-limited authorization for exceptional customer data access.

| Column                | Type        | Constraint / Default                       |
| --------------------- | ----------- | ------------------------------------------ |
| id                    | UUID        | PK                                         |
| institute_id          | UUID        | FK → institutes.id                         |
| platform_auth_id      | UUID        | FK → platform_auth.id                      |
| ticket_id             | UUID        | Nullable, FK → platform_support_tickets.id |
| approved_by_member_id | UUID        | FK → institute_members.id                  |
| access_scope          | JSONB       |                                            |
| reason                | TEXT        |                                            |
| starts_at             | TIMESTAMPTZ |                                            |
| expires_at            | TIMESTAMPTZ |                                            |
| revoked_at            | TIMESTAMPTZ | Nullable                                   |
| created_at            | TIMESTAMPTZ |                                            |

**Constraints:**

- UQ `(institute_id, id)`.
- Customer approval actor must belong to the specified institute.
- Optional support ticket must belong to the same institute.
- Approval actor must have explicit support-access authorization.
- Platform actor must have applicable internal authorization.
- `expires_at > starts_at`.
- Access scope must be explicit, validated and restricted.
- Revoked or expired grants cannot authorize customer access.
- Support grants must not bypass prohibited resource access.
- Grant creation, usage and revocation require audit history.

### Effective grant

A grant is effective when:

- The current timestamp falls within its authorized period.
- `revoked_at` is null.
- Applicable actor authorization remains valid.
- Requested operations fall within the approved scope.

### Access scope

May contain approved resource types, permitted actions, branch restrictions and specific resource identifiers.

Arbitrary JSONB content must not be interpreted as unrestricted permissions.

**Indexes:**

- `(institute_id, platform_auth_id, expires_at)`
- `(platform_auth_id, expires_at)`
- `(institute_id, ticket_id)`
- `(expires_at)` for applicable active grants.

This capability may be deferred until its required security controls are implemented.

## Part E — Audit Infrastructure

## 21. platform_audit_logs

Append-only history of sensitive internal platform operations.

| Column       | Type        | Constraint / Default            |
| ------------ | ----------- | ------------------------------- |
| id           | UUID        | PK                              |
| auth_id      | UUID        | Nullable, FK → platform_auth.id |
| institute_id | UUID        | Nullable, FK → institutes.id    |
| action       | TEXT        |                                 |
| entity_type  | TEXT        |                                 |
| entity_id    | UUID        | Nullable                        |
| changes      | JSONB       | Default: {}                     |
| reason       | TEXT        | Nullable                        |
| ip_address   | INET        | Nullable                        |
| request_id   | TEXT        | Nullable                        |
| created_at   | TIMESTAMPTZ |                                 |

**Constraints:**

- Null `auth_id` represents an approved system-originated operation.
- Null `institute_id` represents a global platform operation.
- Audit actions and entity types require controlled identifiers.
- Audit records must not contain passwords, tokens or unnecessary sensitive data.
- Normal application operations cannot modify or delete existing audit records.
- Customer audit access must not expose internal platform audit information.

**Indexes:**

- `(auth_id, created_at)`
- `(institute_id, created_at)`
- `(entity_type, entity_id, created_at)`
- `(action, created_at)`
- `(request_id)`

Entity references intentionally support historical audit context without unrestricted polymorphic foreign keys.

## 22. institute_audit_logs

Append-only history of sensitive institute operations.

| Column           | Type        | Constraint / Default                 |
| ---------------- | ----------- | ------------------------------------ |
| id               | UUID        | PK                                   |
| institute_id     | UUID        | FK → institutes.id                   |
| branch_id        | UUID        | Nullable, FK → institute_branches.id |
| member_id        | UUID        | Nullable, FK → institute_members.id  |
| student_id       | UUID        | Nullable, FK → students.id           |
| platform_auth_id | UUID        | Nullable, FK → platform_auth.id      |
| action           | TEXT        |                                      |
| entity_type      | TEXT        |                                      |
| entity_id        | UUID        | Nullable                             |
| changes          | JSONB       | Default: {}                          |
| reason           | TEXT        | Nullable                             |
| request_id       | TEXT        | Nullable                             |
| created_at       | TIMESTAMPTZ |                                      |

**Constraints:**

- UQ `(institute_id, id)`.
- At most one actor reference may be populated.
- All actor references may be null for approved system operations.
- Tenant-owned actor and branch references must belong to the specified institute.
- Platform actors require valid authorization for the recorded operation.
- Audit records must exclude credentials and unnecessary sensitive information.
- Normal application operations cannot modify or delete existing audit records.
- Preserve applicable historical branch context.

**Indexes:**

- `(institute_id, created_at)`
- `(institute_id, branch_id, created_at)`
- `(institute_id, member_id, created_at)`
- `(institute_id, student_id, created_at)`
- `(institute_id, entity_type, entity_id, created_at)`
- `(institute_id, action, created_at)`
- `(request_id)`

### Audit change structure

Illustrative JSONB:

```json
{
  "before": {
    "status": "active"
  },
  "after": {
    "status": "inactive"
  }
}
```

Capture only fields required to explain and trace the applicable operation.

Audit records do not replace authoritative financial transactions or operational history.

## Part F — Shared Infrastructure

## 23. shared_files

Centralized file metadata and object storage references.

| Column                       | Type        | Constraint / Default                |
| ---------------------------- | ----------- | ----------------------------------- |
| id                           | UUID        | PK                                  |
| institute_id                 | UUID        | Nullable, FK → institutes.id        |
| storage_provider             | TEXT        |                                     |
| storage_key                  | TEXT        |                                     |
| original_filename            | TEXT        |                                     |
| mime_type                    | TEXT        |                                     |
| size_bytes                   | BIGINT      |                                     |
| checksum                     | TEXT        | Nullable                            |
| visibility                   | TEXT        | Default: private                    |
| status                       | TEXT        | Default: pending                    |
| uploaded_by_member_id        | UUID        | Nullable, FK → institute_members.id |
| uploaded_by_student_id       | UUID        | Nullable, FK → students.id          |
| uploaded_by_platform_auth_id | UUID        | Nullable, FK → platform_auth.id     |
| created_at                   | TIMESTAMPTZ |                                     |
| deleted_at                   | TIMESTAMPTZ | Nullable                            |

**Visibility values:** `private`, `public`.

**Proposed statuses:** `pending`, `available`, `failed`, `deleted`.

**Constraints:**

- UQ `(institute_id, id)`.
- Storage identity must be unique within the applicable provider namespace.
- `size_bytes >= 0`.
- Validate allowed MIME types, file sizes and storage references.
- At most one upload actor may be populated.
- Null actors are permitted for approved system-generated files.
- Tenant-owned upload actors must belong to the specified institute.
- Global files must not reference tenant-specific upload actors.
- Null `institute_id` represents explicitly managed global platform files.
- Public files require explicit public-access eligibility.
- Private files must not be converted into public assets through unrelated operations.
- Deleted files require `deleted_at`.
- Physical object removal must respect active references and retention policies.

### File access

- Actual file content remains in object storage.
- Private downloads require resource-level authorization and expiring access URLs.
- Public website assets require approved publication.
- Storage keys must not be treated as authorization credentials.
- Tenant-owned records must not reference another institute's files.

Global assets require explicitly approved access relationships.

**Indexes:**

- `(institute_id, status)`
- `(institute_id, visibility)`
- `(institute_id, created_at)`
- `(status, created_at)`
- `(uploaded_by_member_id)`
- `(uploaded_by_student_id)`

Provider, bucket and storage-key representation must be finalized before physical implementation.

## 24. shared_outbox_events

Durable business events for reliable post-transaction processing.

| Column          | Type        | Constraint / Default         |
| --------------- | ----------- | ---------------------------- |
| id              | UUID        | PK                           |
| institute_id    | UUID        | Nullable, FK → institutes.id |
| event_type      | TEXT        |                              |
| aggregate_type  | TEXT        |                              |
| aggregate_id    | UUID        |                              |
| payload         | JSONB       | Default: {}                  |
| idempotency_key | TEXT        | UQ                           |
| status          | TEXT        | Default: pending             |
| attempt_count   | INTEGER     | Default: 0                   |
| available_at    | TIMESTAMPTZ | Default: now()               |
| locked_until    | TIMESTAMPTZ | Nullable                     |
| locked_by       | TEXT        | Nullable                     |
| fencing_token   | BIGINT      | Default: 0                   |
| last_error      | TEXT        | Nullable                     |
| processed_at    | TIMESTAMPTZ | Nullable                     |
| created_at      | TIMESTAMPTZ |                              |

**Proposed statuses:** `pending`, `processing`, `processed`, `failed`.

**Constraints:**

- UQ `(institute_id, id)` for tenant-aware references when required.
- Event idempotency keys must be globally unique.
- `attempt_count >= 0`.
- Event type and payload require validated contracts.
- Tenant-specific business events require `institute_id`.
- Global events may have a null institute.
- Processed events require `processed_at`.
- Event creation must occur within the originating business transaction.
- Payloads must not contain authentication secrets or unnecessary personal data.
- Preserve stable event identity across retries.

### Processing behavior

- Workers claim eligible events safely.
- Processing locks must support recovery after worker failure.
- Claims use an owner, lease expiry and monotonically increasing fencing token; stale workers cannot complete a reclaimed event.
- External processing occurs outside the originating business transaction.
- Handlers must tolerate at-least-once delivery.
- Retry processing must not duplicate business effects.
- Failed events require an approved retry or operational recovery mechanism.

**Indexes:**

- `(status, available_at)`
- `(status, locked_until)`
- `(institute_id, created_at)`
- `(aggregate_type, aggregate_id)`
- `(event_type, status)`

The outbox is a reliable business-event mechanism, not a universal worker queue.

### COM-BE-01 physical implementation

The initial physical table is implemented by `20261225100000_com_be_01_transactional_outbox.sql`. It adds `event_version`, checks for tenant/platform ownership, event and aggregate names, safe payload shape, status, counters, lease consistency and processed timestamps, and the indexes listed above. `platform.*` events must have a null `institute_id`; other events require a valid institute FK. Idempotency keys are globally unique. Payload fields are currently limited to `revision`, `reason_code` and `source` to prevent accidental storage of contact details or credentials.

`private.enqueue_shared_outbox_event(...)` is the transaction-aware primitive for future database business functions: call it inside the same PostgreSQL function/transaction as the business mutation. `public.service_publish_outbox_event(...)` is a service-role-only RPC for publishing an event by itself; separate Supabase requests do not share a transaction with a business operation. Same-key/same-content calls return the existing event, while same-key/different-content calls raise `OUTBOX_IDEMPOTENCY_CONFLICT`. RLS is enabled and client roles have no table privileges. This is foundation only; worker claiming and event producers are not implemented.

### COM-BE-02 worker lifecycle

Migration `20261225110000_com_be_02_outbox_worker.sql` adds service-role-only RPCs for bounded atomic claims, expired-lease recovery, renewal, completion and failure. Claims use `FOR UPDATE SKIP LOCKED`; attempts and fencing tokens advance when claimed. Lease expiry and retry availability use database time. Every lease transition checks worker identity and fencing token, and rejects expired/stale updates. Retryable failures return to `pending` with backoff until the configured attempt limit, then become `failed`; unsupported and invalid event contracts fail terminally. Processing is at least once, so handlers must be idempotent. No delivery provider behavior is part of this worker.

## 25. shared_background_jobs

Durable user-visible tracking for imports, exports and applicable long-running operations.

| Column                        | Type        | Constraint / Default                |
| ----------------------------- | ----------- | ----------------------------------- |
| id                            | UUID        | PK                                  |
| institute_id                  | UUID        | Nullable, FK → institutes.id        |
| job_type                      | TEXT        |                                     |
| status                        | TEXT        | Default: pending                    |
| input_data                    | JSONB       | Default: {}                         |
| result_data                   | JSONB       | Nullable                            |
| input_file_id                 | UUID        | Nullable, FK → shared_files.id      |
| output_file_id                | UUID        | Nullable, FK → shared_files.id      |
| requested_by_member_id        | UUID        | Nullable, FK → institute_members.id |
| requested_by_platform_auth_id | UUID        | Nullable, FK → platform_auth.id     |
| total_items                   | BIGINT      | Nullable                            |
| processed_items               | BIGINT      | Default: 0                          |
| error_count                   | BIGINT      | Default: 0                          |
| error_summary                 | JSONB       | Nullable                            |
| created_at                    | TIMESTAMPTZ |                                     |
| started_at                    | TIMESTAMPTZ | Nullable                            |
| completed_at                  | TIMESTAMPTZ | Nullable                            |

**Proposed statuses:** `pending`, `processing`, `completed`, `partially_completed`, `failed`, `cancelled`.

**Example job types:**

- `students.import`
- `students.export`
- `fees.export`
- `attendance.export`
- `examinations.export`
- `platform.customers.export`

**Constraints:**

- UQ `(institute_id, id)`.
- At most one requesting actor may be populated.
- System-created jobs may have no requesting actor.
- Institute member actors require matching institute ownership.
- Tenant-specific input and output files must belong to the same institute.
- Global jobs and files require explicitly authorized platform context.
- Item counters must be nonnegative.
- Processed items cannot exceed the known total.
- Error count cannot exceed processed items when errors represent failed items.
- Terminal jobs require an appropriate completion timestamp.
- Input and result data require validated job-specific contracts.
- Sensitive input, output and error information must remain protected.

### Job behavior

- Track operation progress and processing outcomes.
- Support applicable validation error reports.
- Support downloadable generated output.
- Preserve authorization when retrieving job status and results.
- Define retry and partial-success behavior for each job type.
- Job execution must not bypass domain-specific constraints or permissions.

**Indexes:**

- `(institute_id, created_at)`
- `(institute_id, job_type, status)`
- `(status, created_at)`
- `(requested_by_member_id, created_at)`
- `(requested_by_platform_auth_id, created_at)`

This table tracks durable job state and results. Actual worker execution follows the approved background processing infrastructure.

## 26. SaaS Financial Calculations

Derive financial metrics from authoritative records.

| Metric                   | Calculation                                 |
| ------------------------ | ------------------------------------------- |
| Invoice obligation       | Effective invoice total                     |
| Invoice allocation       | Allocations − reversals                     |
| Invoice outstanding      | MAX(0, invoice total − net allocation)      |
| Gross collections        | Confirmed, non-voided subscription payments |
| Total refunds            | Valid subscription refunds                  |
| Net collections          | Gross collections − refunds                 |
| Available payment credit | Payment amount − refunds − net allocations  |

Do not aggregate monetary amounts across currencies without an approved conversion and reporting policy.

Subscription activation and renewal decisions must follow approved commercial settlement rules.

## 27. Subscription and Usage Calculations

### Effective subscription

Resolve institute subscription access through the institute's primary owner (`institutes.owner_member_id → institute_members.auth_id`), never the logged-in member's personal subscription, using:

- Owner subscription status (`active`, or `scheduled` period whose `[starts_at, ends_at)` covers `now()`).
- Effective start and end timestamps (`starts_at <= now() < ends_at`).
- Institute operational status (`active` required for paid business operations).
- Initial commercial policy (no free trial, no grace period, manual renewal).

### Usage measurements

Derive usage from the applicable authoritative entities, distinguishing owner-level from institute-level scope:

| Usage category      | Scope     | Source                                                                    |
| ------------------- | --------- | ------------------------------------------------------------------------- |
| Institute usage     | Owner     | Owned non-deactivated `institutes` (`status <> 'deactivated'`)            |
| Branch usage        | Institute | Active `institute_branches` (`status = 'active'`)                         |
| Employee usage      | Institute | Active `institute_employees` (`status = 'active'`)                        |
| Student usage       | Institute | Active `students` or applicable enrollment records (`status = 'active'`)  |
| Storage usage       | Institute | Eligible `shared_files.size_bytes`                                        |
| Communication usage | Institute | Applicable delivery records                                               |
| Website usage       | Institute | `institute_websites`                                                      |
| Domain usage        | Institute | `website_domains` (custom domain claims only)                             |

Exact inclusion rules and communication/storage measurement periods require commercial approval as those modules are implemented.

### SaaS metrics

- MRR derives from effective recurring commercial subscription terms.
- ARR represents annualized recurring revenue under the approved reporting definition.
- Annual subscriptions must be normalized consistently for MRR calculations.
- Trials, expired subscriptions and non-recurring charges require explicit reporting treatment.
- Paying owner accounts/institutes, retention and churn derive from approved historical subscription definitions.
- Cash collections remain separate from contracted recurring revenue.

Do not introduce independent usage counter or SaaS metric tables without a demonstrated requirement.

## 28. Relationship Summary

| Parent                         | Child                                     | Cardinality             |
| ------------------------------ | ----------------------------------------- | ----------------------- |
| platform_auth                  | platform_auth_sessions                    | 1:N                     |
| platform_auth                  | platform_roles                            | M:N                     |
| platform_roles                 | platform_permissions                      | M:N                     |
| institutes                     | platform_customer_notes                   | 1:N                     |
| platform_plans                 | platform_plan_versions                    | 1:N                     |
| platform_plan_versions         | platform_features                         | M:N                     |
| platform_plan_versions         | platform_subscriptions                    | 1:N                     |
| institute_auth                 | platform_subscriptions                    | 1:N historical          |
| platform_subscriptions         | platform_subscription_overrides           | 1:N                     |
| platform_subscriptions         | platform_subscription_invoices            | 1:N                     |
| institute_auth                 | platform_subscription_invoices            | 1:N                     |
| institute_auth                 | platform_subscription_payments            | 1:N                     |
| platform_subscription_payments | platform_subscription_payment_allocations | 1:N                     |
| platform_subscription_invoices | platform_subscription_payment_allocations | 1:N                     |
| platform_subscription_payments | platform_subscription_refunds             | 1:N                     |
| institutes                     | platform_support_tickets                  | 1:N                     |
| platform_support_tickets       | platform_support_messages                 | 1:N                     |
| institutes                     | platform_support_access_grants            | 1:N                     |
| platform_auth                  | platform_support_access_grants            | 1:N                     |
| institutes                     | institute_audit_logs                      | 1:N                     |
| institutes                     | shared_files                              | 1:N, optional ownership |
| institutes                     | shared_outbox_events                      | 1:N, optional ownership |
| institutes                     | shared_background_jobs                    | 1:N, optional ownership |

## 29. Transactional Invariants

### Plan publication

- Validate commercial terms and included entitlements.
- Prevent incompatible feature configurations.
- Publish the version and associated entitlements atomically.
- Preserve published commercial terms.
- Record applicable audit history.

### Subscription activation and transition

- Lock the owner `institute_auth` row (`FOR UPDATE`) as the concurrency boundary.
- Sync overdue active or ready scheduled periods for that owner atomically.
- Validate plan-version eligibility (`published`, `effective_from <= now()`, `active` parent plan) and payment confirmation.
- Prevent overlapping effective subscription periods (`excl_platform_subscriptions_no_overlap`).
- Establish the new subscription period (`active` immediately, or `scheduled` from current expiry on early renewal).
- Establish approved customer-specific overrides.
- Preserve subscription history.

### Subscription expiry

- Revalidate subscription state and effective dates (`ends_at > now()`).
- Restrict paid business operations immediately after expiry with zero grace period initially.
- Prevent repeated expiry processing from duplicating effects.
- Never automatically delete customer or institute data.

### Entitlement enforcement

- Resolve the institute's primary owner `owner_auth_id`, effective subscription and feature configuration.
- Validate user permissions independently.
- Determine authoritative current usage.
- Lock `institute_auth` (`FOR UPDATE`) for `owner`-scoped limits and `institutes` (`FOR UPDATE`) for `institute`-scoped limits to serialize competing operations.
- Prevent concurrent operations from exceeding approved quotas.

### SaaS payment recording

- Validate customer, currency and applicable payment information.
- Enforce request or provider-event idempotency.
- Establish confirmed payment records.
- Create applicable invoice allocations.
- Evaluate authorized subscription settlement effects.
- Preserve audit records and business events.

### SaaS refund and voiding

- Lock the applicable financial concurrency boundary.
- Validate remaining refundable amounts.
- Preserve original transactions.
- Reverse applicable allocations.
- Reconcile invoice balances.
- Record applicable audit and business events.
- Apply subscription consequences only under approved commercial policies.

### Support access

- Validate customer approval and platform authorization.
- Establish scoped access grants.
- Evaluate authorization on each applicable request.
- Audit sensitive customer access.
- Revoke or expire grants without affecting unrelated platform permissions.

### File lifecycle

- Validate ownership, file metadata and upload eligibility.
- Establish file availability only after successful storage verification.
- Prevent unauthorized private-to-public transitions.
- Validate references before removal.
- Reconcile object storage failures without corrupting domain records.

### Outbox processing

- Record events atomically with originating business transactions.
- Claim events using concurrency-safe processing mechanisms.
- Execute idempotent handlers.
- Recover abandoned processing locks.
- Record retry or terminal failure state.

## 30. Authorization and Tenant Isolation

### Global platform entities

- platform_auth
- platform_auth_sessions
- platform_roles
- platform_permissions
- platform_role_permissions
- platform_auth_roles
- platform_plans
- platform_plan_versions
- platform_features
- platform_plan_entitlements

Global platform entities require dedicated internal authorization policies.

### Customer-associated platform entities

- platform_customer_notes (institute-associated)
- platform_subscriptions (owner-associated via `owner_auth_id`)
- platform_subscription_overrides (owner-associated via `(owner_auth_id, subscription_id)`)
- platform_subscription_invoices (owner-associated via `owner_auth_id`)
- platform_subscription_payments (owner-associated via `owner_auth_id`)
- platform_subscription_payment_allocations (owner-associated via `owner_auth_id`)
- platform_subscription_refunds (owner-associated via `owner_auth_id`)
- platform_support_tickets (institute-associated)
- platform_support_messages (institute-associated)
- platform_support_access_grants (institute-associated)

Customer association does not automatically imply customer visibility.

Apply explicit resource-level access policies.

- Customer notes remain internal.
- Owner accounts (`owner_auth_id`) may access their own subscription and billing information; non-owner institute members must not access the owner's private commercial billing terms or unrelated institutes.
- Institute operational access and entitlement checks derive through the institute's primary owner without exposing owner-level commercial records to non-owners.
- Internal support messages remain inaccessible to customers.
- Customers may access only authorized support tickets and messages.
- Subscription overrides derive owner context via `owner_auth_id` and composite FK to `platform_subscriptions`.
- Platform billing permissions do not grant access to student financial records.

### Audit and shared entities

- platform_audit_logs
- institute_audit_logs
- shared_files
- shared_outbox_events
- shared_background_jobs

Apply tenant-aware isolation when institute ownership exists.

Global records require explicit platform or system authorization.

Outbox processing records and sensitive worker metadata must not be directly exposed to customers.

## 31. Migration Dependency Order

Migration execution must follow actual foreign-key dependencies rather than specification numbering.

### Global platform foundation

May be created independently of institute operational schemas:

1. `platform_auth`
2. `platform_auth_sessions`
3. `platform_roles`
4. `platform_permissions`
5. `platform_role_permissions`
6. `platform_auth_roles`
7. `platform_plans`
8. `platform_plan_versions`
9. `platform_features`
10. `platform_plan_entitlements`

### Shared infrastructure and audit

Requires applicable institute, membership, platform authentication and student profile entities:

11. `shared_files`
12. `shared_outbox_events`
13. `shared_background_jobs`
14. `platform_audit_logs`
15. `institute_audit_logs`

Create shared files before dependent student documents, receipts, learning resources and other file-referencing entities.

If earlier infrastructure availability is required, use staged foreign-key creation.

### Customer management and subscriptions

16. `platform_customer_notes`
17. `platform_subscriptions`
18. `platform_subscription_overrides`

### SaaS billing

19. `platform_subscription_invoices`
20. `platform_subscription_payments`
21. `platform_subscription_refunds`
22. `platform_subscription_payment_allocations`

### Customer support

23. `platform_support_tickets`
24. `platform_support_messages`
25. `platform_support_access_grants`

Apply required constraints, indexes and RLS policies according to the approved migration strategy.

## 32. Pending Implementation Decisions

### Authentication and authorization

- Resolved in `DEC-2026-009` for Part A baseline: native TOTP MFA persisted on `platform_auth`, SQL-seeded `super_admin` + 5 predefined roles, initial `platform.auth.manage` & `platform.roles.manage` permissions, and system-role protection triggers.
- `plans.manage` permission added in `20261203153500_platform_plans_and_entitlements.sql` (`DEC-2026-010`).
- `subscriptions.read` and `subscriptions.manage` permissions added in `20261203163000_platform_subscriptions_and_entitlements.sql` (`DEC-2026-011`).
- Remaining deferred items: password recovery / MFA reset flows, customer/billing/support permission catalog keys (`07-platform.md` Parts B–D), and exact support grant scope/revocation policies.

### Commercial policies

- Resolved in `DEC-2026-010` and `DEC-2026-011`: commercial catalog (`platform_plans`, `platform_plan_versions`, `platform_features` with `entitlement_scope`, `platform_plan_entitlements`), owner-level `platform_subscriptions` (`owner_auth_id -> institute_auth.id`) and `platform_subscription_overrides`, and initial commercial lifecycle policy (monthly/annual billing, no free trial of business ops, payment-confirmed activation only, no grace period, manual renewal, early renewal extending from current expiry as a `scheduled` period, non-destructive expiry restriction).
- Remaining deferred items & edge cases requiring explicit business approval:
  - Immediate mid-cycle upgrades/downgrades and proration calculations.
  - Ownership transfer quota validation (when transferring `institutes.owner_member_id` between `institute_auth` accounts with different subscriptions or limits).
  - Institute deactivation quota release / anti-abuse cooldowns and permanent customer offboarding.
  - Downgrade over-quota operational behavior (whether existing excess institutes/branches/students beyond a lower renewed limit remain read-write or become restricted until brought within quota).
  - Future trial-period, grace-period, and automated renewal policies.
  - Storage usage measurement periods.
  - Communication product defaults remain pending final product-owner confirmation; see `DEC-2026-060`.

### SaaS billing

- Payment provider and automated settlement.
- Invoice numbering and statutory taxation.
- Credit notes and invoice correction mechanisms.
- Refund correction and reversal lifecycle.
- Currency and rounding policies.
- Financial idempotency and provider reconciliation.
- Responsible actor tracking for allocation and void operations.

### Shared infrastructure

- Object storage provider and storage namespace.
- File validation, scanning and upload lifecycle.
- Private access URL generation.
- File retention and physical deletion.
- Outbox event contracts, communication delivery queue and worker locking are architecturally selected in `DEC-2026-060`; physical implementation is pending.
- Retry, terminal failure, uncertain-send reconciliation and event retention policies remain implementation/operations decisions.
- Worker deployment/monitoring and hosted pg_cron limits remain operational dependencies. pg_cron schedules database work; provider I/O runs in the backend worker.
- Job cancellation, retry and partial-success behavior.
- Import transaction boundaries and error report format.
- Audit actor attribution and retention requirements.
- Backup, recovery and customer offboarding policies.

The `shared_files` and `shared_outbox_events` naming changes, together with `shared_background_jobs` and `platform_support_access_grants`, consolidate the approved final architecture review.

Financial idempotency columns, proposed enumeration values and technical enforcement mechanisms require final confirmation before affected migrations are executed.

### Milestone 06 communication commerce

Communication uses existing versioned platform features/entitlements for channel access and monthly per-channel included allowance. Proposed prepaid credits are a separate INR-denominated service-credit ledger, not SaaS subscription billing and not student fee collections. Exact integer micro-paise accounting uses `1 INR = 100,000,000 micro-paise`; Razorpay amounts remain integer paise. Allowance is consumed before credits, no negative balance is permitted, and institute-owned provider sends do not consume StudentConnect credits. Product defaults and pending tax/refund/chargeback policies are recorded in `DEC-2026-060`; communication physical tables and Razorpay operations are not implemented.

No additional tables may be introduced without following the approved schema evolution process.
