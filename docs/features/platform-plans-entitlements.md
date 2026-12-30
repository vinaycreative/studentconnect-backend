# Feature: platform-plans-entitlements

> **Policy authority:** This is the historical catalog implementation record for DEC-2026-010. Customer-facing monthly offerings and old catalog policy are superseded by [SUB-BE-01](sub-be-01-approved-subscription-specification.md) and DEC-2026-074. The versioned database catalog and monthly interval representation remain reusable internal architecture.

- **Status:** Complete
- **Branch:** feat/platform-plans-entitlements
- **Owner/session:** Task 06 — Subscription Plans, Features and Entitlements

## Goal & scope
- Outcome: Implement the commercial catalog schema (`platform_plans`, `platform_plan_versions`, `platform_features`, `platform_plan_entitlements`), immutable published version enforcement, Platform Admin management APIs, public published-plan retrieval APIs, and the architectural reconciliation for Multiple Institute Ownership (`DEC-2026-010`).
- In scope:
  - Migration `supabase/migrations/20261203153500_platform_plans_and_entitlements.sql`:
    - 4 tables (`platform_plans`, `platform_plan_versions`, `platform_features`, `platform_plan_entitlements`) matching `07-platform.md` §§8–11.
    - Immutability and consistency triggers (published/retired versions and their entitlements cannot be modified; boolean features enforce `limit_value IS NULL`; limit features require measurement units; `feature_type` and `key` cannot mutate).
    - Seeds `plans.manage` into `platform_permissions` (granted to `super_admin`) and seeds stable capability keys in `platform_features` (`institutes.limit`, `branches.limit`, `students.limit`, `employees.limit`, `academic.enabled`, `fees.enabled`, `student_portal.enabled`, `website.enabled`, `website.custom_domain`) with zero hardcoded plans, prices, or limits.
    - RLS enabled on all 4 tables with zero `anon` privileges and `private.has_platform_permission('plans.manage')` write policies.
  - Platform Admin APIs (`requirePlatformAuth` + `requirePlatformPermission('plans.manage')`):
    - `/v1/platform/plans`: list, create, retrieve with version history & entitlements, update plan metadata/status, create draft version, update draft version, configure draft version entitlements, publish version, retire/archive version.
    - `/v1/platform/features`: list, create, update feature metadata/status.
  - Public Plan Retrieval APIs (`/v1/plans`):
    - `GET /v1/plans` and `GET /v1/plans/:planCode`: return only `active` plans having currently effective (`effective_from <= now()`) `published` versions (latest effective published version per billing interval) and their configured entitlements, without exposing `draft`, `retired`, `inactive`, `archived`, or internal `created_by` metadata.
- Out of scope:
  - Subscription purchases, `platform_subscriptions`, `platform_subscription_overrides`, SaaS billing/invoices/payments/refunds, payment gateways, and customer subscription activation.

## Contracts (only applicable entries)
- API:
  - Admin (`/v1/platform/plans` & `/v1/platform/features`): gated by `requirePlatformAuth` + `requirePlatformPermission('plans.manage')` using RLS-enforced `userDb(accessToken)`.
  - Public (`/v1/plans`): unauthenticated read-only rate-limited endpoints returning only active, published, effective offerings.
- Data:
  - `platform_plans` (`active`, `inactive`, `archived`), `platform_plan_versions` (`draft`, `published`, `retired`; `monthly`, `annual`), `platform_features` (`boolean`, `limit`; `active`, `inactive`, `archived`), `platform_plan_entitlements` (`is_enabled`, `limit_value`).
  - Atomic RPCs `public.create_platform_plan_version`, `public.set_platform_plan_version_entitlements`, and `public.publish_platform_plan_version` (`security definer`, checked with `private.current_platform_auth_id()` & `private.has_platform_permission('plans.manage')`).
- Multiple Institute Ownership Reconciliation (`DEC-2026-010`):
  - `platform_subscriptions` remains strictly `institute_id`-scoped. An owner's quota to create additional institutes (`POST /v1/institutes`) evaluates the highest effective `institutes.limit` across their owned active-subscription institutes, while each newly created additional institute starts `unsubscribed` (`business_operations_enabled: false`) until independently subscribed.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | 4 tables, constraints, immutability triggers, RLS, and seed apply cleanly | Applied `20261203153500_platform_plans_and_entitlements.sql` to `ghgspbdhbwkqrkcagtvo` + rolled-back `psql` trigger/anon checks | Verified |
| AC-02 | Admin APIs enforce `platformAuth` + `plans.manage`, manage plans/versions/features/entitlements, and preserve published immutability | `tests/platform-plans.unit.test.ts`, `tests/platform-plans.integration.test.ts` | Verified |
| AC-03 | Public `/v1/plans` exposes only active, published, effective plans & strips drafts/retired/internal metadata | `tests/platform-plans.unit.test.ts`, `tests/platform-plans.integration.test.ts` | Verified |
| AC-04 | `DEC-2026-010` reconciles Multiple Institute Ownership without breaking institute-scoped subscriptions | `docs/DECISIONS.md`, `docs/database/07-platform.md`, `src/modules/institutes/institutes.service.ts` | Verified |
| AC-05 | `typecheck`, `lint`, `build`, and full `vitest` suite pass | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (`9/9` files, `36/36` tests pass) | Verified |

## Plan / checkpoints
- [x] Author feature spec and `DEC-2026-010`
- [x] Author, verify, and apply `20261203153500_platform_plans_and_entitlements.sql` + regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/platform/plans/` (schemas, repository, service, controller, admin & public routes) and mount in `src/app.ts`
- [x] Write unit + live Supabase integration tests and verify
- [x] Update `docs/database/07-platform.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, and this feature spec
