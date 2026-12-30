# SUB-BE-15 — Subscription Entitlement & Usage APIs

- **Status:** Implemented; unit verification (no DB migration required)
- **Branch:** `feat/sub-be-15-subscription-entitlement-usage-apis`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)

## Overview

Completes and standardizes subscription, entitlement, and usage API contracts across owner, institute, public catalog, and platform administration endpoints. All changes are additive and backward-compatible with zero DB migrations.

## Key Improvements

1. **Unambiguous Trial vs Paid Classification** (`subscriptions.types.ts`, `subscriptions.repository.ts`):
   - Added `subscription_type: 'trial' | 'paid'`, `is_trial: boolean`, and `remaining_days: number` on `PlatformSubscription` (returned by `GET /v1/subscriptions/current`, `GET /v1/subscriptions/history`, and `GET /v1/platform/subscriptions/*`).
   - Resolves the previous ambiguity where active trial subscriptions returned `effective_status: 'active'` without an explicit trial/paid discriminator.
2. **Consistent `access_mode` across Owner APIs** (`subscriptions.service.ts`):
   - Added `access_mode: 'full' | 'read_only' | 'denied'` to `GET /v1/subscriptions/entitlements` and `GET /v1/subscriptions/usage`, aligning with `GET /v1/subscriptions/current`, `GET /v1/institutes/:instituteId/entitlements`, and `GET /v1/institutes/:instituteId/usage`.

## API Coverage Matrix

| Surface | Endpoints | Auth / Scope | Key fields |
|---|---|---|---|
| Public plans | `GET /v1/plans`, `GET /v1/plans/:planCode` | Public | Published annual INR prices (GST-exclusive), 30-day trial offer, features, numeric limits, communication allowances |
| Owner current | `GET /v1/subscriptions/current` | Owner auth | `subscription_status`, `access_mode`, `current_subscription` (`subscription_type`, `is_trial`, `remaining_days`, `status`, `effective_status`, `agreed_price`), `upcoming_subscriptions`, `latest_subscription`, `overrides`, `entitlements`, `usage` |
| Owner history | `GET /v1/subscriptions/history` | Owner auth | Paginated historical subscriptions with `subscription_type`, `is_trial`, `remaining_days`, agreed price, period start/end, status |
| Owner entitlements | `GET /v1/subscriptions/entitlements` | Owner auth | `owner_auth_id`, `subscription_status`, `access_mode`, `subscription_id`, `entitlements` |
| Owner usage | `GET /v1/subscriptions/usage` | Owner auth | `owner_auth_id`, `subscription_status`, `access_mode`, `owner_limits`, `institutes` |
| Institute entitlements | `GET /v1/institutes/:instituteId/entitlements` | Institute member | `institute_id`, `institute_status`, `subscription_status`, `access_mode`, `is_effective`, `business_operations_enabled`, `subscription`, `entitlements`, `usage` |
| Institute usage | `GET /v1/institutes/:instituteId/usage` | Institute member | `institute_id`, `subscription_status`, `access_mode`, `business_operations_enabled`, `limits` |
| Platform admin | `/v1/platform/subscriptions/*`, `/v1/platform/owners/*` | Platform RBAC | Full management, overrides, lifecycle sync, owner overview/history |

## Usage Response Semantics

- **Finite resource:** `unlimited: false`, `limit_value: N`, `used: U`, `remaining: Math.max(0, N - U)`, `exceeded: U > N`, `tracked: true`.
- **Zero-capacity resource:** `unlimited: false`, `limit_value: 0`, `remaining: 0`, `exceeded: U > 0`.
- **Unlimited resource:** `unlimited: true`, `limit_value: null`, `remaining: null`, `exceeded: false`, `used: U`.
- **Disabled/missing entitlement:** `is_enabled: false`, `limit_value: null`, `remaining: null`, `unlimited: false`, `exceeded: tracked`.
- **Untracked resource (`staff_accounts.limit`):** Omitted from institute snapshot `usage` array; reported with `used: null, tracked: false` in owner usage reports pending product approval of counting semantics (SUB-BE-06).

## Remaining Gaps & Unresolved Decisions

- **`staff_accounts.limit`:** Catalog-only (`used: null, tracked: false`) pending product approval of owner/invitation/inactive/dual-login counting rules.
- **Billing history:** Invoices, payment receipts, GST calculation, checkout, and refunds belong to the next SaaS billing phase.
- **Lifecycle status confirmations:** Tracked in SUB-BE-07/08/09/11/13/14 feature records.
