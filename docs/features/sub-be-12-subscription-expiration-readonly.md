# SUB-BE-12 — Subscription Expiration & Read-Only Access

- **Status:** Implemented; unit and live API verification passed (no DB migration required)
- **Branch:** `feat/sub-be-12-subscription-expiration-readonly`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)

## Effective access modes

Derived purely from existing authoritative subscription and institute state (no new DB status values or grace period):

| Condition | `access_mode` | CRM read routes | CRM mutation routes |
|---|---|---|---|
| `business_operations_enabled = true` (active trial, active paid, or cancelled renewal with `ends_at > now()`) | `full` | Allowed (within RBAC/branch/entitlements) | Allowed (within RBAC/branch/entitlements/quotas) |
| `institute_status = 'active'` and `subscription_status IN ('expired', 'cancelled')` | `read_only` | Allowed (within RBAC/branch/tenant scope) | Rejected (`403 SUBSCRIPTION_READ_ONLY`) |
| `unsubscribed` (never subscribed) or `institute_status = 'deactivated'` | `denied` | Existing auth/plan discovery only | Rejected (`403 SUBSCRIPTION_REQUIRED`) |

## Middleware & error contract

- `deriveSubscriptionAccessMode` (in `subscriptions.repository.ts`) computes `access_mode` consistently across:
  - `GET /v1/subscriptions/current`
  - `GET /v1/institutes/:instituteId/entitlements`
  - `GET /v1/institutes/:instituteId/usage`
- `requireActiveSubscription` now throws:
  - `403 SUBSCRIPTION_READ_ONLY` when `access_mode === 'read_only'` (expired/ended subscription).
  - `403 SUBSCRIPTION_REQUIRED` when `access_mode === 'denied'` (unsubscribed/deactivated).
- `requireReadOnlyOrActiveSubscription` allows `full` and `read_only` while still rejecting `denied`, preserving RBAC, branch authorization, and tenant isolation.

## Read routes unblocked for expired subscriptions

Most CRM read routes (`members`, `employees`, `professors`, `sessions`, `courses`, `subjects`, `batches`, `classrooms`, `professor-assignments`, `notifications`, `settings`, `reporting`) already set `requireSubscription: false`. This task unblocked the confirmed GET routes that previously required an active subscription:

- `GET /v1/institutes/:instituteId/admission-drafts` and `GET /v1/institutes/:instituteId/admission-drafts/:draftId` (`drafts.routes.ts`) — mutations (`POST`, `PATCH`, `discard`) remain strictly on `requireActiveSubscription`.
- `GET /v1/institutes/:instituteId/website/preview` (`website-publication.routes.ts`) — publication mutations remain strictly on `requireActiveSubscription`.

## Expiration boundary & lifecycle preservation

- Database function `private.resolve_owner_effective_subscription` enforces the half-open interval `starts_at <= now() AND ends_at > now()` using authoritative server-side timestamps (no grace period, no reliance on frontend clocks or access-token expiry).
- Contiguous scheduled renewals (`starts_at === prev.ends_at`) transition seamlessly without read-only interruption.
- Existing customer data, financial history, communication history, and stored files are preserved unchanged.

## Unresolved / out-of-scope decisions

- Student Portal read-only expiration enforcement belongs to **SUB-BE-13**.
- Public Institute Website suspension enforcement belongs to **SUB-BE-14**.
- Academic reporting routes currently authorize via permissions only (no historical feature-entitlement check); align with product if historical plan gating is desired.
- Unresolved product exceptions (data export, cancelling scheduled communications while expired, revoking compromised credentials) remain documented for approval.
