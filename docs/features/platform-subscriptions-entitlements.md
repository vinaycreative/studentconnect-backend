# Feature: platform-subscriptions-entitlements

> **Policy authority:** This is the historical implementation record for DEC-2026-011. Its initial 14-day trial and monthly commercial policy are superseded by [SUB-BE-01](sub-be-01-approved-subscription-specification.md) and DEC-2026-074. Reusable architecture and verified implementation details remain valid unless the approved specification identifies a behavior gap.

- **Status:** Complete
- **Branch:** feat/platform-subscriptions-entitlements
- **Owner/session:** Task 07 — Owner-Level Subscription Management and Entitlement Enforcement

## Goal & scope
- Outcome: Implement owner-level subscriptions (`platform_subscriptions`), customer-specific overrides (`platform_subscription_overrides`), `entitlement_scope` (`owner` vs `institute`) on `platform_features`, payment-confirmed subscription lifecycle management, concurrency-safe entitlement & usage enforcement, `requireActiveSubscription` integration, and owner/institute/platform APIs (`DEC-2026-011`).
- In scope:
  - Migration `supabase/migrations/20261203163000_platform_subscriptions_and_entitlements.sql`:
    - Enable `btree_gist` in `extensions`; extend `platform_features` with immutable `entitlement_scope` (`owner` | `institute`) while preserving existing plans, versions, and published entitlements.
    - Create `platform_subscriptions` and `platform_subscription_overrides` scoped to `owner_auth_id -> institute_auth.id` with partial unique current-subscription index, `tstzrange` exclusion constraint against overlapping effective periods, immutability & cycle-prevention triggers, and RLS.
    - Seed `subscriptions.read` and `subscriptions.manage` into `platform_permissions` (granted to `super_admin`).
    - Implement concurrency-safe entitlement/quota enforcement (`FOR UPDATE` on `institute_auth` for `institutes.limit` in `create_additional_institute`, and `FOR UPDATE` on `institutes` via triggers on `institute_branches` and `institute_employees`), plus `SECURITY DEFINER` RPCs for payment-confirmed activation, early/expired renewal, cancellation, lifecycle sync, overrides, and member-safe institute entitlement snapshots.
  - Backend modules & middleware:
    - Update `src/modules/platform/plans/` to expose and support `entitlement_scope`.
    - Create `src/modules/platform/subscriptions/` (owner `/v1/subscriptions/*` and platform admin `/v1/platform/subscriptions/*` & `/v1/platform/owners/:ownerAuthId/subscriptions*`).
    - Integrate `requireActiveSubscription` and `requireFeatureEntitlement` in `src/middleware/subscription.middleware.ts`.
    - Integrate dynamic owner-level `workspace_state`, `institutes.limit` checks, and `/v1/institutes/:instituteId/entitlements` + `/v1/institutes/:instituteId/usage` in `src/modules/institutes/`.
- Out of scope:
  - Payment gateway integrations, SaaS invoice generation, payment processing, allocations, and refunds (`07-platform.md` Part C).
  - Immediate mid-cycle upgrades/downgrades requiring proration calculations.
  - Ownership transfer, permanent institute deletion, and downgrade over-quota operational restriction policies (documented as open edge cases in `DEC-2026-011` and `07-platform.md` §32).

## Contracts (only applicable entries)
- API:
  - Owner-level (`/v1/subscriptions`, `requireInstituteAuth`):
    - `GET /v1/subscriptions/current` — current effective subscription, scheduled renewals, latest prior record, effective entitlements, and owner/per-institute usage.
    - `GET /v1/subscriptions/history` — paginated historical subscription records for the authenticated owner.
    - `GET /v1/subscriptions/entitlements` — effective features & limits with source (`plan` | `override` | `default_disabled`).
    - `GET /v1/subscriptions/usage` — current owner-level (`institutes.limit`) and owned-institute resource usage against limits. Branch, employee and student usage count active records; student usage counts distinct profile rows, not enrollments.
  - Institute-scoped (`/v1/institutes/:instituteId`, `requireInstituteAuth` + `requireInstituteContext`):
    - `GET /v1/institutes/:instituteId/entitlements` — resolves via institute primary owner without exposing owner pricing, payment reference, or unrelated institutes. Members retain feature/limit visibility; `usage` is an empty array unless they have usage authority. The authenticated snapshot RPC likewise redacts its usage object.
    - `GET /v1/institutes/:instituteId/usage` — current institute-level resource usage against applicable limits; branches, employees and students count active records, with students counted once per profile regardless of enrollment count. Usage remains visible above the effective limit. Requires any of `institute.read`, `institute.update`, `branches.manage`, `members.manage`, `employees.manage`, or `roles.manage` (primary owners qualify).
  - Platform Admin (`/v1/platform/subscriptions` & `/v1/platform/owners/:ownerAuthId`, `requirePlatformAuth` + `subscriptions.read` / `subscriptions.manage`):
    - `GET /v1/platform/subscriptions`, `GET /v1/platform/subscriptions/:subscriptionId`
    - `GET /v1/platform/owners/:ownerAuthId/subscription`, `GET /v1/platform/owners/:ownerAuthId/subscriptions`
    - `POST /v1/platform/subscriptions` (payment-confirmed activation)
    - `POST /v1/platform/subscriptions/:subscriptionId/renew` (payment-confirmed renewal; early renewal extends from current expiry)
    - `POST /v1/platform/subscriptions/:subscriptionId/cancel`
    - `POST /v1/platform/subscriptions/lifecycle/sync`
    - `GET /v1/platform/subscriptions/:subscriptionId/overrides`, `PUT /v1/platform/subscriptions/:subscriptionId/overrides/:featureId`, `DELETE /v1/platform/subscriptions/:subscriptionId/overrides/:featureId`
- Auth/authorization:
  - Zero client-controlled subscription activation; `POST /v1/subscriptions/*` write routes do not exist and `authenticated` has zero write grants on subscription tables.
  - Institute access resolves through `institutes.owner_member_id -> institute_members.auth_id`, never the logged-in member's personal subscription.
  - Non-owner members cannot view owner commercial terms (`agreed_price`, `subscription_code`) or unrelated owned institutes.
- Data:
  - Tables `platform_subscriptions` and `platform_subscription_overrides` (`owner_auth_id -> institute_auth.id`); column `entitlement_scope` on `platform_features`.
  - Concurrency: `FOR UPDATE` row locks on `institute_auth` (`institutes.limit`) and `institutes` (`branches.limit`, `employees.limit`).

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration creates `platform_subscriptions`, `platform_subscription_overrides`, `entitlement_scope`, exclusion/unique constraints, triggers, RLS, and seeds without mutating existing plan versions | Rolled-back `psql` checks + applied `20261203163000` & `20261203170000` to `ghgspbdhbwkqrkcagtvo` | Verified |
| AC-02 | Owner subscription lifecycle (payment-confirmed activation, zero-trial/zero-grace, early renewal extending expiry, expiry restriction without data deletion, cancellation, overrides) works atomically | `tests/platform-subscriptions.unit.test.ts`, `tests/platform-subscriptions.integration.test.ts` | Verified |
| AC-03 | `requireActiveSubscription`, `requireFeatureEntitlement`, and `POST /v1/institutes` resolve via primary owner (never member personal subscription), block unsubscribed/expired ops, allow first institute setup/dashboard, and prevent concurrent quota bypasses | `tests/platform-subscriptions.unit.test.ts`, `tests/platform-subscriptions.integration.test.ts` | Verified |
| AC-04 | Owner, institute, and platform admin APIs enforce strict isolation and hide unauthorized commercial/private data | `tests/platform-subscriptions.unit.test.ts`, `tests/platform-subscriptions.integration.test.ts` | Verified |
| AC-05 | `typecheck`, `lint`, `build`, and full `vitest` suite pass | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (`11/11` files, `43/43` tests pass) | Verified |

## Plan / checkpoints
- [x] Reconcile `DEC-2026-011`, `07-platform.md`, `domains/platform.md`, `domains/foundation.md`, and author this feature spec
- [x] Author, test (rolled-back), and apply `20261203163000_platform_subscriptions_and_entitlements.sql` & `20261203170000_subscription_rpc_isolation.sql` + regenerate `src/types/supabase.ts`
- [x] Update `src/modules/platform/plans/` for `entitlement_scope`
- [x] Implement `src/modules/platform/subscriptions/`, integrate `requireActiveSubscription` + `src/modules/institutes/`, and mount in `src/app.ts`
- [x] Write unit + live Supabase integration tests (including concurrency & member-vs-owner isolation) and verify all checks
- [x] Update `docs/STATE.md`, `docs/CHANGELOG.md`, and mark this feature spec Complete
