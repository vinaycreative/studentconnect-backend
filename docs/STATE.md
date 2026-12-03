# Project State

## Current Phase

Platform Commercial Catalog & Administration Foundation implementation.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions (`DEC-2026-001` through `DEC-2026-010`).
- Agent instructions and development workflow.
- Backend repository cleanup.
- Institute Foundation SQL migrations implemented, applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`), and verified (12 tables, constraints, triggers, grants, RLS, and advisors).
- Typed Supabase database configuration (`src/config/db.ts`, `src/config/env.ts`) and regenerated types (`src/types/supabase.ts`).
- Institute Authentication module (`src/modules/auth/institute/`) and reusable `requireInstituteAuth` middleware (`src/middleware/institute-auth.middleware.ts`) integrated with activation-first onboarding (`DEC-2026-005`, `DEC-2026-006`, `DEC-2026-008`).
- Adjusted Public Registration, Email Activation, Prefilled Setup & Additional Institute Onboarding (`src/modules/institutes/`), `requireActiveSubscription` (`src/middleware/subscription.middleware.ts`), and `supabase/migrations/20261201114544_institute_onboarding_rpc.sql` applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified end-to-end (`DEC-2026-008`).
- Platform Admin Authentication and RBAC (`supabase/migrations/20261203150500_platform_auth_and_rbac.sql`, `src/modules/auth/platform/`, `src/middleware/platform-auth.middleware.ts`, `src/middleware/platform-rbac.middleware.ts`, `src/utils/totp.ts`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-009`).
- Subscription Plans, Features and Entitlements (`supabase/migrations/20261203153500_platform_plans_and_entitlements.sql`, `src/modules/platform/plans/`, `/v1/platform/plans`, `/v1/platform/features`, `/v1/plans`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified, with Multiple Institute Ownership reconciled (`DEC-2026-010`).

## Implementation Status

- Existing backend checks pass (`npm run typecheck`, `npm run lint`, `npm run build`, and `9/9` test files / `36/36` tests passing against live Supabase, plus rolled-back PostgreSQL constraint/trigger verification).
- Institute Foundation & Onboarding schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261201103634`–`20261201114544`) with 6 seeded Foundation `institute_permissions`.
- Platform Auth, RBAC, Plans & Entitlements schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261203150500`, `20261203153500`) with 10 platform tables, protected system-role/immutability triggers, 5 predefined `platform_roles`, 3 `platform_permissions` (`platform.auth.manage`, `platform.roles.manage`, `plans.manage`), 9 seeded baseline capability keys in `platform_features` (without hardcoded commercial plans/prices/limits), seeded pending `super_admin` account, and `private.*` RLS helpers.
- Platform Auth & RBAC endpoints active at `/v1/auth/platform/*` and `/v1/platform/rbac/*`; Platform Plans & Feature catalog endpoints active at `/v1/platform/plans/*`, `/v1/platform/features/*`, and public `/v1/plans/*`.
- Institute Authentication & Onboarding endpoints active at `/v1/auth/institute/*` and `/v1/institutes/*`, strictly isolated from platform authentication boundaries.

## Current Task

Implement Customer Subscriptions & Entitlement Enforcement (`platform_subscriptions`, `platform_subscription_overrides`, `07-platform.md` Part B) or Institute RBAC, Branch, and Member management endpoints (`01-foundation.md`).

## Pending

- Domain-wide roles/permissions catalog expansion and Institute RBAC/branch/member management endpoints.
- Customer Subscriptions & Entitlement Enforcement (`platform_subscriptions`, `platform_subscription_overrides`), SaaS billing, customer management, and support modules (`07-platform.md` Parts B–F).
- Subsequent domain schemas (`02-academic-structure.md`, etc.).
- External email/SMS provider integration for activation/verification delivery and platform account invitation/recovery.
- Development execution planning in Linear.

## Next Action

Resolve commercial lifecycle policies (trial, grace period, proration/transitions) and implement `platform_subscriptions` + `platform_subscription_overrides`, or implement Institute RBAC, Branch, and Member management endpoints (`01-foundation.md`).

## Blockers

- Customer subscription activation & SaaS billing require finalizing trial/grace/proration/payment-provider commercial policies (`07-platform.md`).
- Remote database migrations continue to require explicit approval before execution.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
