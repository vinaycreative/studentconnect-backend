# Project State

## Current Phase

Milestone 03 — Academic Operations.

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

BE-07 Academic Backend Stabilization & Regression Fixes is integrated into `dev` at merge commit `2c58988`:

- The approved BE-05 rules remain recorded in `DEC-2026-033`. Forward migration `20261216200011` is applied to the existing local Supabase stack without reset. It fixes attendance list/history projections and permits valid transfer/completion date boundaries while keeping finalized attendance attached to its original assignment.
- Replaced the platform plan catalog's expanding `.in()` queries with a nested relational query. Large-catalog regression passes with the existing 394-plan active catalog plus 160 isolated active fixtures; test cleanup archives only its own fixtures.
- Added authenticated attendance API regression coverage for populated/empty/filter/paginated session and history reads, roster, individual/bulk marks, atomic rollback, concurrent updates, finalization, correction/reopen, reports, tenant isolation, lifecycle boundaries and preservation. Reception records remain independent.
- Regenerated `src/types/supabase.ts` from the applied local schema. BE-06 reported 177 tests (176 passed plus the platform-plan failure). During BE-07, three BE-05 smoke tests were initially consolidated into one comprehensive workflow while one catalog test was added, producing the 176-test total. All three smoke tests are now retained alongside the workflow. Final full suite: 54 test files / 179 tests passed, with no coverage removed. Typecheck, lint, production build, local migration application, database lint without errors, and clean full-chain replay on a separate disposable Supabase stack also passed. Existing database-lint warnings remain in unrelated legacy routines and the BE-01 lecture routine; the two BE-05 SQL errors are gone.
- The platform catalog change remains a separate commit `e31bd19`; attendance/docs/types stabilization is commit `a686974`. Feature branch `codex/be-07-academic-backend-stabilization` and the merge to `dev` were pushed. Final verification on `dev` passed: 54 files / 179 tests, typecheck, lint, build, local migration status and database lint without errors. No local reset or remote database operation was performed.

BE-04 Institute Attendance & Reception Check-in (Milestone 03) is integrated into `dev` at `92b061c`:

- BE-03 Student ID Card Management (STU-39) is integrated into `dev` at `726373b`; BE-04 reuses its approved card resolver. The feature specification now reflects integration status.
- BE-04 defaults are approved in `DEC-2026-032`. The visit/event schema and APIs are implemented on the BE-04 branch; migrations `20261216200007`–`20261216200009` are applied to the existing local stack without reset.
- Focused tests (2 files / 4 tests), typecheck, lint and build pass. The full suite has 170 passing tests and one unrelated existing platform-plans integration failure (`GET /v1/plans` returns 500 with `URI too long`).
- The feature branch was committed and pushed; `dev` received a fast-forward merge. No remote database operation or reset was performed. Reception visits remain separate from academic attendance and do not imply absence.

Previous completed task: BE-03 Student ID Card Management (STU-39), merged into `dev` at `726373b`:

- Approved card decisions are recorded in `DEC-2026-031`. One tenant-owned `student_id_cards` table supports institute-wide, generated/external identifiers, single-active-card lifecycle, replacement, revocation and scan resolution. Bulk issue is atomic and capped at 100; archival revokes active cards.
- Migration `20261216200006` is applied locally without reset. Focused tests (2 files / 4 tests), typecheck, lint and build passed. The full suite had 166 passing tests and one unrelated existing platform-plans failure (`GET /v1/plans` returned 500). No remote database migration or deployment was performed.

Previous completed task: BE-02 (STU-38) — Academic Holidays APIs is integrated into `dev` at `9a7dee8` (documentation follow-up `c0d4693`; feature commit `6c0e7cd`):

- Reuses the existing `academic_holidays` table; no duplicate schema or module was introduced. Implements institute-wide and branch-specific CRUD, transactional RPC writes, existing timetable RBAC reuse, branch isolation, strict date validation, overlapping holidays, and hard deletion. Creation and reassignment reject inactive branches at both API and database transaction layers; editing an existing holiday without reassignment remains allowed after branch deactivation.
- Preserves the approved BE-01 behavior: holiday changes do not modify generated lectures or attendance; on-demand generation consults current holiday rows. `DELETE` removes only holiday configuration.
- Focused BE-02 tests passed (2 files / 5 tests); typecheck, lint and build pass. Migrations `20261216200004` (authenticated transactional holiday RPC) and `20261216200005` (inactive-branch enforcement) are applied locally and registered in order. No remote database operation or local database reset was performed.
- See `features/academic-holidays.md` and `DEC-2026-030`.

BE-01 (STU-37) — Timetable & Lecture Management APIs is merged into `dev` at `6b6ce32`; feature branch: `codex/stu-37-timetable-lecture-management`:

- Added `academic_timetables`, `academic_lectures`, and `academic_holidays` from the approved logical schema, with tenant-aware foreign keys, RLS, permissions, and RPC-backed writes. Added `/v1/institutes/:instituteId/timetables` and `/lectures` endpoints for recurring schedules, idempotent 30-day generation, one-off lectures, rescheduling, substitutions, cancellation, start, completion, and lifecycle operations.
- Scheduling RPCs serialize changes per institute and reject recurring/occurrence conflicts; generation respects effective dates, institute timezone, and applicable holiday rows. Timetable updates reconcile untouched future generated occurrences while preserving completed, in-progress, cancelled, manual, and rescheduled lectures.
- Local migrations `20261216200001` and `20261216200002` remain applied on the existing local stack. All three migrations, including `20261216200003` for approved DST/timezone identity behavior, cleanly replayed on a separate disposable Supabase stack; the existing development database was not reset. No remote migration or deployment was performed. Focused unit and local Supabase integration tests cover generation retries, concurrent conflicting timetable writes, conflict rejection, reconciliation, substitutions, cancellation, and cross-tenant reads.
- Verification on `dev`: typecheck, lint, build, clean isolated migration replay, DST SQL checks, and 12 focused BE-01 tests pass. The prior broad suite had one failure in unchanged `tests/platform-plans.integration.test.ts` (`GET /v1/plans` returns 500, URI too long); this was not reproduced on a clean pre-BE-01 baseline. The other 45 test files / 157 tests had passed when that file was excluded. Database lint exits successfully with existing warnings.
- See `features/timetable-lecture-management.md`. DST and timezone-change policies are approved under `DEC-2026-029`. Clean migration replay and focused tests passed on a separate disposable Supabase stack; the primary local database is untouched.

## Pending

- Hosted Supabase advisor recheck and deployment of the BE-06/BE-07 migrations require a separate approved remote operation. Local migration replay and finance transaction checks pass; no remote database operation was performed.
- Remaining Academic Operations milestones (attendance, materials, assignments, examinations, and reporting) and the broader permission catalog.
- SaaS billing (invoices, payments, allocations, refunds), customer management notes, support, and broader audit modules (`07-platform.md` Parts B–F), reconciled to owner-level billing (`DEC-2026-011`). Trial claim auditing is implemented; student finance BE-01–BE-07 remains separate from SaaS billing.
- Unresolved subscription transition edge cases requiring commercial approval: immediate mid-cycle upgrades/proration, ownership transfer quota validation, institute deactivation cooldowns, and downgrade over-quota operational restriction policy.
- Remaining Student Lifecycle workflows, Website (`06-website.md`), and shared institute audit-log implementation.
- External email/SMS provider integration for activation/verification/invitation delivery and platform account invitation/recovery.
- Development execution planning in Linear.
- Student profile duplicate policy, shared file provider/retention policy and asynchronous import/export job execution remain future decisions outside BE-02.

## Next Action

Proceed with the next approved Academic Operations milestone when separately scoped. Hosted advisor review, remote migration application, or deployment must be handled as a separate explicitly approved operation. Student authentication remains a separate future slice.

## Blockers

- Immediate mid-cycle upgrades/proration, ownership transfer quota rules, downgrade over-quota policies, and SaaS payment provider / taxation policies remain pending commercial decisions (`07-platform.md` §32).
- Remote database migrations continue to require explicit approval before execution.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
