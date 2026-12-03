# Project State

## Current Phase

Institute Foundation implementation.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions (`DEC-2026-001` through `DEC-2026-008`).
- Agent instructions and development workflow.
- Backend repository cleanup.
- Institute Foundation SQL migrations implemented, applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`), and verified (12 tables, constraints, triggers, grants, RLS, and advisors).
- Typed Supabase database configuration (`src/config/db.ts`, `src/config/env.ts`) and generated types (`src/types/supabase.ts`).
- Institute Authentication module (`src/modules/auth/institute/`) and reusable `requireInstituteAuth` middleware (`src/middleware/institute-auth.middleware.ts`) integrated with activation-first onboarding (`DEC-2026-005`, `DEC-2026-006`, `DEC-2026-008`).
- Adjusted Public Registration, Email Activation, Prefilled Setup & Additional Institute Onboarding (`src/modules/institutes/`), `requireActiveSubscription` (`src/middleware/subscription.middleware.ts`), and `supabase/migrations/20261201114544_institute_onboarding_rpc.sql` applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified end-to-end (`DEC-2026-008`).

## Implementation Status

- Existing backend boilerplate retained (`npm run typecheck`, `lint`, `build`, and `5/5` test files / `24/24` tests passing against live Supabase).
- Institute Foundation & Onboarding schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261201103634`–`20261201114544`) with 6 seeded Foundation `institute_permissions` and updated `src/types/supabase.ts`.
- Institute Authentication & Workspace Switching endpoints active at `/v1/auth/institute/*` (`verify` restricted to active accounts, `resend-verification`, `login`, `switch`, `refresh` with optional `institute_id` scope, `logout`, `me`, `sessions`, `change-password`; standalone `/register` disabled).
- Institute Context & Tenant Isolation verified across `requireInstituteContext` (`src/middleware/institute-context.middleware.ts`), Supabase RLS (`private.user_institute_ids()`, `private.is_institute_owner()`, `private.has_institute_permission()`), cross-institute isolation, and per-institute membership revocation isolation.
- Institute Onboarding & Workspace endpoints active and verified at `/v1/institutes/*` (`POST /register`, `POST /activate`, `POST /resend-activation`, `GET /onboarding/status`, `POST /:instituteId/setup` guarded by `requireInstituteContext`, `POST /` entitlement-gated, `GET /`, `GET /:instituteId`).

## Current Task

Implement next Foundation RBAC / Branch / Member management endpoints or Platform subscription plans (`07-platform.md` Part B).

## Pending

- Domain-wide roles/permissions catalog expansion and RBAC/branch/member management endpoints.
- Subsequent domain schemas (`02-academic-structure.md`, core `07-platform.md` entities including commercial plans and `platform_subscriptions`).
- External email/SMS provider integration for activation/verification delivery.
- Development execution planning in Linear.

## Next Action

Define commercial subscription plan & entitlement schema (`07-platform.md` Part B) or implement Institute RBAC, Branch, and Member management endpoints (`01-foundation.md`).

## Blockers

- Downstream RBAC and platform billing modules require resolving domain permission catalog keys and commercial subscription/plan policies (`07-platform.md`).
- Remote database migrations continue to require explicit approval before execution.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
