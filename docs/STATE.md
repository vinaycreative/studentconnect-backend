# Project State

## Current Phase

Milestone 06 — COM-BE-16 communication pricing and entitlement foundation is complete locally on `feat/com-be-16-pricing-entitlements`; COM-BE-17 allowance usage and credit accounting is in progress on `feat/com-be-17-usage-allowances-credits`. Real external dispatch remains disabled.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions (`DEC-2026-001` through `DEC-2026-018`).
- Agent instructions and development workflow.
- Backend repository cleanup.
- Institute Foundation SQL migrations implemented, applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`), and verified (13 tables including `institute_member_invitations`, constraints, triggers, grants, RLS, and advisors).
- Typed Supabase database configuration (`src/config/db.ts`, `src/config/env.ts`) and regenerated types (`src/types/supabase.ts`).
- Institute Authentication module (`src/modules/auth/institute/`) and reusable `requireInstituteAuth` middleware (`src/middleware/institute-auth.middleware.ts`) integrated with activation-first onboarding (`DEC-2026-005`, `DEC-2026-006`, `DEC-2026-008`).
- Adjusted Public Registration, Email Activation, Prefilled Setup & Additional Institute Onboarding (`src/modules/institutes/`), `requireActiveSubscription` (`src/middleware/subscription.middleware.ts`), and `supabase/migrations/20261201114544_institute_onboarding_rpc.sql` applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified end-to-end (`DEC-2026-008`).
- Platform Admin Authentication and RBAC (`supabase/migrations/20261203150500_platform_auth_and_rbac.sql`, `src/modules/auth/platform/`, `src/middleware/platform-auth.middleware.ts`, `src/middleware/platform-rbac.middleware.ts`, `src/utils/totp.ts`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-009`).
- Subscription Plans, Features and Entitlements (`supabase/migrations/20261203153500_platform_plans_and_entitlements.sql`, `src/modules/platform/plans/`, `/v1/platform/plans`, `/v1/platform/features`, `/v1/plans`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-010`).
- Owner-Level Subscription Management and Entitlement Enforcement (`supabase/migrations/20261203163000_platform_subscriptions_and_entitlements.sql`, `supabase/migrations/20261203170000_subscription_rpc_isolation.sql`, `src/modules/platform/subscriptions/`, `requireActiveSubscription` & `requireFeatureEntitlement`, `/v1/subscriptions/*`, `/v1/institutes/:instituteId/entitlements`, `/v1/institutes/:instituteId/usage`, `/v1/platform/subscriptions/*`, `/v1/platform/owners/*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-011`).
- Institute RBAC and Branch Authorization (`supabase/migrations/20261203180000_institute_rbac_and_branch_auth.sql`, `src/modules/institutes/rbac/`, `src/middleware/institute-rbac.middleware.ts`, `src/middleware/branch-access.middleware.ts`, `src/middleware/institute-authorization.middleware.ts`, `/v1/institutes/:instituteId/permissions`, `/v1/institutes/:instituteId/roles*`, `/v1/institutes/:instituteId/me/authorization`, `/v1/institutes/:instituteId/members/:memberId/roles*`, `/v1/institutes/:instituteId/members/:memberId/permissions`, `/v1/institutes/:instituteId/members/:memberId/branches`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-012`).
- Institute and Branch Management (`supabase/migrations/20261203193000_institute_and_branch_management.sql`, `src/modules/institutes/`, `src/modules/institutes/branches/`, `PATCH /v1/institutes/:instituteId`, `/v1/institutes/:instituteId/branches*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-013`).
- Institute Member Management and Invitations (`supabase/migrations/20261203230000_institute_member_management_and_invitations.sql`, `src/modules/institutes/members/`, `/v1/institutes/:instituteId/members*`, `/v1/institutes/:instituteId/invitations*`, `/v1/institutes/invitations/*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-014`).
- Institute Employee and Professor Management (`supabase/migrations/20261203235000_institute_employees_and_professors.sql`, `src/modules/institutes/employees/`, `src/modules/institutes/professors/`, `/v1/institutes/:instituteId/employees*`, `/v1/institutes/:instituteId/professors*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-015`).
- Academic Sessions, Courses and Subjects (`supabase/migrations/20261204001000_academic_sessions_courses_subjects.sql`, `src/modules/academic/sessions/`, `src/modules/academic/courses/`, `src/modules/academic/subjects/`, `/v1/institutes/:instituteId/academic-sessions*`, `/v1/institutes/:instituteId/courses*`, `/v1/institutes/:instituteId/subjects*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-016`).
- Academic Batches and Institute Classrooms (`supabase/migrations/20261204090000_academic_batches_and_classrooms.sql`, `supabase/migrations/20261204091500_grant_batch_classroom_rls_helper.sql`, `src/modules/academic/batches/`, `src/modules/academic/classrooms/`, `/v1/institutes/:instituteId/batches*`, `/v1/institutes/:instituteId/classrooms*`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-017`).
- Professor Academic Assignments (`supabase/migrations/20261204100000_professor_academic_assignments.sql`, `src/modules/academic/professor-assignments/`, `/v1/institutes/:instituteId/professor-subjects`, `/v1/institutes/:instituteId/professors/:professorId/subjects*`, `/v1/institutes/:instituteId/professor-assignments*`, `/v1/institutes/:instituteId/professors/:professorId/assignments`, `/v1/institutes/:instituteId/batches/:batchId/professors`) applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`) and verified (`DEC-2026-018`).

## Implementation Status

- Local Supabase is the default development and test target. Docker 29.10.1 and Supabase CLI 2.122.0 verified; all migrations replayed successfully using `supabase db reset --local`. Full local suite: 26 files / 95 tests passed in 26.21 seconds versus supplied remote benchmark 1088.99 seconds (41.5x faster, 97.6% less time). Typecheck, lint and build pass. Remote configuration preserved and no remote operations performed for this setup. See `LOCAL_DEVELOPMENT.md`.
- Latest closure verification (2026-12-04): clean local migration replay and seed, typecheck/lint/build, 26/26 test files and 102/102 tests passed without skips in 28.37 seconds, including milestone E2E. Seeded frontend account smoke and database catalog regressions pass. New migrations `20261204140000` and `20261204150000` are verified locally only; no remote database operations were performed.
- Latest Milestone 02 verification (2026-12-11): clean local migration replay through `20261211170000`, seed, database catalog regression, 38/38 test files and 134/134 tests, typecheck, lint and build passed. No remote database operations were performed.
- Institute Foundation, Onboarding, RBAC, Branch Management, Member Management & Invitations, and Employee & Professor Management schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261201103634`–`20261201114544`, `20261203180000`, `20261203193000`, `20261203230000`, `20261203235000`) plus complete 9-table Academic Structure (`20261204001000`, `20261204090000`, `20261204091500`, `20261204100000`: `academic_sessions`, `academic_courses`, `academic_course_branches`, `academic_subjects`, `academic_course_subjects`, `academic_batches`, `institute_classrooms`, `academic_professor_subjects`, `academic_professor_batch_assignments`) with 24 `institute_permissions` (`institute.read`, `institute.update`, `branches.read`, `branches.manage`, `members.read`, `members.manage`, `members.invite`, `employees.read`, `employees.manage`, `professors.read`, `professors.manage`, `roles.manage`, `academic.sessions.read`, `academic.sessions.manage`, `academic.courses.read`, `academic.courses.manage`, `academic.subjects.read`, `academic.subjects.manage`, `academic.batches.read`, `academic.batches.manage`, `academic.classrooms.read`, `academic.classrooms.manage`, `academic.professor_assignments.read`, `academic.professor_assignments.manage`), 5 predefined `institute_roles` (`administrator` with full catalog permissions; `receptionist`, `accountant`, `counselor`, `professor` with read-only `institute.read`, `branches.read`, `academic.sessions.read`, `academic.courses.read`, `academic.subjects.read`, `academic.batches.read`, `academic.classrooms.read`, and `academic.professor_assignments.read`), `institute_member_invitations` persistence, system-role & lifecycle protection triggers, branch-scoped RLS policies, `private.*` authorization/capacity/scheduling helpers, and `authenticated`-only + `service_role`-only `SECURITY DEFINER` RPCs.
- Platform Auth, RBAC, Plans, Features & Owner Subscriptions schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261203150500`, `20261203153500`, `20261203163000`, `20261203170000`) with 12 platform tables, `entitlement_scope` (`owner` | `institute`) on `platform_features`, `btree_gist` non-overlapping period exclusion and partial unique active-subscription constraints on `platform_subscriptions`, protected system-role/immutability/quota triggers, 5 predefined `platform_roles`, 5 `platform_permissions` (`platform.auth.manage`, `platform.roles.manage`, `plans.manage`, `subscriptions.read`, `subscriptions.manage`), 9 seeded baseline capability keys in `platform_features`, and `private.*` RLS helpers.
- Owner-level subscription endpoints active at `/v1/subscriptions/*`, institute capability/usage endpoints at `/v1/institutes/:instituteId/entitlements` and `/v1/institutes/:instituteId/usage`, and Platform Admin subscription & owner endpoints active at `/v1/platform/subscriptions/*` and `/v1/platform/owners/*`.
- One-time trial enforcement is implemented locally via `platform_subscription_trial_claims` and service-only `service_claim_owner_trial`; successful institute email activation now creates the owner-level 14-day trial exactly once, with immutable claim history and database locking/uniqueness protection (`DEC-2026-019`).
- Institute Authentication, Onboarding, Profile/Branding/Settings Management, Branch Lifecycle Management, Member Management & CRM Invitations, Employee & Professor Management, RBAC & Branch Authorization, and complete Academic Structure (Sessions/Courses/Subjects/Batches/Classrooms/Professor Assignments) endpoints active at `/v1/auth/institute/*` and `/v1/institutes/*`, strictly isolated from platform authentication boundaries, with `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription`, `requireFeatureEntitlement`, `requireInstitutePermission`, `requireAnyInstitutePermission`, `requireBranchAccess`, `requireInstituteAuthorization`, and atomic `FOR UPDATE` limit enforcement resolved through the institute primary owner.

## Current Task

COM-BE-17 is in progress on `feat/com-be-17-usage-allowances-credits`, based on `features/notification-module`. Usage-period, immutable ledger, delivery reservation metadata, service-only accounting RPCs and read APIs are implemented locally. Migrations `20261227090000`–`20261227090004` were applied without a reset. Local IANA month-boundary and service-role access integration tests pass. Cost estimates read allowance and credit state without creating reservations. Explicit Meta `billable` evidence can settle/release a linked reservation; incomplete evidence remains held. Real dispatch and payment processing remain disabled.

Remaining before completion: connect atomic reservations to generated deliveries, add full transaction/rollback/concurrency and local authorized workflow verification, synchronize the generated database types without disturbing existing nullability contracts, run the complete applicable suite, and finish documentation/state review. Provider billing semantics for Resend/MSG91, mid-month subscription/timezone transitions and settlement above estimates remain policy blockers and fail closed. See `features/com-be-17-usage-allowances-credits.md` and `api/communication-accounting.md`.

## Pending

- Hosted Supabase advisor recheck and deployment of Milestone 02/03 migrations (including `20261216200033`) require a separate approved remote operation. Local migration replay and verification pass; no remote database operation was performed.
- SaaS billing (invoices, payments, allocations, refunds), customer management notes, support, and broader audit modules (`07-platform.md` Parts B–F), reconciled to owner-level billing (`DEC-2026-011`). Trial claim auditing is implemented; student finance BE-01–BE-07 remains separate from SaaS billing.
- Unresolved subscription transition edge cases requiring commercial approval: immediate mid-cycle upgrades/proration, ownership transfer quota validation, institute deactivation cooldowns, and downgrade over-quota operational restriction policy.
- Remaining Student Lifecycle workflows, Student Portal modules beyond SP-BE-18, CRM Website Management Frontend phase, and shared institute audit-log implementation.
- Remaining M06 implementation includes completion of COM-BE-17, domain reminder/event producers (COM-BE-19–22), Student Portal announcement endpoints (COM-BE-24), and production credential-key operations, `COMMUNICATION_CONSENT_KEY` provisioning, Resend domain DNS verification, DLT PE/sender/template approvals, Razorpay production setup and commercial/compliance/retention policies that gate affected live operations; see DEC-2026-060.
- Development execution planning in Linear.
- Student profile duplicate policy, shared file provider/retention policy and asynchronous import/export job execution remain future decisions outside BE-02.

## Next Action

Wire the COM-BE-17 locked reservation RPC into delivery generation and complete database concurrency/rollback verification. Keep real external dispatch disabled.

## Blockers

- Immediate mid-cycle upgrades/proration, ownership transfer quota rules, downgrade over-quota policies, and SaaS payment provider / taxation policies remain pending commercial decisions (`07-platform.md` §32).
- Remote database migrations continue to require explicit approval before execution.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.

## M05-ENV-01 update

Environment-aware website URL configuration is implemented on `feat/websites`: local `.localhost` defaults, production HTTPS validation, and backend-authoritative default/effective URL response fields. Backend typecheck, lint, and build pass. Local Supabase was not reset. See `docs/features/m05-env-01-environment-aware-website-configuration.md`.
