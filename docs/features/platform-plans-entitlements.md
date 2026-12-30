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

## SUB-BE-02 — Approved annual commercial catalog

- **Status:** Implemented and locally verified on `feat/sub-be-02-commercial-plan-catalog`
- **Migration:** `supabase/migrations/20261230100000_sub_be_02_yearly_commercial_plan_catalog.sql` (catalog data only; no schema changes)
- Provisioned `starter`, `growth`, and `professional` as active plans with published annual v1 terms at INR 14,999.00, 29,999.00, and 59,999.00. Their plan sort orders are 10, 20, and 30. The catalog migration is idempotent, preserves prior published version terms, fails on archived plan identity or a conflicting future annual version, and attributes new versions to the existing platform super-admin account.
- Each paid plan has 22 configured existing entitlements: `institutes.limit`; `branches.limit`; `students.limit`; `employees.limit`; `academic.enabled`; `fees.enabled`; `student_portal.enabled`; `website.enabled`; `website.custom_domain`; all channel enabled, managed-provider and institute-provider gates; monthly email/SMS/WhatsApp allowance keys; and `communication.prepaid_credits.enabled`. Email allowances are 500/1,000/2,000; SMS and WhatsApp included allowances are zero.
- The migration did not change the independent `trial` plan, its 14-day published version, nine entitlements, existing claims or customer subscription references. The existing regression suite creates separate local trial fixtures for new test owners. SUB-BE-03 owns the approved 30-day trial work.
- Public `/v1/plans` and `/v1/plans/:planCode` now allow only `trial`, `starter`, `growth`, and `professional`, and include only published, effective annual versions. Other active or historical plan identities remain platform-admin accessible but are withheld publicly. Public requests filtered to monthly return an empty list; internal platform administration retains monthly version support. Commercial paid plans are ordered Starter, Growth, Professional. The additive `price_includes_gst: false` response field documents that GST is excluded from the stored price.
- No new quota keys or enforcement were added. Staff accounts, professors, roles, sessions, courses, subjects, batches, classrooms, enquiries, enrollments, assignments, examinations, template/sender counts and storage remain pending definitions/enforcement from SUB-BE-01. Provider entitlement presence does not certify live provider readiness. Catalog publication makes offerings discoverable; checkout, payment processing, SaaS invoices and complete quota enforcement remain unavailable.
- **Verification:** Local migration applied without reset and replayed once directly to check idempotence. Published catalog and trial preservation verified with read-only SQL. `platform-plans` unit/integration and `platform-subscriptions` unit/integration suites: 13/13 tests pass. `typecheck`, lint and build pass. No remote migration or subscription/customer data update was performed.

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
