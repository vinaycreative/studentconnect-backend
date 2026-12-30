# Architecture Decisions

## DEC-2026-033 — Lecture Attendance Lifecycle, Roster and Correction Rules

- **Date:** 2026-12-17
- **Status:** Approved to proceed by product owner
- **Decision:** Lecture attendance is separate from institute reception attendance. A session may be prepared for a scheduled lecture, but can be marked/finalized only while its lecture is in progress or completed; cancelled lectures cannot create sessions. Eligibility uses effective-dated batch assignment and enrollment start/admission date on the lecture's institute-local date, preserving historical eligibility after current enrollment status changes. Draft rosters are dynamic. Finalization requires each eligible student to have an explicit mark; missing rows are never inferred as absences. Statuses are `present`, `absent`, `late`, and `excused`; `late` counts as attended and `excused` is excluded from the percentage denominator. Percentage is `(present + late) / (present + late + absent)`, null for denominator zero; reports use finalized sessions only. Administrators and authorized academic staff manage sessions; professors are limited to effective teaching assignments. Only members with `academic.attendance.correct` may correct finalized records or reopen sessions, and both actions require a reason and immutable event history. A lecture with marks/finalization cannot be rescheduled; an unmarked draft follows the new date. Lecture cancellation cancels only a draft session and preserves its rows; finalized sessions remain finalized. Reception attendance never implies lecture attendance.
- **Reason:** Establishes auditable lecture attendance while preserving effective-dated enrollment history, preventing silent absence creation, and maintaining the independent reception-attendance domain.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/features/lecture-attendance.md`, `supabase/migrations/20261216200010_be05_lecture_attendance.sql`, `src/modules/academic/attendance/`
- **Supersedes:** None.

## DEC-2026-034 — BE-07 Attendance History and Catalog Stabilization

- **Date:** 2026-12-17
- **Status:** Approved implementation of previously approved behavior
- **Decision:** Keep finalized attendance tied to its original effective-dated batch assignment. Reject assignment batch or enrollment identity changes when finalized marks reference it, and reject date changes that exclude a finalized attendance date or mismatch its session batch. Permit valid end-date closure for a future batch transfer or enrollment completion. Repair session-list and student-history JSON projections in a forward-only migration. Replace the public plan catalog's expanding ID-list queries with one nested relational projection while preserving active-plan, published-version, effective-date, currency, interval, and entitlement visibility rules.
- **Reason:** Preserve historical roster integrity while allowing normal student lifecycle operations, remove the malformed composite-row JSON references, and eliminate the catalog's URI-length limit without changing public response contracts.
- **Affected files:** `supabase/migrations/20261216200011_be07_attendance_history_integrity.sql`, `src/modules/platform/plans/plans.repository.ts`, `src/types/supabase.ts`, `tests/academic-lecture-attendance.integration.test.ts`, `tests/platform-plans.integration.test.ts`
- **Supersedes:** None.

## DEC-2026-035 — Daily Batch Attendance Rules

- **Date:** 2026-12-17
- **Status:** Approved to proceed by product owner
- **Decision:** Implement daily batch attendance using the existing `academic_attendance_sessions`, `academic_student_attendance`, and `academic_attendance_events` tables. Enforce one session per institute, batch, and institute-local date using the existing unique index and return the existing session for duplicate creation requests. Use the selected institute-local date with effective-dated batch assignments and enrollment start/admission dates for roster eligibility. Permit authorized past-date entry, reject future dates, and do not block an explicitly requested daily session because of an academic holiday; no non-teaching-day calendar is introduced. Professors may manage daily sessions for an effective batch teaching assignment, without a lecture or subject requirement. Reuse `present`, `absent`, `late`, and `excused`; require explicit marks for all eligible students before finalization; retain the approved reasoned correction/reopen event workflow. Apply the approved percentage formula to finalized daily sessions: `(present + late) / (present + late + absent)`, with excused excluded and null for a zero denominator. Keep summaries batch-scoped; a student assigned to multiple batches has independent daily records in each and no cross-batch percentage is calculated. Daily and lecture attendance remain independent from each other and from reception visits. Daily session cancellation is not added in BE-08.
- **Reason:** Adds daily batch attendance to the existing auditable model without changing lecture lifecycle or implying attendance from reception or other academic records.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/domains/academic-operations.md`, `docs/features/daily-attendance.md`, `supabase/migrations/20261216200012_be08_daily_attendance.sql`, `src/modules/academic/attendance/`, `tests/academic-lecture-attendance.integration.test.ts`
- **Supersedes:** None.

## Approved Baseline

| ID         | Decision                                                                    |
| ---------- | --------------------------------------------------------------------------- |
| SC-ARC-001 | Modular monolith using Node.js, TypeScript and Express.                     |
| SC-ARC-002 | Separate CRM, Student Portal, Landing and internal administration surfaces. |
| SC-ARC-003 | Shared application deployments across institutes.                           |
| SC-ARC-004 | Domain-based backend modules with independent responsibilities.             |
| SC-ARC-005 | HTTP middleware belongs in `src/middleware/`.                               |
| SC-ARC-006 | Independent institute, student and platform authentication boundaries.      |
| SC-ARC-007 | Shared PostgreSQL database through Supabase.                                |
| SC-ARC-008 | Institute-level tenancy with branch-level authorization.                    |
| SC-ARC-009 | Tenant-aware foreign keys, RLS and backend authorization.                   |
| SC-ARC-010 | Independent user permissions and subscription entitlements.                 |
| SC-ARC-011 | Real database transactions for atomic business operations.                  |
| SC-ARC-012 | Centralized files, audit records, outbox events and background jobs.        |
| SC-ARC-013 | Separate student finance and SaaS subscription billing.                     |
| SC-ARC-014 | Incremental implementation without premature infrastructure complexity.     |
| SC-ARC-015 | Structural changes require explicit approval.                               |

## Authoritative Specifications

- [Product Scope](./PROJECT.md)
- [Application Architecture](./ARCHITECTURE.md)
- [Business Domains](./domains/)
- [Database Architecture](./database/README.md)
- [Database Standards](./database/STANDARDS.md)

Detailed decisions already documented in these specifications must not be duplicated here.

The approved database baseline contains 85 logical tables. Implementation remains incremental.

## Pending Decisions

- Authentication MFA, invitation and password recovery flows.
- Initial roles and permissions catalog seeding.
- Financial concurrency and idempotency.
- Object storage and file security.
- Background workers and scheduling.
- Communication providers.
- Website hosting and domain provisioning.
- SaaS commercial and billing policies.
- Deployment, monitoring, backups and retention.

Resolve applicable decisions before implementing dependent features.

Domain-specific pending decisions remain in their respective specifications.

## Decision Log

Record significant architectural changes using the following format.

### DEC-2026-001 — Supabase Client and RPC Transaction Strategy

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Use `@supabase/supabase-js` (`userClient(accessToken)` for authenticated requests and `SUPABASE_SECRET_KEY` server-side client strictly for isolated auth/platform operations) as the primary database client, and implement multi-table atomic transactions as PostgreSQL RPC functions invoked via `supabase.rpc(...)`.
- **Reason:** Preserves the Supabase client architecture while satisfying atomic multi-table transaction requirements (such as onboarding with deferred foreign keys, ownership transfer, and financial writes) inside single PostgreSQL function transactions without introducing a separate `pg` client.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/STANDARDS.md`, `docs/STATE.md`
- **Supersedes:** None.

### DEC-2026-002 — Custom Authentication with Minted Supabase-Compatible JWTs and RLS Context

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Keep custom boundary-isolated credential and session tables (`institute_auth`, `institute_auth_sessions`, and corresponding student/platform auth entities) using `argon2` password hashing, and mint short-lived Supabase-compatible JWTs on the backend (`sub = auth.id`, `role = 'authenticated'`, `app_metadata.actor_type`, and optional `app_metadata.institute_id`) so `userClient(accessToken)` and PostgreSQL RLS (`auth.uid()`, `auth.jwt()`, and `private` schema `SECURITY DEFINER` membership helpers) enforce tenant isolation.
- **Reason:** Preserves independent Institute, Student, and Platform authentication boundaries while enabling standard Supabase Data API and RLS enforcement without bypassing RLS for ordinary tenant queries.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/STANDARDS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`
- **Supersedes:** None.

### DEC-2026-003 — Application-Generated UUIDv7 Primary Keys with Database Fallback

- **Date:** 2026-12-01
- **Status:** Superseded by `DEC-2026-006`
- **Decision:** Generate UUIDv7 identifiers in backend application code when creating entity records, and use `gen_random_uuid()` as the PostgreSQL column `DEFAULT` fallback for SQL-originated inserts.
- **Reason:** Avoids coupling migrations to PostgreSQL 18 or custom database extensions while keeping application-originated entity IDs time-ordered.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/STANDARDS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`
- **Supersedes:** None.

### DEC-2026-004 — Institute Foundation Schema Defaults and Imperative Migration Workflow

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Finalize `institute_employees` statuses (`active`, `inactive`, `terminated`, `archived`) and employment types (`full_time`, `part_time`, `contract`, `temporary`), enforce the circular `institutes` ↔ `institute_members` owner relationship via a `DEFERRABLE INITIALLY DEFERRED` composite foreign key, defer `institute_permissions` catalog seeding to the RBAC feature, and author imperative SQL migrations in `supabase/migrations/` (with local Docker database execution deferred until Docker is started).
- **Reason:** Unblocks Foundation DDL implementation while keeping RBAC permission definitions and local container setup decoupled from initial schema authoring.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`
- **Supersedes:** None.

### DEC-2026-005 — Institute Authentication Token, Session, and Verification Strategy

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Mint HS256 Supabase-compatible access JWTs (`sub`, `role = 'authenticated'`, `aud = 'authenticated'`, `iss = 'studentconnect:institute-auth'`, `session_id`, `app_metadata.actor_type = 'institute'`) signed with `SUPABASE_JWT_SECRET` using Node.js `node:crypto`, with 15-minute access TTL (`900s`) and 30-day opaque SHA-256 hashed refresh sessions (`2592000s`) featuring single-use rotation, reuse revocation, and `HttpOnly` cookie + JSON transport. Implement identifier verification (`01-foundation.md` §1) without extra schema tables using HKDF domain-separated HMAC tokens checked against `email_verified_at` / `phone_verified_at` conditional DB updates behind a pluggable `sendVerify` callback. Validate authenticated requests in `requireInstituteAuth` via RLS-enforced `userDb(accessToken)` lookups on `institute_auth_sessions`.
- **Reason:** Keeps Institute authentication independent of Student and Platform boundaries, satisfies `userDb(accessToken)` + PostgreSQL RLS verification against Supabase without adding dependencies or premature communication providers, and enforces immediate revocation on logout and password change.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/features/institute-authentication.md`, `src/modules/auth/institute/`, `src/middleware/institute-auth.middleware.ts`
- **Supersedes:** None.

### DEC-2026-006 — Database-Generated Primary Keys via `gen_random_uuid()`

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Rely on PostgreSQL `DEFAULT gen_random_uuid()` to auto-generate primary keys on insert instead of generating UUIDv7 IDs in backend application code (using `node:crypto` `randomUUID()` only for ephemeral JWT `jti` claims).
- **Reason:** Keeps backend insert code simple and delegates primary key generation directly to Supabase/PostgreSQL defaults.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/STANDARDS.md`, `docs/database/01-foundation.md`, `docs/features/institute-authentication.md`, `src/modules/auth/institute/`
- **Supersedes:** `DEC-2026-003`.

### DEC-2026-007 — Self-Service Multi-Step Institute Onboarding and Unsubscribed Workspace State

- **Date:** 2026-12-01
- **Status:** Superseded by `DEC-2026-008`
- **Decision:** Replace standalone public institute registration (`POST /v1/auth/institute/register`) with a multi-step self-service onboarding flow under `/v1/institutes/onboarding/*` (`start` -> `verify` with session issuance on initial activation -> `complete`), backed by the atomic `public.onboard_institute` PostgreSQL RPC (`FOR UPDATE` auth lock to prevent duplicate onboarding). Establish newly onboarded workspaces in an initial unsubscribed state (`institutes.status = 'active'`, `settings.onboarding.completed = true`, derived `workspace_state = { subscription_status: 'unsubscribed', crm_dashboard_access: true, business_operations_enabled: false }`). Restrict creating additional institutes (`POST /v1/institutes`) by default via `WorkspaceEntitlementChecker` until `platform_subscriptions` and commercial entitlements (`07-platform.md`) are implemented.
- **Reason:** Prevents un-onboarded standalone accounts and partial workspaces, keeps commercial policies uninvented while enabling CRM dashboard access, and enforces atomic multi-table creation and subscription workspace limits.
- **Affected files:** `docs/DECISIONS.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-onboarding.md`, `supabase/migrations/20261201114544_institute_onboarding_rpc.sql`, `src/modules/auth/institute/`, `src/modules/institutes/`
- **Supersedes:** None.

### DEC-2026-008 — Public Registration Without Password, Hashed Email Activation, and Post-Activation Setup

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Implement public institute registration (`POST /v1/institutes/register`) collecting only `first_name`, `last_name`, `email`, `phone`, `institute_name`, `city`, and `state`, atomically creating via `public.register_institute` a pending password-less `institute_auth`, pending `institutes` record (`INST-XXXXXXXX` code + slug), active primary owner `institute_members` (`branch_access_type = 'all'`), default `MAIN` branch, 5 predefined `institute_roles`, and Foundation `institute_role_permissions` (seeding the 6 Foundation RLS keys into `institute_permissions`). Store SHA-256 hashed single-use activation tokens (`activation_token_hash`, `activation_token_expires_at`, `activation_sent_at`) directly on `institute_auth` and make `password_hash` nullable while `status = 'pending'` (required when `status = 'active'`). Owners activate via `POST /v1/institutes/activate` (verifying email, setting `argon2id` password hash, invalidating the token, and issuing CRM session tokens), then complete lightweight prefilled setup via `POST /v1/institutes/:instituteId/setup` to mark the institute `active` in the unsubscribed workspace state (`requireActiveSubscription` restricts business operations until an eligible subscription exists; `POST /v1/institutes` restricts additional institutes by default via `WorkspaceEntitlementChecker`). Restrict `POST /v1/auth/institute/verify` to active accounts verifying secondary identifiers.
- **Reason:** Eliminates password/branch friction at registration while ensuring single-use hashed email activation, zero bypass endpoints, atomic workspace initialization, and backend-enforced subscription gating.
- **Follow-up:** Retain the SHA-256 activation token hash with an `activation_token_state` lifecycle marker (`pending` or `consumed`) so the public status endpoint can distinguish pending, expired, already activated, and unknown links without retaining raw tokens or exposing account data.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-onboarding.md`, `supabase/migrations/20261201114544_institute_onboarding_rpc.sql`, `src/middleware/subscription.middleware.ts`, `src/modules/auth/institute/`, `src/modules/institutes/`
- **Supersedes:** `DEC-2026-007`.

### DEC-2026-009 — Platform Authentication, Simple Mandatory TOTP MFA, Initial Superadmin Seed, and RBAC Baseline

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Implement independent StudentConnect platform authentication (`iss = 'studentconnect:platform-auth'`, `app_metadata.actor_type = 'platform'`) and platform RBAC across the 6 Part A tables in `07-platform.md`. Persist simple mandatory MFA directly on `platform_auth` using native `node:crypto` RFC 6238 TOTP (`mfa_secret_encrypted` via AES-256-GCM with HKDF-derived key and `mfa_enabled_at`) alongside nullable pending `password_hash` and hashed single-use onboarding tokens (`activation_token_hash`, `activation_token_expires_at`), enforced by a DB `CHECK` constraint requiring password, verified email, and enabled MFA when `status = 'active'`. Seed the 5 predefined `platform_roles` (`super_admin`, `sales`, `support`, `finance`, `operations`), initial `platform_permissions` (`platform.auth.manage`, `platform.roles.manage`), full `super_admin` permission grants, and an idempotent pre-configured `pending` `super_admin` `platform_auth` account via static SQL migration (zero plaintext credentials in SQL), paired with controlled server-side provisioning (`npm run platform:bootstrap`) and mandatory TOTP enrollment before activation. Enforce single-use rotating refresh sessions (`sc_pr_` prefix, 15m access TTL / 7d refresh TTL, `sc_platform_refresh` cookie), protected system-role DB triggers, and `private.current_platform_auth_id()` / `private.has_platform_permission()` RLS helpers without granting access to private institute data.
- **Reason:** Satisfies `07-platform.md` boundary isolation, mandatory MFA, and controlled internal onboarding with zero external dependencies or plaintext secrets in source control, while deferring commercial/support permission keys until those modules are built.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/07-platform.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/platform-authentication-rbac.md`, `supabase/migrations/`, `src/middleware/platform-auth.middleware.ts`, `src/modules/auth/platform/`
- **Supersedes:** None.

### DEC-2026-010 — Subscription Plans, Feature Catalog Baseline, and Multiple Institute Ownership Reconciliation

- **Date:** 2026-12-03
- **Status:** Partially superseded by `DEC-2026-011` (plans/features catalog preserved; institute-scoped `platform_subscriptions` replaced by owner-level subscriptions)
- **Decision:** Keep `platform_plans`, `platform_plan_versions`, `platform_features`, and `platform_plan_entitlements` as the global commercial catalog, seed `plans.manage` and the 9 baseline capability keys with zero hardcoded plans/prices/limits, and enforce published version/entitlement immutability via PostgreSQL triggers. (The interim `institute_id`-scoped subscription reconciliation is superseded by `DEC-2026-011`.)
- **Reason:** Establishes a configurable, immutable commercial plan catalog prior to customer subscription activation.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/07-platform.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/platform-plans-entitlements.md`, `supabase/migrations/20261203153500_platform_plans_and_entitlements.sql`, `src/modules/platform/plans/`
- **Supersedes:** None.

### DEC-2026-011 — Owner-Level Subscription Architecture, Initial Lifecycle Policy, and Entitlement Enforcement

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Scope `platform_subscriptions` and `platform_subscription_overrides` (and reconcile future Part C SaaS billing entities) to the global institute owner authentication account (`owner_auth_id -> institute_auth.id`) instead of individual `institutes.id`. Enforce one effective subscription per owner account (covering all non-deactivated institutes owned by that account within purchased plan limits) via a partial unique index for active/current rows and a `btree_gist` temporal exclusion constraint (`tstzrange(starts_at, ends_at, '[)')`) preventing overlapping periods. Extend `platform_features` with an immutable `entitlement_scope` (`owner` for owner-level limits and subscription-wide boolean features; `institute` for per-institute limits) while preserving existing plan versions and published commercial terms. Apply the approved initial commercial policy: monthly and annual billing, a cataloged no-card 14-day trial with limited entitlements, activation of paid plans strictly after confirmed payment via authorized platform (`subscriptions.manage`) or trusted server-side workflows, no grace period initially, manual renewal (`auto_renew = false`), early renewal extending from the current expiry as a chained `scheduled` period, and non-destructive restriction of business operations on expiry. Resolve institute subscription access and `requireActiveSubscription` through the institute's primary owner (`institutes.owner_member_id -> institute_members.auth_id`), never the logged-in member's personal subscription, and serialize numeric limit checks (`institutes.limit`, `branches.limit`, `employees.limit`, `students.limit`) with `FOR UPDATE` locks on `institute_auth` / `institutes`. Trial assignment during registration/activation remains a later subscription workflow and is not enabled by this catalog migration.
- **Reason:** Aligns SaaS commercial ownership with global multi-institute owner accounts, eliminates cross-institute billing duplication while keeping institute data/RBAC isolated, enforces payment-confirmed activation and zero-overlap periods in PostgreSQL, and prevents concurrent quota bypasses.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/07-platform.md`, `docs/domains/platform.md`, `docs/domains/foundation.md`, `docs/features/platform-subscriptions-entitlements.md`, `supabase/migrations/20261203163000_platform_subscriptions_and_entitlements.sql`, `src/modules/platform/subscriptions/`, `src/modules/platform/plans/`, `src/modules/institutes/`, `src/middleware/subscription.middleware.ts`
- **Supersedes:** Institute-scoped `platform_subscriptions` model in `DEC-2026-010`.

### DEC-2026-012 — Institute RBAC System-Role Protections, Anti-Escalation Enforcement, and Branch Authorization

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Implement Institute RBAC and branch authorization on the existing Foundation tables (`institute_permissions`, `institute_roles`, `institute_role_permissions`, `institute_member_roles`, `institute_members`, `institute_member_branches`, `institute_branches`) without adding unapproved domain permission keys beyond the 6 Foundation permissions (`institute.update`, `branches.manage`, `members.manage`, `employees.manage`, `professors.manage`, `roles.manage`). Protect predefined system roles (`system_key IS NOT NULL`: `administrator`, `receptionist`, `accountant`, `counselor`, `professor`) via PostgreSQL triggers preventing deletion, `system_key` mutation/forging, and archival, while rejecting archival of custom roles currently assigned to active members (`ROLE_IN_USE`) and preventing assignment of inactive/archived roles or archived branches. Enforce privilege-escalation and delegation boundaries consistently in both Express services/middleware and PostgreSQL RLS/`SECURITY DEFINER` RPCs: non-owner actors cannot grant/revoke/edit roles or permissions exceeding their own effective permissions, cannot mutate owner roles or owner `all`-branch access, and cannot grant `all` or unassigned branch access. Automatically default `branch_access_type = 'all'` when an authorized actor assigns the `administrator` role to a member without explicit branch restrictions.
- **Reason:** Resolves the system-role protection policy blocker in `01-foundation.md` §17, keeps predefined domain permission mappings deferred until dependent modules are implemented, prevents privilege escalation at both HTTP and direct Supabase RLS layers, and keeps institute ownership strictly tied to `institutes.owner_member_id`.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-rbac-branch-authorization.md`, `supabase/migrations/20261203180000_institute_rbac_and_branch_auth.sql`, `src/middleware/`, `src/modules/institutes/rbac/`
- **Supersedes:** None.

### DEC-2026-013 — Institute & Branch Read Permissions, Strict JSONB Profile Configuration, and Atomic Branch Lifecycle RPCs

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Register `institute.read` and `branches.read` in `institute_permissions`, grant all catalog permissions to predefined `administrator` roles, and grant only `institute.read` + `branches.read` to `receptionist`, `accountant`, `counselor`, and `professor` roles (with zero mutation permissions). Validate `institutes.branding` and `institutes.settings` via strict Zod schemas while preserving system-managed `settings.onboarding` metadata and blocking profile mutations to protected columns (`id`, `code`, `slug`, `owner_member_id`, `status`, timestamps). Tighten `institute_branches` RLS policies to enforce branch-scoped reads/writes (`private.has_branch_access` / `private.actor_has_all_branch_access` plus historical `institute_member_branches` visibility for archived branches) and execute branch mutations (`create_institute_branch`, `update_institute_branch`, `deactivate_institute_branch`, `activate_institute_branch`, `archive_institute_branch`, `set_default_institute_branch`) via `authenticated`-only `SECURITY DEFINER` RPCs with `FOR UPDATE` locking on `institutes` / `institute_branches`, system-generated `BR-XXXXXXXX` codes, per-institute `branches.limit` concurrency checks, and atomic default-branch replacement validation.
- **Reason:** Enforces least-privilege read/write separation for predefined staff roles, protects system-managed onboarding and identifier fields, prevents direct-SQL branch scope bypasses, and guarantees atomic default-branch integrity and concurrency-safe branch quotas.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-branch-management.md`, `supabase/migrations/20261203193000_institute_and_branch_management.sql`, `src/modules/institutes/`
- **Supersedes:** None.

### DEC-2026-014 — Institute Member Management, Invitation Persistence, Dual-Flow Account Linking, and Member Permissions

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Add `public.institute_member_invitations` to the Foundation schema (bringing Foundation to 13 tables) to persist per-institute CRM invitations with SHA-256 `token_hash`, `status` (`pending` | `accepted` | `revoked` | `expired`), `invited_by_member_id`, `sent_at`, `expires_at`, `accepted_at`/`accepted_auth_id`, `revoked_at`/`revoked_by_member_id`, composite tenant-aware FKs to `institute_members`, and partial unique indexes preventing duplicate pending invitations per `(institute_id, member_id)` and `(institute_id, email)`. Register `members.read` and `members.invite` in `institute_permissions` alongside `members.manage`, grant them to predefined `administrator` roles while leaving other predefined role mappings unchanged, and tighten `institute_members` RLS policies (`SELECT`, `INSERT`, `UPDATE`) for branch-scope isolation, owner protection, and preventing direct `auth_id` linking bypasses. Enforce dual-flow invitation acceptance via `service_role`-only `SECURITY DEFINER` RPCs: new authentication accounts activate by verifying the email token and setting a password, while existing `active` authentication accounts require both a valid invitation token and an authenticated session matching the invited email without resetting existing passwords, creating duplicate accounts, or linking solely by contact match.
- **Reason:** Global `institute_auth` activation columns cannot represent per-institute invitation lifecycles, revocation, resend rotation, duplicate prevention, or multi-institute linking for existing accounts, while separate `members.read`, `members.manage`, and `members.invite` permissions enforce least-privilege delegation.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-member-management.md`, `supabase/migrations/20261203230000_institute_member_management_and_invitations.sql`, `src/modules/institutes/`
- **Supersedes:** None.

### DEC-2026-015 — Institute Employee and Professor Management Permissions, Lifecycle Rules, RLS, and Atomic RPCs

- **Date:** 2026-12-03
- **Status:** Approved
- **Decision:** Register `employees.read` and `professors.read` in `institute_permissions` alongside `employees.manage` and `professors.manage`, granting them to predefined `administrator` roles while leaving other predefined role mappings unchanged. Extend `private.can_access_institute_member` and add `private.can_manage_institute_member_profile` to tighten `institute_employees` and `institute_professors` RLS policies (`SELECT` requires own profile or `*.read`/`*.manage` within branch scope; `INSERT`/`UPDATE` require `*.manage`, owner protection, and full branch containment; `employee_code`, `professor_code`, `member_id`, and `institute_id` are immutable on update). Enforce employee (`active` <-> `inactive`, `active`/`inactive` -> `terminated`, `active`/`inactive`/`terminated` -> `archived`) and professor (`active` <-> `inactive`, `active`/`inactive` -> `archived`) lifecycle invariants via PostgreSQL `BEFORE UPDATE` triggers and `authenticated`-only `SECURITY DEFINER` RPCs supporting both existing-member attachment and atomic member+profile creation (`EMP-XXXXXXXX` / `PROF-XXXXXXXX` generated codes). Enforce `employees.limit` concurrency (`FOR UPDATE` on `institutes`) on employee creation and reactivation while keeping external professors exempt from `employees.limit` and keeping member/CRM/teaching/employment lifecycles strictly independent.
- **Reason:** Guarantees least-privilege staff read/write separation, atomic rollback when member+employee creation hits `employees.limit`, defense-in-depth lifecycle integrity across both HTTP APIs and direct Supabase RLS, and strict separation between CRM access, employment, and academic teaching profiles.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/institute-employees-professors.md`, `supabase/migrations/20261203235000_institute_employees_and_professors.sql`, `src/modules/institutes/`
- **Supersedes:** None.

### DEC-2026-016 — Academic Sessions, Courses, Branch Pricing, Subjects, Permissions, and `academic.enabled` Enforcement

- **Date:** 2026-12-04
- **Status:** Approved
- **Decision:** Implement the first five tables of `02-academic-structure.md` (`academic_sessions`, `academic_courses`, `academic_course_branches`, `academic_subjects`, `academic_course_subjects`) with auto-generated institute-unique codes (`CRS-XXXXXXXX` and `SUB-XXXXXXXX`), immutable identifiers/codes and terminal `archived` states enforced via PostgreSQL triggers, and `authenticated`-only `SECURITY DEFINER` RPCs enforcing `academic.enabled` entitlement (`private.assert_institute_feature_enabled`) alongside `requireFeatureEntitlement('academic.enabled')` on all mutations while allowing dashboard read access (`GET`) for historical visibility. Register `academic.sessions.read`, `academic.sessions.manage`, `academic.courses.read`, `academic.courses.manage`, `academic.subjects.read`, and `academic.subjects.manage` in `institute_permissions`, granting all six to `administrator` and the three `.read` permissions to `receptionist`, `accountant`, `counselor`, and `professor`. Require `all`-branch access (owner or `branch_access_type = 'all'`) for institute-wide configuration changes (sessions, subjects, course definitions, `base_fee`, `branch_availability_type`, full branch lists, and course subjects), while scoping single-branch `fee_override` updates (`PUT`/`PATCH /courses/:courseId/branches/:branchId`) to `requireBranchAccess` for an active assigned branch where the course is available (preventing selected-branch actors from altering availability or other branches' pricing via both HTTP services and Supabase RLS).
- **Reason:** Enforces institute-level academic resource ownership, dynamic `all`-branch availability for newly created active branches without duplicating course rows, clean effective-fee resolution (`0` valid override, `null` inherits `base_fee`), least-privilege read access for predefined academic/front-desk roles, and strict branch-scope containment.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/02-academic-structure.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/academic-sessions-courses-subjects.md`, `supabase/migrations/20261204001000_academic_sessions_courses_subjects.sql`, `src/modules/academic/`, `src/modules/institutes/institutes.routes.ts`
- **Supersedes:** None.

### DEC-2026-017 — Academic Batches, Institute Classrooms, Lifecycle Policies, Amenities Schema, Capacity Guards, and Branch-Scoped Permissions

- **Date:** 2026-12-04
- **Status:** Approved
- **Decision:** Implement `academic_batches` (`BAT-XXXXXXXX` institute-unique codes) and `institute_classrooms` (`CLS-XXXXXXXX` institute+branch-unique codes) with branch-scoped RLS (`private.has_batch_or_classroom_branch_read_access` / `private.has_branch_access` / `private.assert_actor_branch_scope`), `academic.enabled` entitlement gating, and `authenticated`-only `SECURITY DEFINER` RPCs. Finalize batch statuses (`upcoming`, `active` [default], `completed`, `cancelled`, `archived`) and transition rules (`upcoming -> active/cancelled/archived`, `active -> completed/cancelled/archived`, `completed -> archived`, `cancelled -> archived`, with `completed`, `cancelled`, and `archived` immutable to field edits), requiring an active branch, active course available at that branch, and optional `upcoming`/`active` session on creation while preserving existing batches when course availability later changes. Prepare non-persisted capacity enforcement via `private.get_academic_batch_effective_occupancy` and `private.assert_academic_batch_accepts_assignment` (`FOR UPDATE` batch lock, blocking assignments to `completed`/`cancelled`/`archived` batches and preventing capacity reductions below effective occupancy). Validate `institute_classrooms.amenities` strictly in both Zod and PostgreSQL (`has_projector`, `has_smart_board`, `has_whiteboard`, `has_ac`, `has_audio_system`, `has_wifi`, `has_recording_setup`, `is_wheelchair_accessible`, `seating_type`, unique `equipment`, `notes`), keep classrooms decoupled from batches, and expose `private.assert_classroom_available_for_scheduling` to block `inactive` and `archived` classrooms from future lecture scheduling. Register `academic.batches.read`, `academic.batches.manage`, `academic.classrooms.read`, and `academic.classrooms.manage`, granting all four to `administrator` and `.read` permissions to `receptionist`, `accountant`, `counselor`, and `professor`.
- **Reason:** Resolves batch lifecycle, course-availability preservation, capacity-reduction protection, and classroom amenities/scheduling policies cleanly with defense-in-depth across Express, Zod, PostgreSQL triggers, and RLS without persisting derived counters or premature student/scheduling entities.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/02-academic-structure.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/academic-batches-classrooms.md`, `supabase/migrations/20261204090000_academic_batches_and_classrooms.sql`, `supabase/migrations/20261204091500_grant_batch_classroom_rls_helper.sql`, `src/modules/academic/batches/`, `src/modules/academic/classrooms/`, `src/modules/institutes/institutes.routes.ts`
- **Supersedes:** None.

### DEC-2026-018 — Professor Subject Expertise, Batch Teaching Assignments, Overlap Exclusion, and Permission Boundaries

- **Date:** 2026-12-04
- **Status:** Approved
- **Decision:** Implement the remaining two tables of `02-academic-structure.md` (`academic_professor_subjects` and `academic_professor_batch_assignments`) with tenant-aware composite foreign keys (`ON DELETE RESTRICT`), `academic.enabled` entitlement gating, branch-scoped RLS, validation triggers, and `authenticated`-only `SECURITY DEFINER` RPCs. Finalize `academic_professor_batch_assignments` statuses (`active` [default], `inactive`, `completed`, `cancelled`), allowing creation as `active` or `inactive`, mutable updates (`subject_id`, `start_date`, `end_date`) and `active` <-> `inactive` transitions while non-terminal, and terminal historical preservation for `completed` and `cancelled` (`DELETE` disabled). Enforce inclusive effective date-range (`daterange(start_date, end_date, '[]')`) non-overlap for `active` assignments across `(institute_id, professor_id, batch_id, subject_id)` via two partial `btree_gist` exclusion constraints (`WHERE status = 'active' AND subject_id IS NOT NULL` and `WHERE status = 'active' AND subject_id IS NULL`), explicitly preventing duplicate overlapping null-subject and subject-scoped assignments concurrently. Validate active professor & member eligibility, assignable batch (`upcoming`/`active` on active branch), and active course-matched `subject_id` (when provided) while keeping `subject_id` optional for courses without subjects and keeping expertise (`academic_professor_subjects`) strictly decoupled from teaching assignments, CRM permissions, and administrative branch access. Register `academic.professor_assignments.read` and `academic.professor_assignments.manage`, granting both to `administrator` and `.read` to `receptionist`, `accountant`, `counselor`, and `professor`, paired with `public.list_academic_professor_summaries` for minimal non-PII professor display hydration within authorized scope.
- **Reason:** Resolves professor assignment statuses, lifecycle preservation, nullable-subject overlap detection, and least-privilege academic read hydration without exposing staff PII (`institute_professors`/`institute_members`) or implicitly granting CRM/branch permissions.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/02-academic-structure.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/professor-academic-assignments.md`, `supabase/migrations/20261204100000_professor_academic_assignments.sql`, `src/modules/academic/professor-assignments/`, `src/modules/institutes/institutes.routes.ts`
- **Supersedes:** None.

### DEC-2026-019 — One-Time Owner Trial Claims and Activation Assignment

- **Date:** 2026-12-08
- **Status:** Approved
- **Decision:** Treat the no-card trial as a real owner-level subscription. After successful email activation, atomically claim the published trial plan through a service-only database function. Permanently record the claim in `platform_subscription_trial_claims` with a unique `owner_auth_id`, immutable audit fields, and a foreign key to the created `platform_subscriptions` row. Expired trial subscriptions remain historical and cannot be reclaimed; multiple institutes owned by the same account share the single claim. Require an active account with a verified email, capture phone-verification state when available, and keep trial assignment out of client-controlled registration payloads.
- **Reason:** Subscription status alone is insufficient for one-time-trial enforcement because an expired `trial` row could otherwise become eligible again. Database locking and uniqueness provide protection against concurrent duplicate activation requests while preserving auditable subscription history.
- **Affected files:** `docs/DECISIONS.md`, `docs/STATE.md`, `supabase/migrations/20261208140000_one_time_trial_claims.sql`, `src/modules/auth/institute/institute-auth.service.ts`, `src/modules/platform/subscriptions/`
- **Supersedes:** The deferred trial-assignment portion of `DEC-2026-011`.

Do not duplicate existing specifications. Preserve historical decisions and update affected authoritative documents when approving changes.

### DEC-2026-020 — Student Enquiry Permissions and Deferred Student Profile FK

- **Date:** 2026-12-11
- **Status:** Approved for BE-01 implementation
- **Decision:** Add `student.enquiries.read` and `student.enquiries.manage` to the institute permission catalog. Grant read access to the existing front-desk, counselor, accountant, and professor roles, and manage access to administrators, receptionists, and counselors. Implement enquiry/course-interest/follow-up writes through authenticated `SECURITY DEFINER` RPC transactions with RLS-backed reads and branch authorization. Create nullable `student_enquiries.student_id` without its foreign key until the subsequent `students` migration, which must add the tenant-aware composite FK and conversion invariants. Keep admission conversion out of BE-01 and defer it to BE-03.
- **Reason:** Enquiry management is the first Student Lifecycle slice and must be deployable in the approved dependency order without inventing a placeholder `students` table. Separate read/manage permissions reflect the existing CRM role model while preserving tenant and branch isolation.
- **Affected files:** `docs/features/student-enquiry-management.md`, `supabase/migrations/20261211100000_student_enquiries_and_followups.sql`, `src/modules/students/enquiries/`

### DEC-2026-021 — Student Profile Duplicate Guard and Private Document Metadata

- **Decision:** Implement BE-02 with the approved `students` and `student_documents` tables, add only the shared `shared_files` metadata entity needed for private document references, and complete the tenant-aware `student_enquiries.student_id` foreign key. Generate institute-specific `STU-XXXXXXXX` codes and reject only strong duplicate candidates (normalized name, date of birth, and matching email or phone); never merge profiles from guardian/contact matches alone. Use bounded synchronous JSON import and CSV export until the approved shared background-job/storage adapters are implemented.
- **Reason:** Preserves independent institute profiles and future student authentication compatibility while preventing accidental duplicates without treating family-shared contact details as identity. The metadata-only file layer protects private documents without inventing an object-storage provider.

### DEC-2026-022 — Atomic Admission, Enrollment Idempotency, and Partial Enquiry Conversion

- **Date:** 2026-12-11
- **Status:** Approved for BE-03
- **Decision:** Use `student_enrollments` as the sole admission entity and require a tenant-scoped `idempotency_key` on admission requests. An active duplicate is the same student/course/branch with overlapping active or on-hold session scope; null sessions conflict with any active session for that course and branch, while completed/cancelled history permits readmission. Convert one selected enquiry course per admission, preserving other interests for subsequent admissions. Snapshot effective branch pricing (or course base pricing), decimal discount/scholarship/charge calculations and the applicable admission-time installment schedule in the one atomic RPC. Lock requested batches during admission and enforce matching course/branch, active assignment state, capacity and roll uniqueness. Admission remains independent of payment, portal activation and optional batch assignment.
- **Reason:** Resolves the BE-03 pending duplicate, multi-course conversion, financial calculation, batch compatibility/capacity and retry-safety decisions without introducing a separate admission entity or future batch/finance management operations.
- **Affected files:** `docs/features/student-profiles-documents.md`, `supabase/migrations/20261211110000_student_profiles_and_documents.sql`, `src/modules/students/`
- **Supersedes:** None.

### DEC-2026-023 — Enrollment-Specific Batch Allocation, Temporal History, and Lifecycle Closure

- **Date:** 2026-12-11
- **Status:** Approved for BE-04
- **Decision:** Keep participation on `student_batch_assignments` per enrollment. Use inclusive effective dates, `btree_gist` exclusion constraints for enrollment and batch/roll overlap, `FOR UPDATE` capacity locking, and atomic RPCs for assignment, transfer, branch update and lifecycle changes. Generate the lowest available positive roll number when omitted; close a prior assignment at the day before a transfer. Branch transfers update only enrollment branch and preserve finance/admission history. `on_hold`, completed and cancelled enrollments do not retain effective participation; completed/cancelled are terminal and cancellation requires a reason.
- **Reason:** Resolves the Student Lifecycle pending decisions without new tables or derived counters, preventing concurrent capacity/roll/period races while preserving historical participation and financial relationships.
- **Affected files:** `docs/features/student-batch-allocation.md`, `supabase/migrations/20261211130000_student_batch_allocation.sql`, `src/modules/students/`, `src/modules/institutes/institutes.routes.ts`, `docs/STATE.md`
- **Supersedes:** None.

### DEC-2026-024 — Enrollment-Specific Fee Agreement Snapshots and BE-05 Query Boundary

- **Date:** 2026-12-11
- **Status:** Approved for BE-05
- **Decision:** Keep `student_enrollments` as the financial ownership boundary and retain the admission RPC as the sole initial agreement/schedule write transaction. Snapshot the effective branch/course price and all negotiated components in the one `student_fee_agreements` row; calculate totals at two decimal places and reject invalid charges, discounts, scholarships, negative totals, and non-reconciling schedules. Permit zero-fee agreements without installment rows. Expose finance-scoped read queries with derived due status and leave post-admission adjustments, rescheduling, payment allocation and correction writes to BE-06/BE-07.
- **Reason:** Preserves historical financial commitments and transaction integrity without duplicating admission or prematurely introducing payment-ledger behavior. Branch authorization is evaluated through the enrollment for every financial read.
- **Affected files:** `docs/features/student-fee-agreements-installments.md`, `supabase/migrations/20261211140000_student_fee_agreements_installments.sql`, `src/modules/students/fees/`, `src/modules/institutes/institutes.routes.ts`
- **Supersedes:** None.

### DEC-2026-025 — Atomic External Fee Collections, Agreement-Scoped Allocation, and Receipt Snapshots

- **Date:** 2026-12-11
- **Status:** Approved for BE-06
- **Decision:** Add only `student_fee_payments`, `student_fee_payment_allocations`, and `student_fee_receipts` for BE-06. Record externally collected payments through authenticated transactional RPCs with tenant-scoped idempotency, default immediate confirmation, optional pending confirmation, agreement locking, and immutable payment history. Confirmed payments allocate oldest effective installments first; authorized manual allocation remains within the same agreement and excess remains agreement-scoped credit. Receipt metadata is created in the same transaction for confirmed payments using institute-serialized `RCP-YYYY-######` numbering and a historical JSON snapshot. Use existing `student.fees.read/manage` permissions and enforce both enrollment-branch and collection-branch authorization. Defer refunds, adjustments, rescheduling, voiding, reversals and corrections to BE-07; do not create their tables prematurely.
- **Reason:** Provides a single authoritative and concurrency-safe collection boundary while preserving the approved separation between cash collections, installment allocation, financial adjustments and refunds.
- **Affected files:** `docs/features/student-fee-collections-receipts.md`, `supabase/migrations/20261211150000_student_fee_collections_receipts.sql`, `src/modules/students/fee-collections/`, `src/modules/institutes/institutes.routes.ts`
- **Supersedes:** None.

### DEC-2026-026 — Append-Only Fee Adjustments, Schedule Replacement, Refund Eligibility, and Payment Corrections

- **Date:** 2026-12-11
- **Status:** Approved for BE-07
- **Decision:** Implement `student_fee_adjustments` and `student_fee_refunds` as append-only tenant tables and add the approved nullable `refund_id` relationship to the existing allocation ledger. Use `student.fees.manage` for mutations. Adjustments change effective obligations and require a nonnegative effective fee plus a reconciled effective installment schedule; original agreements and superseded schedules remain historical. Rescheduling reverses and rehomes effective allocations without deleting entries. Refunds lock the agreement before the payment, require a confirmed non-voided payment, cap cumulative refunds at the original payment amount, and reverse affected allocations atomically. Payment voids are separate from refunds, forbidden after a refund, reverse allocations and void the receipt metadata while preserving its snapshot. Receipt correction is a void-and-re-record workflow. Enrollment cancellation does not implicitly settle finance; settlement uses explicit adjustment/refund operations.
- **Reason:** Preserves the separation between obligation changes, returned cash and payment corrections while providing deterministic locking, idempotency, monetary precision, tenant isolation and historical auditability without introducing an unapproved audit or gateway table.
- **Affected files:** `docs/features/student-fee-adjustments-refunds.md`, `docs/DECISIONS.md`, `docs/database/04-finance.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261211160000_student_fee_adjustments_refunds.sql`, `src/modules/students/fee-adjustments/`
- **Supersedes:** BE-07 pending decisions for adjustment types, rescheduling behavior, refund eligibility, payment voiding, receipt correction and enrollment cancellation settlement.

### DEC-2026-027 — Operational Expense Categories, Numbering, Visibility, and Corrections

- **Date:** 2026-12-11
- **Status:** Approved for BE-08
- **Decision:** Add only the approved `institute_expenses` table. Use the eight documented categories and six existing external payment methods. Generate institute-scoped `EXP-YYYY-######` codes under an advisory transaction lock and require tenant-scoped idempotency. Add `finance.expenses.read` and `finance.expenses.manage`; administrator and accountant roles receive both. Branch expenses require access to their active branch. Institute-wide expenses require owner/all-branch access for both management and visibility. Supporting documents reuse private `shared_files` metadata and must belong to the same tenant and be available. Corrections void the original with an actor, timestamp, and required reason; a replacement is a new expense. Reports exclude voided rows and aggregate from authoritative expense records.
- **Reason:** Resolves the BE-08 pending category, numbering, permission, visibility, supporting-file, reporting and correction decisions without introducing vendors, payroll, taxation, an audit table, or a general ledger.
- **Affected files:** `docs/features/institute-expenses.md`, `docs/DECISIONS.md`, `docs/database/04-finance.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261211170000_institute_expenses.sql`, `src/modules/finance/expenses/`

### DEC-2026-028 — Receptionist Initial Fee Collection Access

- **Date:** 2026-12-16
- **Status:** Approved
- **Decision:** Grant the predefined Receptionist role `student.fees.manage` in addition to `student.fees.read`, because front-desk admission completion records the initial payment and produces the receipt. Keep Counselor read-only and preserve Accountant fee-management access. Backfill existing Receptionist roles and apply the same mapping to roles created for future institutes.
- **Reason:** The unified admission workflow otherwise succeeds through enrollment creation and then fails at the payment step with `PERMISSION_DENIED`, leaving receptionists unable to complete a normal admission.
- **Affected files:** `docs/DECISIONS.md`, `docs/features/student-fee-collections-receipts.md`, `supabase/migrations/20261216200000_receptionist_fee_collection_permission.sql`, `tests/student-admissions.integration.test.ts`

### DEC-2026-029 — Timetable and Lecture Generation, Reconciliation, DST, and Substitutions

- **Date:** 2026-12-17
- **Status:** Approved for BE-01
- **Decision:** Implement only the approved `academic_timetables`, `academic_lectures`, and `academic_holidays` logical entities. Generate an idempotent rolling 30-day window through an authorized API operation; defer background workers and holiday CRUD APIs. Skip institute-wide and matching branch holidays during generation, and do not rewrite existing lectures when holiday data changes. Use the institute's IANA timezone for recurrence dates and local times. Skip and report nonexistent spring-forward occurrences; resolve ambiguous fall-back times to the earlier instant. Existing lecture timestamps remain unchanged when an institute timezone changes, future generation uses the updated timezone, and `(institute_id, timetable_id, original_local_date)` uniqueness prevents duplicate local-date occurrences. On timetable edits, reconcile only future untouched scheduled generated lectures; preserve completed, in-progress, cancelled, manual, and rescheduled occurrences. Require substitute professors to have an active batch assignment effective on the lecture date for the same subject or a null subject. Serialize all scheduling writes per institute using transaction advisory locks and perform recurrence/occurrence conflict checks inside the transaction. Use timetable states `active`, `inactive`, and terminal `archived`; use lecture transitions `scheduled -> in_progress|cancelled` and `in_progress -> completed|cancelled`. Register separate timetable/lecture read/manage permissions, granting manage access to administrators and read access to receptionist, accountant, counselor, and professor roles. Keep existing migration filenames unchanged and name future migrations with the next integer version. Do not add a duplicate audit table; append substitution reasons to lecture notes while shared audit-log implementation remains unavailable.
- **Reason:** Resolves BE-01 generation, holiday, reconciliation, conflict, lifecycle, substitution, permissions, and migration-order requirements while reusing the approved academic schema and preventing concurrent overlapping schedules.
- **Affected files:** `docs/DECISIONS.md`, `docs/WORKFLOW.md`, `docs/domains/academic-operations.md`, `docs/database/05-academic-operations.md`, `docs/features/timetable-lecture-management.md`, `supabase/migrations/20261216200001_be01_timetable_lecture_management.sql`, `supabase/migrations/20261216200002_be01_scheduling_rpc_privilege_hardening.sql`, `supabase/migrations/20261216200003_be01_dst_and_timezone_occurrence_identity.sql`, `src/modules/academic/timetables/`, `tests/academic-timetables-lectures.*.test.ts`
- **Supersedes:** Applicable BE-01 pending decisions in `docs/domains/academic-operations.md` and `docs/database/05-academic-operations.md`.

### DEC-2026-030 — Academic Holiday API Lifecycle and Authorization

- **Date:** 2026-12-17
- **Status:** Approved for BE-02
- **Decision:** Reuse the existing `academic_holidays` table without adding lifecycle columns or another holiday entity. Expose create, list, get, update and hard-delete operations; `DELETE` removes the holiday configuration only and never changes generated lectures or attendance. Preserve overlapping ranges and institute-wide (`branch_id IS NULL`) / branch-wide applicability as specified. Use existing `academic.timetables.read` / `academic.timetables.manage` permissions and role grants for holiday reads and writes. Institute-wide create, update and delete require all-branch/institute-level access; branch holidays require access to the target branch. Creating a branch holiday or reassigning one to another branch requires that target branch to be active. An existing holiday remains editable without reassignment if its branch later becomes inactive. All mutations run through one authenticated transaction RPC; direct authenticated table writes remain revoked. Holiday changes do not reconcile or regenerate lectures; on-demand BE-01 generation continues to consult current holiday rows.
- **Reason:** Implements BE-02 against the approved schema and existing authorization model while preserving BE-01's approved generation and history behavior.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/domains/academic-operations.md`, `docs/features/academic-holidays.md`, `supabase/migrations/20261216200004_be02_academic_holidays.sql`, `supabase/migrations/20261216200005_be02_reject_inactive_holiday_branches.sql`, `src/modules/academic/holidays/`, `tests/academic-holidays.*.test.ts`

### DEC-2026-036 — Academic Material Audience, Lifecycle, and Eligibility

- **Date:** 2026-12-17
- **Status:** Approved for BE-09 implementation
- **Decision:** Reuse `academic_materials`, `academic_material_targets`, and private `shared_files` metadata. Materials target courses or batches; optional subject association is metadata, and individual-student, direct-branch, and institute-wide targeting are excluded. Support document/image file references and HTTPS external/video links, without native video hosting. Use draft/published/archived lifecycle; unpublish returns a material to draft, archive is terminal, hard delete is not exposed, and resource edits require draft status. Current access requires an active student profile and enrollment; course targets follow active course enrollment, while batch targets additionally require the current effective batch assignment. Completed/cancelled enrollments and inactive profiles lose current access. Professors manage batch-targeted materials only for effective active teaching assignments; CRM student lookup requires enrollment read permission and branch scope. External links use HTTPS only, with no server-side fetching.
- **Reason:** Applies the existing tenant, branch, assignment, enrollment, and private-file boundaries while avoiding a second audience model or content history subsystem.
- **Implementation limitation:** The existing shared file layer stores metadata only. No binary upload/download endpoints or storage provider are implemented in BE-09; a provider, private access flow, MIME allowlist, and size/quota limits are required before adding those endpoints.

### DEC-2026-031 — Student ID Card Identifiers, Lifecycle, and Issuance

- **Date:** 2026-12-17
- **Status:** Approved for implementation
- **Decision:** Support printed and digital student cards, with card layout and barcode rendering handled by clients. Keep permanent student UUIDs and `student_code` unchanged; store StudentConnect-generated or institute-supplied identifiers in one tenant-owned `student_id_cards` table. Cards are institute-wide and not enrollment- or branch-specific. Permit one active card per student; replacing immediately revokes the old card, and revoked identifiers remain reserved. Batch transfers and course completion do not invalidate cards. Reject resolution for inactive students and revoke active cards when a student is archived. Do not require card expiry initially. Support atomic all-or-nothing bulk issuance up to 100 cards. Reuse student profile RBAC and subscription controls; do not add a card-specific permission or entitlement. Do not implement attendance writes or backend PDF rendering.
- **Reason:** Adds revocable card identifiers and minimal issuance history without changing student identity or duplicating enrollment data, while preparing authenticated scan resolution for future attendance work.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/03-student-lifecycle.md`, `docs/domains/student-lifecycle.md`, `docs/features/student-id-cards.md`, `supabase/migrations/20261216200006_student_id_cards.sql`, `src/modules/students/id-cards/`, `tests/student-id-cards.*.test.ts`

### DEC-2026-032 — Institute Reception Attendance Visits

- **Date:** 2026-12-17
- **Status:** Approved for BE-04
- **Decision:** Keep reception visits independent of academic batch/lecture attendance. Record explicit card-based check-in and check-out visits; use the existing BE-03 card resolver within the attendance transaction. A visit belongs to the institute and physical reception branch, while eligibility requires an active student profile and at least one active enrollment at the institute; a student may check in at any active branch in that institute regardless of enrollment branch. Permit multiple visits per institute-local day but at most one open visit per student institute-wide; reject duplicate open check-ins and checkout only at the branch where the visit opened. Do not suppress physical visit recording on academic holidays or infer absence from missing visits. Keep a visit open across local midnight until explicit or authorized manual closure; do not fabricate checkout times. Store absolute timestamps and the institute-local check-in date at creation; timezone changes do not rewrite stored dates. Allow manually entered past visits and timestamp corrections only with a reason; corrections and voids preserve append-only before/after event snapshots. Keep visit history attached to the student, not a card identifier, so card replacement/revocation does not invalidate visits. Use `institute.attendance.read`, `institute.attendance.manage`, and `institute.attendance.correct`; grant all to administrators, read/manage to receptionists, read to accountants, and correction only to administrators by default. Require active subscription and existing `academic.enabled` entitlement for attendance operations. Do not infer academic absence or add device, scanner, notification, or automated closeout infrastructure.
- **Reason:** Provides reliable reception visit history while preserving separation from academic attendance, reusing existing card validation, and preventing attendance from becoming a source of implicit absence.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/08-institute-attendance.md`, `docs/domains/institute-attendance.md`, `docs/domains/academic-operations.md`, `docs/features/institute-attendance-reception.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261216200007_be04_institute_attendance_visits.sql`, `supabase/migrations/20261216200008_be04_fix_attendance_visit_listing.sql`, `supabase/migrations/20261216200009_be04_correct_attendance_visit_projection.sql`, `src/modules/institutes/attendance/`, `tests/institute-attendance.*.test.ts`

### DEC-2026-037 — Academic Assignment Lifecycle, Audience, Submissions, and Evaluation

- **Date:** 2026-12-17
- **Status:** Approved to proceed for BE-10 after user's go-ahead
- **Decision:** Reuse the three specified assignment tables and existing `student_enrollments`, effective-dated `student_batch_assignments`, professor teaching assignments, RBAC, entitlement, RLS, and RPC patterns. Use assignment states `draft`, `published`, `closed`, `cancelled`, and `archived`; publish requires at least one target; close and cancel apply to published work; archive applies to closed/cancelled work. Published assignment instructions, subject, mode, attachments, and batch targets are immutable; an authorized actor may add an individual enrollment target to a published assignment. Batch-target eligibility is evaluated from effective batch participation on the institute-local publication date; direct enrollment targets are eligible when created for an active/on-hold enrollment. Overlapping targets are deduplicated, and historical eligibility is resolved from the publication instant rather than current membership. Store deadlines as absolute `timestamptz` instants; late work is accepted until staff closes the assignment and is marked late when `submitted_at > due_at`. Keep one submission row per assignment/enrollment; only a returned submission may be resubmitted, replacing the current row. Evaluation corrections update that row in place; no assignment-specific version-history table is added. Ungraded assignments keep `marks_obtained` null; marks cannot exceed `max_marks`. Staff/professors may record offline submissions; institute-authenticated CRM staff/professors may record online work and evaluations within branch/teaching scope. Student self-service submission remains deferred until Student Portal authentication exists. Reuse only available private `shared_files` metadata; binary uploads, downloads, and signed URLs remain deferred until a storage provider/access flow is approved. Require active subscription and `academic.enabled` for mutations; reads follow existing academic RBAC and branch scope.
- **Reason:** Completes BE-10 using the current assignment schema and security boundaries while avoiding invented student authentication, binary storage, or a duplicate history subsystem.
- **Implementation limitation:** Because no student authentication exists, the submitted-on-behalf-of-student API is CRM-only; this is not a secure student portal submission endpoint. Evaluation corrections overwrite the current evaluation and do not provide historical versions.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/domains/academic-operations.md`, `docs/features/academic-assignments-submissions.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261216200015_be10_academic_assignments.sql`–`20261216200021_be10_professor_branch_scope.sql`, `src/modules/academic/assignments/`, `tests/academic-assignments.*.test.ts`

### DEC-2026-041 — Examination Types, Lifecycle, Batch Eligibility, and Authorization

- **Date:** 2026-12-19
- **Status:** Approved by product owner for BE-11
- **Decision:** Implement the approved logical examination tables. Use exam types `unit_test`, `monthly_test`, `mock_test`, `midterm`, `final`, and `other`; statuses `draft`, `scheduled`, `in_progress`, `completed`, and `cancelled`. Permit `draft -> scheduled|cancelled`, `scheduled -> in_progress|cancelled`, and `in_progress -> completed|cancelled`; completed and cancelled are terminal. Scheduling requires participating batches and fully scheduled papers. Once scheduled, examination metadata, participants, and paper configurations are immutable; do not expose hard delete or archive. Snapshot each eligible enrollment once per paper, with its effective batch assignment, using the paper's date in the institute IANA timezone. Subject papers must be associated with every participating batch's course; course metadata derives from participating batches. Register `academic.exams.read` and `academic.exams.manage`: administrators manage; professors manage only examinations whose participating batches they teach; receptionist, accountant, and counselor roles receive read access, with branch scope enforced. Do not add exam/lecture/holiday/invigilator conflict rules or invigilator fields because no approved policy/schema exists. Result entry, grading, and publication remain BE-12.
- **Reason:** Resolves the examination-specific open decisions needed for BE-11 without adding a parallel roster, course, or result-history model.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/domains/academic-operations.md`, `docs/features/academic-examinations.md`, `supabase/migrations/20261216200029_be11_academic_exams.sql`, `src/modules/academic/examinations/`, `tests/academic-examinations.*.test.ts`

### DEC-2026-042 — Examination Results, Calculations, Publication, Corrections, and Permissions

- **Date:** 2026-12-19
- **Status:** Approved by product owner for BE-12
- **Decision:** Reuse `academic_exams`, `academic_exam_subjects`, `academic_exam_batches`, and `academic_student_exam_results`, and add one append-only `academic_exam_result_events` table (`marks_entered`, `reviewed`, `corrected`, `published`) with immutable update/delete triggers. Calculate totals, exact half-up 2-decimal percentages, and pass/fail dynamically (no persisted derived columns or letter grades/GPA/rank/grace marks): require passing every paper with `passing_marks` defined; count `absent` as `0 / max_marks` and fail; exclude `excused` from denominators (`percentage: null`, `result_status: 'excused'` if all excused); treat `pending` and ungraded `present` as `incomplete` with `null` totals/percentage. Permit marks entry only while `status IN ('in_progress', 'completed')` and unpublished. Implement bulk marks entry as all-or-nothing atomic transactions (max 200 rows) rejecting duplicates and invalid marks. Publish exam-wide only when `status = 'completed'`, the roster is non-empty, and no `pending` or ungraded `present` rows remain; review is optional. Post-publication corrections require a non-empty `reason`, update the row in place while keeping the exam published, and append a `corrected` event with before/after snapshots. Register `academic.exams.publish` and `academic.exams.correct` for `administrator` only (backfilled and chained in `private.initialize_institute_roles`), while keeping `academic.exams.manage` for marks entry/review (professors restricted to taught batches and matching subject when subject-scoped). Keep the BE-11 roster frozen after scheduling and expose CRM-authenticated published student result history only; self-service Student Portal endpoints remain deferred until `student_auth` exists.
- **Reason:** Resolves BE-12 open decisions on calculation rules, completeness, publication scope, correction auditability, permissions, and roster immutability without inventing grading scales or student authentication.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/domains/academic-operations.md`, `docs/features/academic-exam-results.md`, `docs/api/academic-exam-results.md`, `supabase/migrations/20261216200031_be12_academic_exam_results.sql`, `src/modules/academic/exam-results/`, `tests/academic-exam-results.*.test.ts`

### DEC-2026-043 — Verified Achievements, Consent, and Public Showcase

- **Date:** 2026-12-19
- **Status:** Implemented for BE-19; product review pending before external publication.
- **Decision:** Store one unified `student_achievements` record per current ranking entry/category, referencing BE-18 rank entries and existing confirmed/distributed reward awards rather than duplicating academic scores. Generate rank recognition for ranks 1–3 and invalidate old snapshot achievements when rankings are superseded or exams cancelled. Keep generated achievements private; use `verified -> approved -> published -> unpublished` with `invalidated` terminal. Store per-achievement consent fields and evidence; require student-auth consent for adults and verified guardian evidence recorded by authorized staff for profiles under 18 or with unknown date of birth. Public JSON is an allowlisted publication snapshot. Do not publish photos until an object-scoped private storage signing and revocation adapter exists; never expose the whole bucket or pass through `students.photo_url`. Public institute resolution reuses slug/code identifiers and does not add custom-domain resolution.
- **Reason:** Preserve finalized ranking authority, maintain correction history, and separate academic recognition from disclosure consent without adding category-specific achievement tables or a landing-page CMS.
- **Affected files:** `docs/DECISIONS.md`, `docs/database/05-academic-operations.md`, `docs/features/be-19-student-achievements-topper-showcase.md`, `docs/api/academic-achievements.md`, `supabase/migrations/20261217200010_be19_student_achievements.sql`, `src/modules/academic/achievements/`, `tests/academic-achievements.integration.test.ts`

### DEC-2026-038 — Optional Reception Check-out and Local-Day Visits

- **Date:** 2026-12-18
- **Status:** Approved
- **Decision:** Reception check-in is the primary arrival action and check-out is optional. Never auto-close visits or fabricate check-out timestamps. Allow at most one open visit per student, institute, and institute-local date; an unclosed visit from an earlier date does not block another day's check-in. Another reception visit on that date is allowed after explicit checkout. The on-premises endpoint shows today's open arrivals in institute-local time and must not be interpreted as confirmed physical occupancy.
- **Reason:** Keep arrival capture reliable without requiring departure scans, while retaining explicit same-day visit sequencing and historical data.
- **Affected files:** `docs/DECISIONS.md`, `docs/domains/institute-attendance.md`, `docs/database/08-institute-attendance.md`, `docs/features/institute-attendance-reception.md`, `supabase/migrations/20261216200022_be04_optional_checkout.sql`, `tests/institute-attendance.integration.test.ts`
- **Supersedes:** The single institute-wide open-visit rule in `DEC-2026-032`.
- **Updated by:** `DEC-2026-040` allows unified lecture scanning to reuse the open visit across subsequent lecture scans; repeat scans for a recorded lecture are idempotent.

### DEC-2026-039 — Reception Check-in Integration with Daily Attendance

- **Date:** 2026-12-18
- **Status:** Approved
- **Decision:** Successful card or manual reception check-in also writes `present` to daily batch attendance in the same database transaction when the student has exactly one distinct effective batch on the institute-local attendance date. Use the existing effective batch-assignment and enrollment start/admission-date roster rules; mark all eligible assignment rows for that single batch. If there are no effective batches or multiple effective batches, preserve the successful reception visit and return a skipped daily-attendance outcome. Preserve any existing mark unchanged, including manually entered `absent`, `late`, or `excused`; return an outcome describing the skip. A finalized session is not changed; return a skipped outcome. Reuse or create a draft daily session when supported. Checkout never changes daily attendance. Lecture attendance remains independent.
- **Reason:** Automate reliable daily presence where the existing model provides a single batch scope while preserving staff-entered and finalized records.
- **Affected files:** `docs/DECISIONS.md`, `docs/domains/institute-attendance.md`, `docs/domains/academic-operations.md`, `docs/features/institute-attendance-reception.md`, `docs/features/daily-attendance.md`, `docs/database/05-academic-operations.md`, `supabase/migrations/20261216200023_be04_reception_daily_attendance.sql`, `src/modules/institutes/attendance/`, `tests/institute-attendance.integration.test.ts`
- **Supersedes:** Reception's complete independence from daily attendance in `DEC-2026-032` and `DEC-2026-035`; it does not affect lecture attendance.

### DEC-2026-040 — Reception-Led Lecture Attendance and Enrollment Fee Eligibility

- **Date:** 2026-12-18
- **Status:** Approved and implemented locally; awaiting final verification/review before merge
- **Decision:** Reception scanning is the primary academic attendance mechanism. A student must be scanned for each lecture. Every scan identifies one exact lecture and course enrollment; if lecture or enrollment resolution is ambiguous, return candidate details for explicit selection and write no academic mark. If two eligible lectures overlap in time, each may be recorded through its own explicitly selected scan; one scan never marks another lecture. Enforce the existing lecture status rule (`in_progress` or `completed`) and institute-local lecture date, with no additional clock window. Reject cancelled lectures, invalid/revoked cards, inactive students, wrong course/batch/branch, inactive/completed enrollment, or ineffective allocation; manual entry and fee approval use the same hard academic validation. On successful lecture attendance, write only the selected lecture record and mark the selected effective assignment present in the applicable daily session in the same PostgreSQL transaction. Reuse an open same-day reception visit for subsequent lecture scans. Preserve existing daily marks and finalized sessions; reception/lecture attendance succeeds while daily attendance reports skipped/unchanged. Keep session finalization explicit and do not generate absences in a background process. Professors/teachers have read-only attendance permissions; receptionists operate scanner and manual attendance.
- **Fee decision:** When `fees.enabled` is active, evaluate only the selected enrollment's current effective agreement and non-superseded installments using the finance allocation/reversal ledger and the existing UTC overdue date rule. Future due amounts do not block attendance. Overdue is a soft restriction requiring a separate authorized receptionist decision for that one visit, student, enrollment and lecture. Revalidate current academic and fee eligibility at decision time. Require a reason and persist both approval and denial as immutable `academic_attendance_events` with actor, timestamp, decision, enrollment/lecture scope and overdue snapshot. Approval records attendance only for the selected lecture and does not change financial records; every later lecture scan recalculates eligibility. UUID idempotency keys prevent decision replay under a different scope or choice. Institute subscription and `academic.enabled` remain separate hard gates.
- **Reason:** Provide reliable one-scan-per-lecture records from reception while preserving tenant/branch boundaries, existing daily attendance, explicit financial accountability and the financial ledger as source of truth.
- **Implementation limitation:** Session finalization and missing-mark correction remain explicit institute operations. No automated absence calculation, teacher management workflow, scan-time clock window or background finalizer is introduced. Reports still include finalized sessions only.
- **Affected files:** `supabase/migrations/20261216200024_be04_be05_be08_unified_lecture_attendance.sql`–`20261216200028_be04_unified_attendance_rpc_cleanup.sql`, `src/modules/institutes/attendance/`, `src/types/supabase.ts`, `tests/institute-attendance.integration.test.ts`, `tests/academic-lecture-attendance.integration.test.ts`, `scripts/bench-reception-attendance.ts`, `docs/features/{institute-attendance-reception,lecture-attendance,daily-attendance}.md`, `docs/domains/{institute-attendance,academic-operations,finance}.md`, `docs/database/{05-academic-operations,08-institute-attendance}.md`, `docs/STATE.md`, `docs/CHANGELOG.md`
- **Supersedes:** `DEC-2026-039`'s reception-to-daily-only behavior and the lecture-independence portion of `DEC-2026-032`/`DEC-2026-039`. `DEC-2026-038` remains in force for optional checkout, prior-day open visits and local-day visit history; same-day duplicate handling is extended by visit reuse for lecture scans.


### DEC-2026-044 — Private Academic File Storage and Access

- **Date:** 2026-12-21
- **Status:** Implemented locally under SP-BE-10
- **Decision:** Reuse `shared_files` metadata and Supabase Storage; do not add another file table or provider. Store bytes in the non-public `academic-private-files` bucket with backend-created `{institute_id}/{file_uuid}` keys. Set a 20 MiB file limit and allow PDF, Office documents, PNG/JPEG/WebP, plain text, CSV, and ZIP; validate supported signatures when present. Stream uploads through the authenticated backend, mark metadata available only after stored bytes are verified, and compensate failed uploads by removing the object and marking metadata failed. Only sign downloads after checking the exact material, assignment, or submission association and caller access. Signed download URLs expire after 60 seconds; previously issued URLs remain usable until expiry. Retain missing-object legacy metadata as unavailable. Stale pending/failed files may be removed only after checking all `shared_files` reference relationships and confirming age over 24 hours.
- **Reason:** Establish private byte storage while retaining current academic metadata and authorization rules, avoiding direct student/institute access to storage objects and avoiding a second document system.
- **Affected files:** `docs/DECISIONS.md`, `docs/features/sp-be-10-private-academic-file-storage.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/config.toml`, `supabase/migrations/20261221100001_sp_be_10_private_academic_storage.sql`, `src/modules/academic/files/`, `src/app.ts`, `tests/academic-file-storage.unit.test.ts`, `tests/academic-materials.integration.test.ts`

### DEC-2026-045 — Student Assignment Submission Lifecycle

- **Date:** 2026-12-21
- **Status:** Implemented locally under SP-BE-12
- **Decision:** Reuse the existing one-row-per-assignment/enrollment submission lifecycle. Student-authenticated online submissions use the existing transactional RPC, which derives the student profile from `auth.uid()`, verifies SP-BE-05 portal and academic eligibility, verifies assignment target/enrollment ownership, and accepts only published `online`/`either` assignments. Keep direct table writes revoked and existing student submission RLS denial intact; student APIs use own-enrollment filters. Permit a new submission only once, and permit in-place resubmission only after staff returns it. Late work remains accepted while published and is flagged `is_late`; no draft state or separate evaluation publication state is added. Student-uploaded files use `shared_files.uploaded_by_student_id`, SP-BE-10 private objects, and are attachable only by their owner to an eligible own submission; file IDs cannot be reused across another submission.
- **Reason:** Expose the existing academic workflow to the Student Portal without inventing a new lifecycle or allowing direct student table/storage writes.
- **Affected files:** `docs/DECISIONS.md`, `docs/features/sp-be-12-student-assignments-submissions.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261221100002_sp_be_12_student_assignments.sql`, `src/modules/auth/student/`, `src/modules/academic/files/`, `tests/academic-assignments.integration.test.ts`

### DEC-2026-046 — Competitive Examination Attempt Runtime

- **Date:** 2026-12-21
- **Status:** Implemented locally under SP-BE-14
- **Decision:** Reuse immutable BE-16 question snapshots and score single/multiple-choice questions by exact selected-option set: correct earns positive marks, incorrect deducts configured negative marks, unanswered earns zero, and total score is not clamped. Respect the competitive attempt limit (currently published competitive configuration defaults to one attempt). Start and answer writes, scoring, official per-paper result updates, and result events run through service-role-only transactional RPCs; revoke direct student attempt/answer write grants. Snapshot a server-calculated attempt deadline capped by exam availability, persist question/option ordering, and use optimistic answer versions to reject stale writes. Finalize due attempts idempotently on student operations and through a minute-level `pg_cron` job. Keep active attempts available until their stored deadline after staff cancellation; block new attempts after cancellation. Individual score visibility follows the persisted policy, while answer keys/explanations remain hidden until the exam closes and any stronger configured release condition is met. Link official result rows to their source attempt and preserve BE-12 publication/report gates.
- **Reason:** Provide a resumable, concurrency-safe student exam runtime with server-enforced deadlines, consistent scoring and no student-token database write bypass.
- **Affected files:** `docs/features/sp-be-14-competitive-exam-attempts.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `supabase/migrations/20261221100003_sp_be_14_competitive_attempt_lifecycle.sql`, `supabase/migrations/20261221100004_sp_be_14_uuid_roster_assignment_fix.sql`, `src/modules/auth/student/student-exam-attempts.routes.ts`, `src/modules/auth/student/student-portal.routes.ts`, `src/types/supabase.ts`, `tests/student-examinations.integration.test.ts`

### DEC-2026-047 — Student Notification Events

- **Date:** 2026-12-22
- **Status:** Implemented locally under SP-BE-19
- **Decision:** Keep in-app delivery in the existing `institute_notifications` table. Emit relevant existing academic and financial lifecycle notifications from database triggers in the same transaction, using stable event keys and the existing per-student unique indexes. Resolve recipients from existing material/assignment targets, effective batch assignments, exam rosters, ranking entries, enrollments and fee agreements. Use generic messages that omit grades, amounts, payment references and private notes. Do not add announcement storage or reminder scheduling; no student-targeted announcement flow, background notification worker or approved reminder timing exists.
- **Reason:** Reuse existing transactional and tenant-scoped infrastructure without adding another delivery system, while documenting the reliability limit that a database notification insert failure aborts its business transaction until an outbox/worker is approved.
- **Affected files:** `supabase/migrations/20261222100000_sp_be_19_student_notification_events.sql`, `supabase/migrations/20261222110000_sp_be_19_notification_event_order_fix.sql`, `src/modules/academic/exam-attempts/student-notifications.routes.ts`, `tests/student-auth.integration.test.ts`, `tests/academic-materials.integration.test.ts`, `docs/api/academic-practice-notifications.md`, `docs/features/sp-be-19-student-notifications-events.md`, `docs/STATE.md`, `docs/CHANGELOG.md`

### DEC-2026-048 — Website Foundation Identity and Lifecycle

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-01
- **Decision:** Create one on-demand `institute_websites` row per institute, with a globally unique independent slug, JSONB draft and published configurations, explicit draft/published/unpublished intent, revision counters and immutable first-publication slug history. Initialize only a draft using the `modern` template and safe institute identity defaults. Reuse institute RBAC and `website.enabled` entitlement; preserve website data when entitlement is lost. Keep the configured default hostname derived from `WEBSITE_BASE_DOMAIN` without adding domain mappings or provider integration in this task.
- **Reason:** Establish independent website identity and lifecycle state while preserving institute identity, tenant authorization and subscription boundaries for subsequent website tasks.
- **Affected files:** `supabase/migrations/20261223120001_web_be_01_website_foundation.sql`, `supabase/migrations/20261223120002_web_be_01_website_integrity.sql`, `src/modules/websites/websites.routes.ts`, `src/config/env.ts`, `docs/database/06-communication-website.md`, `docs/api/websites.md`, `docs/features/web-be-01-website-foundation.md`

### DEC-2026-049 — Website Draft Configuration Contract

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-02
- **Decision:** Keep website configuration in the existing draft JSONB column and define schema version 2 through strict Zod contracts and a code-managed `modern` template registry. Normalize legacy version 1 drafts in memory, preserving valid identity, institute branding colors and contact values; persist the upgrade only on an accepted revision-checked full-document save. Use a conditional draft revision update for compare-and-swap. The general editor cannot write unverified profile references, non-null website assets, testimonial content, or deferred privacy/SEO controls.
- **Reason:** Give CRM and public rendering clients one validated configuration contract without new tables, silent draft loss, cross-module reference exposure or overwriting concurrent edits.
- **Affected files:** `src/modules/websites/website-configuration.schema.ts`, `src/modules/websites/website-configuration.routes.ts`, `src/modules/websites/websites.routes.ts`, `tests/web-be-02-website-configuration.unit.test.ts`, `docs/api/websites.md`, `docs/features/web-be-02-website-configuration.md`

### DEC-2026-050 — Website Public Content Profiles

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-03
- **Decision:** Add website-specific relational course, professor/faculty and branch profiles with same-institute composite foreign keys, unique website-to-operational relationships, hidden-by-default visibility and no operational writes. Store independent marketing pricing; never expose course base fees. Require explicit server-recorded faculty approval, allow permission-scoped consent withdrawal without subscription gating, and retain faculty consent history through soft removal. Keep profile selections in website draft JSONB and reject profile removal while selected, using a website-locked revision-incrementing RPC. Defer asset ownership FKs to WEB-BE-04.
- **Reason:** Keep public marketing and consent configuration separate from operational records while protecting tenant integrity, concurrent draft edits and revocation evidence.
- **Affected files:** `supabase/migrations/20261223120003_web_be_03_public_content_profiles.sql`, `supabase/migrations/20261223120004_web_be_03_faculty_profile_retention.sql`, `supabase/migrations/20261223120005_web_be_03_consent_withdrawal_rpc.sql`, `src/modules/websites/website-profiles.schema.ts`, `src/modules/websites/website-profiles.routes.ts`, `src/modules/websites/website-configuration.routes.ts`, `src/modules/websites/website-configuration.schema.ts`, `tests/web-be-03-public-content-profiles.unit.test.ts`, `docs/api/website-content-profiles.md`, `docs/features/web-be-03-public-content-profiles.md`

### DEC-2026-051 — Website Media Storage and Delivery Boundary

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-04
- **Decision:** Reuse `shared_files` and add a private `website-media-private` Supabase Storage bucket plus relational `website_assets` rows. Decode and re-encode JPEG/PNG/WebP uploads with `sharp`, normalize orientation, remove embedded metadata, cap inputs at 10 MiB/40 megapixels/8192 pixels per axis and output at 10 MiB/4096 pixels per axis. Keep storage objects private; authenticated preview URLs expire after 60 seconds. Preserve bytes on asset remove/revoke because `shared_files` is shared and no safe lifecycle deletes available file objects. Reject normal removal while referenced; explicit revocation suppresses access and survives entitlement loss. Serialize metadata updates and revocation with website draft writes. No anonymous media route is enabled; a service-role-only eligibility function requires exact published references and live profile/file/consent checks.
- **Reason:** Reuse existing file metadata and storage credentials without exposing private academic files, avoid unsafe shared-file deletion, and keep public delivery fail-closed until publication/rendering tasks provide context.
- **Affected files:** `supabase/migrations/20261223120006_web_be_04_website_media_management.sql`–`20261223120008_web_be_04_asset_metadata_atomicity.sql`, `src/modules/websites/website-assets.{schema,service,routes}.ts`, `src/modules/websites/website-configuration.{schema,routes}.ts`, `src/modules/websites/website-profiles.{schema,routes}.ts`, `tests/web-be-04-website-media.{unit,integration}.test.ts`, `docs/api/website-media.md`, `docs/features/web-be-04-website-media-management.md`

### DEC-2026-052 — Website Achievement Eligibility and Testimonial Consent History

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-05
- **Decision:** Extend BE-19 `student_achievements` with an explicit internal/external source distinction, nullable student and ranking references for external awards, manual verification metadata, and external achievement fields. Keep internal ranking behavior unchanged. Student-linked external achievements require BE-19 field-scoped consent; unknown date of birth follows guardian consent. Keep anonymous and student photo delivery disabled. Store testimonials and marketing copy in versioned website draft configuration; persist testimonial confirmation, invalidation, removal and withdrawal as append-only events because JSONB draft restoration could otherwise reinstate stale consent or visibility. Protect `draft_config` writes behind the RPC that canonicalizes consent metadata and revalidates achievement references.
- **Reason:** Add genuine externally verified recognition and reversible testimonial editing while reusing the existing achievement model and website configuration. Consent remains effective across content revisions, draft replacement, removal and subscription loss.
- **Affected files:** `supabase/migrations/20261223120009_web_be_05_achievements_testimonials_marketing.sql`–`20261223120011_web_be_05_configuration_write_guard.sql`, `src/modules/academic/achievements/`, `src/modules/websites/website-{achievements,testimonials,configuration}.*`, `tests/web-be-05-content.integration.test.ts`, `docs/api/website-achievements-testimonials.md`, `docs/features/web-be-05-achievements-testimonials-marketing.md`

### DEC-2026-053 — Website Publication Snapshot and Live Safety Eligibility

- **Date:** 2026-12-23
- **Status:** Approved implementation of WEB-BE-06 scope
- **Decision:** Reuse `institute_websites.published_config` for a versioned sanitized rendering snapshot and the existing website module for composition. Publish and unpublish through service-only transactions that lock the website, compare the draft revision, validate current institute/member/subscription/entitlement and selected relational content, and update lifecycle metadata atomically. Increment website draft revision on course/faculty/branch profile writes. Preserve first publication identity and slug lock across republishing and unpublishing. Resolve website availability from current publication status, institute status, subscription business-operation state, website entitlement and snapshot validity. Reuse current domain consent/asset lifecycle state and provide a tenant-scoped permanent emergency suppression record for content types without an existing revocation mechanism. Keep preview authenticated and private; future public delivery must re-check current eligibility.
- **Reason:** Preserve separation of draft and published content, prevent stale or revoked content from being published or served, maintain concurrency safety without publication history or duplicate website state, and keep public delivery out of WEB-BE-06.
- **Affected files:** `docs/DECISIONS.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/api/websites.md`, `docs/features/web-be-06-website-publication.md`, `supabase/migrations/20261223120012_web_be_06_publication_safety.sql`, `supabase/migrations/20261223120013_web_be_06_snapshot_eligibility.sql`, `supabase/migrations/20261223120014_web_be_06_publication_lint_cleanup.sql`, `src/modules/websites/`
- **Supersedes:** None.

### DEC-2026-054 — Website Domain Registry and Tenant Resolution

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-07
- **Decision:** Derive default website hosts from the immutable-after-publication website slug and configured base domain. Store custom claims only in `website_domains`; allow one standalone host or the matching root and `www` pair. Normalize with Node IDNA plus `tldts` public-suffix parsing. Keep provider verification fields server controlled and fail closed until WEB-BE-11. Use exact hostname lookups and a query parameter for public resolution, never request host headers. Expire stale pending claims after 30 days on a subsequent request, release disconnected claims through a partial unique index, and require fresh challenges on reconnection.
- **Reason:** Prevent tenant takeover, duplicate hostname records and domain-limit races while keeping public lookup independent of untrusted proxy headers and preserving the WEB-BE-06 availability boundary.
- **Affected files:** `supabase/migrations/20261223120015_web_be_07_website_domains.sql`–`20261223120017_web_be_07_verification_challenge_uniqueness.sql`, `src/modules/websites/website-domains.{service,routes}.ts`, `src/config/env.ts`, `src/app.ts`, `tests/web-be-07-domain-{validation.unit,resolution.integration}.test.ts`, `docs/database/06-communication-website.md`, `docs/api/websites.md`, `docs/features/web-be-07-domain-registry.md`
- **Supersedes:** The unimplemented `institute_website_domains` proposal in `docs/database/06-communication-website.md` §8.

### DEC-2026-055 — Public Website Content Delivery

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-08
- **Decision:** Serve public pages and course content only from the validated `institute_websites.published_config` snapshot. Recheck current website availability, effective primary hostname and profile, achievement, testimonial, consent, suppression and asset eligibility on every request through a service-only batched safety projection. Return explicit public allowlists with no internal identifiers and use no-store responses. Deliver media only through the backend from the existing private website bucket after exact published-reference, tenant, metadata, MIME and size checks; download a bounded object and recheck current revision and eligibility before returning it. Keep `/resolve` as the existing hostname-resolution endpoint and do not add tables or shared caches.
- **Reason:** Expose published website content while preserving immediate revocation, tenant isolation and the separation between draft and public content.
- **Affected files:** `supabase/migrations/20261223120018_web_be_08_public_content_safety_projection.sql`, `src/modules/websites/public-website.{service,routes}.ts`, `src/modules/websites/website-domains.{service,routes}.ts`, `src/modules/websites/website-composition.service.ts`, `src/modules/websites/website-publication.schema.ts`, `src/app.ts`, `tests/web-be-08-public-content.integration.test.ts`, `docs/api/public-websites.md`, `docs/features/web-be-08-public-website-content.md`

### DEC-2026-056 — Website Enquiry Intake and Attribution

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-09
- **Decision:** Reuse `student_enquiries`, `student_enquiry_courses`, and the existing public enquiry RPC for website intake. Add nullable website/attribution/consent metadata to `student_enquiries`, guarded by an institute-aware FK and an all-or-none metadata check. Resolve public course slugs and branch codes from the locked published website snapshot, then validate live eligibility and course/branch compatibility. Record contact and privacy consent timestamps on the server with a hash reference to published privacy configuration. Keep attribution immutable across replay/duplicate handling. Preserve the legacy public route contract while adding a database guard against website lifecycle bypass; leave institutes without initialized websites on the established legacy policy.
- **Reason:** Integrate website submissions into the existing CRM lifecycle while retaining tenant boundaries, published-content trust, consent evidence and retry safety without a second lead system.
- **Affected files:** `supabase/migrations/20261223120019_web_be_09_website_enquiry_intake.sql`–`20261223120021_web_be_09_published_course_branch_guard.sql`, `src/modules/websites/`, `src/modules/students/enquiries/`, `docs/api/public-websites.md`, `docs/features/web-be-09-public-enquiry-integration.md`, `docs/features/student-enquiry-management.md`
- **Supersedes:** None.

### DEC-2026-057 — Website SEO Snapshot and Sitemap Contracts

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-10
- **Decision:** Store global and fixed-page SEO values in existing website configuration and course overrides in `website_courses.seo`; publish them only through the existing website snapshot transaction. Retain compatibility with the prior `mode: deferred` schema and use indexing enabled as the normalized default because no persisted indexing preference existed. Resolve canonicals dynamically from the current effective primary hostname and fixed published routes. Resolve metadata with documented published-content fallbacks and current eligible asset references. Return JSON sitemap data (not XML), omit `lastmod` without reliable route-level timestamps, and produce an empty inventory when indexing is disabled. Reuse existing public availability, asset safety and no-store behavior; add no tables or migration.
- **Reason:** Complete SEO metadata and sitemap support without separate persistence, draft leakage, arbitrary canonical injection or stale domain and revocation behavior.
- **Affected files:** `src/modules/websites/website-configuration.schema.ts`, `src/modules/websites/website-profiles.schema.ts`, `src/modules/websites/website-configuration.routes.ts`, `src/modules/websites/website-profiles.routes.ts`, `src/modules/websites/website-composition.service.ts`, `src/modules/websites/public-website.service.ts`, `src/modules/websites/public-website.routes.ts`, `tests/web-be-10-website-seo.unit.test.ts`, `tests/web-be-08-public-content.integration.test.ts`, `docs/api/`, `docs/features/web-be-10-website-seo.md`
- **Supersedes:** None.

### DEC-2026-058 — Shared Vercel Website Hostnames and Domain Lifecycle

- **Date:** 2026-12-23
- **Status:** Implemented locally under WEB-BE-11; production DNS and Vercel setup pending
- **Decision:** Use one shared public website Vercel project and the single-level `{website_slug}.studentconnect.com` default hostname. The prior `{slug}.web.studentconnect.com` default is superseded for new host generation. Reserve platform slugs and keep root namespace and configured platform hostnames unavailable to institutes. Reuse `website_domains`; add only provider challenge/DNS snapshots, provider verification time, per-claim operation UUID, provider operation-pending and cleanup-pending fields. Require fresh StudentConnect TXT proof before adding a hostname to Vercel. Require exact configured project association, Vercel verification, provider routing evidence and bounded validated HTTPS/TLS before `active`. Disconnect disables local serving immediately and preserves hostname uniqueness until Vercel project-domain cleanup completes. Default wildcard domains are attached to the shared project once, never per website.
- **Reason:** Keep tenants isolated across hostnames, prevent claiming a platform route or another tenant’s domain, and avoid stale provider operations restoring a disconnected/newer claim. Keep domain preference independent of website publication and leave production DNS under operator control.
- **Affected files:** `supabase/migrations/20261223120022_web_be_11_vercel_domain_integration.sql`, `src/config/env.ts`, `src/modules/websites/website-domains.{service,routes}.ts`, `src/modules/websites/vercel-client.ts`, `src/modules/websites/domain-verification.service.ts`, `src/modules/websites/websites.routes.ts`, `docs/api/websites.md`, `docs/features/web-be-07-domain-registry.md`, `docs/features/web-be-11-vercel-domain-integration.md`, `docs/database/06-communication-website.md`
- **Supersedes:** The previous nested default hostname in WEB-BE-07 and the hosting-provider-deferred assumption from WEB-BE-07. Historical records are retained.

### DEC-2026-059 — Restricted Website Draft Preview Sessions

- Website draft previews use 120-second single-use opaque launch tickets and fixed 10-minute opaque preview credentials. SHA-256 hashes only are persisted in the dedicated `website_preview_sessions` table; ticket consumption and credential hash insertion are atomic.
- Preview credentials authorize only current saved-draft snapshot and referenced private website asset routes. They never act as CRM credentials. The existing CRM preview response and published public APIs remain unchanged.
- Recheck the originating CRM login session, membership, permissions, institute status and website subscription/entitlement for each protected request. The website application owns a host-only HttpOnly cookie and configures iframe-compatible attributes when supported, with a first-party fallback.
- Cleanup is opportunistic at ticket issuance; expiration enforcement is immediate and requires no background worker.
- **Implemented by:** WEB-BE-13, migration `20261223120023_web_be_13_secure_website_preview_authorization.sql`.

### DEC-2026-060 — Milestone 06 Communication Architecture

- **Date:** 2026-12-25
- **Status:** Architecture direction accepted in principle; final product defaults and production activation policies remain pending. COM-BE-01 implements the approved local outbox foundation and COM-BE-02 implements its PostgreSQL worker under their task authorizations; this does not authorize remaining Milestone 06 delivery functionality or production activation.
- **Decision:** Retain the modular backend, PostgreSQL/Supabase, existing institute/student/member/guardian structures, `institute_notifications`, Student Portal APIs, and subscription entitlements. Use a transactional shared outbox for business event capture and per-recipient/channel delivery rows as the durable communication send queue. Persist manual/bulk/scheduled request lifecycle separately. Use a PostgreSQL worker with short `SKIP LOCKED` claims, leases and fencing; pg_cron may schedule/recover database work, while provider I/O stays outside business transactions. Preserve existing notification event keys and migrate trigger-based in-app events individually to outbox-driven processing. Do not add brokers, microservices, guardian accounts, push notifications or a generic recipient domain.
- **Decision:** The proposed logical schema adds communication requests and resolved recipients, settings, provider configs, sender identities, templates and provider-account-specific template approvals, announcements and targets, deliveries, append-only delivery attempts/provider events, versioned prices, monthly per-channel allowance periods, durable usage reservations, Razorpay purchases, immutable credit ledger and append-only contact-specific consent events. Existing `institute_notifications` remains the in-app record; existing preference JSON receives a validated contract and is not evidence of consent.
- **Decision:** Support global StudentConnect-managed and institute-owned provider configs, multiple supported provider accounts per channel, tenant-safe selection, sender verification and account-bound callbacks. Provider secrets are proposed to use dedicated versioned AES-256-GCM encryption independent of JWT secrets. Real credentials remain disabled until key provisioning, rotation, recovery and access controls are approved. Local external sends are simulated by default.
- **Decision:** Recommended commercial defaults, pending final product-owner confirmation: INR prepaid credits in integer micro-paise (`1 INR = 100,000,000 micro-paise`), Razorpay amounts in paise, monthly per-channel included allowance reset in institute timezone without rollover, allowance consumed first, no negative balance, atomic full-bulk funding reservation, skip/record automated paid channels lacking funds, and exclude institute-owned provider traffic from StudentConnect credits. Uncertain sends require reconciliation; no automatic provider failover. Published announcement content is immutable, its audience is resolved at publication, and withdrawal/correction preserve history. Quiet hours default to 9 PM–8 AM and remain configurable. Authentication email is independent of institute credits; push is outside M06.
- **Reason:** Establish reliable post-commit communication processing, preserve current student behavior, and define financial/provider boundaries without introducing unrelated infrastructure or merging SaaS communication credits with student fee collections.
- **Supersedes:** The unimplemented/no-announcement/no-worker planning boundary in DEC-2026-047 for future M06 design. DEC-2026-047 remains the historical implementation decision for current direct transactional notification triggers until each event is migrated. Existing behavior and event keys remain in force during planning.
- **Affected documentation:** `docs/domains/communication.md`, `docs/database/06-communication-website.md`, `docs/database/07-platform.md`, `docs/ARCHITECTURE.md`, `docs/PROJECT.md`, `docs/features/m06-communication-architecture.md`, `docs/STATE.md`.
- **Production activation dependencies:** Provider/account/template/sender/callback approval and verified pricing/capabilities; dedicated credential-key operations; Razorpay production configuration; consent/compliance requirements; tax/refund/chargeback and retention policies. These gate affected live operations, not unrelated foundation development. No policies are invented here.

### DEC-2026-061 — Atomic First Institute Activation

- **Date:** 2026-12-27
- **Status:** Approved by product owner
- **Decision:** Treat initial institute setup as part of the owner's email activation. `POST /v1/institutes/activate` must atomically consume the activation token, set the password, verify and activate the owner account, activate the initial pending institute, mark its onboarding complete, and claim the one-time owner trial before issuing a session. Do not require a separate client setup step for a newly registered owner. Keep the owner-authenticated setup endpoint for compatibility; it reports `SETUP_ALREADY_COMPLETED` after activation has completed onboarding.
- **Reason:** The current CRM has no initial setup page, so the separate setup endpoint leaves verified owners unable to use their new institute. One database transaction prevents partially activated accounts or institutes if trial claiming fails.
- **Affected files:** `supabase/migrations/20261227110000_activation_completes_initial_institute_setup.sql`, `src/modules/auth/institute/`, `src/types/supabase.ts`, `src/modules/institutes/`, `tests/`, `docs/features/institute-onboarding.md`
- **Supersedes:** The separate post-email activation setup stage in `DEC-2026-008`.

### DEC-2026-062 — Default In-App Notification Policies & Quiet Hours Scope

- **Date:** 2026-12-28
- **Status:** Approved by product owner (implemented for COM-BE-19 through COM-BE-22 in COM-BE-27; reminder activation deferred to subsequent task)
- **Decision:** Communication configuration is for optional customization, never a prerequisite for essential in-app functionality. Missing `communication_settings` rows, missing event/category/channel keys, and missing personal preference keys resolve dynamically to approved in-app defaults across both existing and newly registered institutes without mass backfilling. Explicit `false` overrides at institute channel, category, event, or personal preference level are strictly preserved. Supported in-app event defaults cover the 23 implemented COM-BE-19..22 events with `channels: ["in_app"]` only; external paid channels remain disabled by default; unknown/unsupported events remain disabled; `auth.*` emails remain independent of institute communication settings and credits. Quiet hours apply exclusively to external communication, never in-app notifications.
- **Persistence invariant:** Write operations merge changes against stored overrides only (`storedPolicy`), never persisting untouched default event entries as synthetic user overrides, while read/write API responses return consistent effective settings.
- **Approved reminder timing defaults (for subsequent implementation, not activated by COM-BE-27):** Upcoming fees 3 days before and on due date; overdue fees days 3, 6, 9, 12, and 15 after due date; enquiry follow-ups on scheduled date; examination and assignment deadline reminders 24 hours before; subscription expiry 7 days and 1 day before.
- **Affected files:** `src/modules/communication/settings/policy.ts`, `src/modules/communication/settings/settings.service.ts`, `src/modules/communication/settings/eligibility.service.ts`, `src/modules/communication/announcements/audience.service.ts`, `src/modules/communication/requests/targeting.ts`, `src/modules/communication/scheduler/scheduler.ts`, `supabase/migrations/20261227200000_com_be_27_default_in_app_policies.sql`.
- **Remaining scope outside COM-BE-27:** Unassigned website enquiry recipient fallback (COM-BE-28), guardian/faculty recipient expansion, missing reminder handlers/activation, missing business-event producers, legacy trigger migration, template rendering in event consumers, external delivery accounting (COM-BE-17), and CRM synchronization.

### DEC-2026-063 — Enquiry Staff Recipient Resolution & Assignment Event

- **Date:** 2026-12-28
- **Status:** Approved and implemented locally in COM-BE-28
- **Decision:** Resolve `enquiry.created` recipients dynamically against live membership, `student.enquiries.read`/`manage` permissions (no hardcoded role names), and branch access matching `private.can_access_student_enquiry`. Unassigned enquiries (including all public website enquiries) and enquiries whose assignee is inactive/unauthorized notify the active institute owner plus authorized enquiry staff (deduplicated). Authorized assigned enquiries notify only the assignee and active owner. Emit a minimal `enquiry.assigned@1` outbox event on `UPDATE OF assigned_member_id` only when the assignee changes to a new non-null member (never on `INSERT`, same-member update, or removal), notifying only the matching current active authorized assignee. Use canonical `action_data.resource_type = 'enquiry'`, respect COM-BE-27 effective policies and per-member preferences (never bypassing owner opt-outs), and align manual targeting for `branch_id IS NULL` enquiries with RLS.
- **Affected files:** `supabase/migrations/20261227210000_com_be_28_enquiry_notifications.sql`, `src/modules/communication/outbox/contracts.ts`, `src/modules/communication/settings/policy.ts`, `src/modules/communication/notifications/student-lifecycle.handler.ts`, `src/modules/communication/requests/targeting.ts`.

### DEC-2026-064 — Student, Guardian & Faculty Recipient Integration

- **Date:** 2026-12-28
- **Status:** Approved and implemented locally in COM-BE-29 (external delivery remains gated for COM-BE-37)
- **Decision:** Keep approved recipient intent (`DEFAULT_EVENT_RECIPIENT_INTENT`) separate from active default in-app channels (`DEFAULT_EVENT_POLICIES`) so guardian intent never enables paid external channels or introduces guardian accounts. Permit `'guardian'` in `academic` and `exam` category allowlists (external channels still required on event rules); keep `announcement` unchanged (`student`, `member`). Deduplicate guardian destinations per `(student_id, destination_hash)` so siblings sharing a parent contact retain separate student-specific notifications. Resolve faculty in-app recipients for `academic.lecture_rescheduled`, `academic.lecture_cancelled`, and `academic.holiday_changed` via `institute_professors`, branch access, and active batch assignments. Consolidate initial admission + initial batch into a single `student.admission_confirmed` notice using exact transaction context (`change_reason = 'Initial admission'`, `student_enrollments.created_at = transaction_timestamp()`, first assignment) with no arbitrary time window. Filter exam recipients by enrollment status (`active`/`on_hold` pre-results; non-`cancelled` for results). Never roll back eligible in-app notices when an explicit policy also lists an unsupported external channel.
- **Affected files:** `src/modules/communication/settings/policy.ts`, `src/modules/communication/recipients/event-recipients.service.ts`, `supabase/migrations/20261227220000_com_be_29_recipient_integration.sql`.

---

## DEC-2026-065 — Default Fee & Examination Reminder Schedules, Occurrence Terminal State & Candidate Starvation Prevention

- **Status:** Accepted (COM-BE-30, 2026-12-28)
- **Context:** Fee and examination reminder handlers existed in `worker/main.ts`, but `reminders` defaulted to `{}`, candidate queries used `INNER JOIN communication_settings` (excluding unconfigured institutes), occurrences remained stuck in `queued`, `exam.approaching` failed payload CHECK validation (`23514`) because `revision` was serialized as a string, and candidate queries without exclusion of already-evaluated occurrences risked head-of-line starvation once matching rows exceeded `batchSize`.
- **Decision:**
  1. Enable `fee_upcoming` (`days_before: [3, 0]`), `fee_overdue` (`days_after: [3, 6, 9, 12, 15]`, max 7 reminders per installment), and `exam_schedule` (`hours_before: 24`) by default for `in_app` only in both `DEFAULT_REMINDER_POLICIES` and `private.default_reminder_policy()`.
  2. Switch reminder candidate queries to `LEFT JOIN communication_settings`, enforce enrollment/student status and authoritative effective adjusted agreement balance (`private.fee_agreement_open_balance()`), and exclude already-evaluated non-`deferred` occurrences to prevent starvation.
  3. Expand `communication_reminder_occurrences.status` CHECK with terminal `'dispatched'` and atomically update fee and exam occurrences to `'dispatched'` or `'suppressed'` (with reason codes) inside the worker handlers.
  4. Cast `p_deadline_revision::bigint` in `service_record_exam_reminder_occurrence()` to satisfy `chk_shared_outbox_events_payload_contract`.
  5. Keep external channels disabled by default, preserve quiet-hours exemption for in-app reminders, and keep `onlySimulated` / `EXTERNAL_POLICY_PENDING` safeguards unchanged.
- **Consequences:** Existing and newly registered institutes automatically receive bounded fee and examination in-app reminders once `COMMUNICATION_WORKER_ENABLED=true` and `COMMUNICATION_SCHEDULER_ENABLED=true`. External guardian delivery remains pending COM-BE-37.
- **Affected files:** `src/modules/communication/settings/policy.ts`, `src/modules/communication/settings/eligibility.service.ts`, `supabase/migrations/20261227230000_com_be_30_fee_exam_reminders.sql`, `supabase/migrations/20261227231000_com_be_30_exam_reminder_revision_cast.sql`, `supabase/migrations/20261227232000_com_be_30_candidate_starvation_fix.sql`.

---

## DEC-2026-066 — Enquiry Follow-up & Assignment Deadline Reminders

- **Status:** Accepted (COM-BE-31, 2026-12-28)
- **Context:** Policy schemas and `reminder-engine.ts` already supported `enquiry_follow_up` and `assignment_deadline`, but candidate discovery, revalidation, `DomainReminderHandler` implementations, and worker event consumers were missing.
- **Decision:**
  1. Enable `enquiry_follow_up` (`at_due: true`, `member`, `in_app`) and `assignment_deadline` (`hours_before: [24]`, `student`, `in_app`) by default in `DEFAULT_REMINDER_POLICIES` and `private.default_reminder_policy()`.
  2. Reuse existing `enquiry.follow_up_due` for follow-ups (bounded 24h catch-up window, `member_id` with COM-BE-28 fallback, canonical `resource_type: 'enquiry'` action data).
  3. Add minimal typed event `academic.assignment_approaching` (separate from `academic.assignment_deadline_changed`) for assignment deadline reminders, excluding `submitted`/`evaluated` submissions per enrollment while keeping `returned` resubmissions eligible.
  4. Use `LEFT JOIN communication_settings`, non-`deferred` occurrence exclusion (starvation prevention), dynamic non-hardcoded titles for custom offsets, terminal `'dispatched'` / `'suppressed'` occurrence updates, and existing quiet-hours/external safety gates.
- **Consequences:** Existing and newly registered institutes automatically receive in-app enquiry follow-up and assignment deadline reminders when `COMMUNICATION_WORKER_ENABLED=true` and `COMMUNICATION_SCHEDULER_ENABLED=true`. External delivery remains pending COM-BE-37.
- **Affected files:** `src/modules/communication/settings/policy.ts`, `src/modules/communication/outbox/contracts.ts`, `src/modules/communication/reminders/enquiry-followup-reminders.ts`, `src/modules/communication/reminders/assignment-deadline-reminders.ts`, `src/modules/communication/notifications/student-lifecycle.handler.ts`, `src/modules/communication/notifications/academic-communication.handler.ts`, `src/modules/communication/worker/main.ts`, `supabase/migrations/20261228010000_com_be_31_followup_assignment_reminders.sql`.

---

## DEC-2026-067 — Legacy Trigger Migration, Holiday Deletion/Scope Events & Invitation Producer Decision

- **Status:** Accepted (COM-BE-32, 2026-12-28)
- **Context:** Four legacy `trg_sp_be19_*` triggers still inserted directly into `institute_notifications` bypassing communication policy and personal preferences; `academic.holiday_changed` omitted deletions and previously affected branches on scope changes; and `auth.member_invitation_issued` had a consumer without a producer.
- **Decision:**
  1. Migrate `trg_sp_be19_fee_agreement_notification` → `fees.agreement_available`, `trg_sp_be19_installment_notification` → `fees.installment_due_date_changed`, `trg_sp_be19_ranking_notification` → `ranking.published` (deduped per `ranking_id`), and `trg_sp_be19_reward_notification` → `reward.status_changed`, preserving existing `notification_type`, `event_key`, and `action_data` contracts.
  2. Extend `academic.holiday_changed` trigger/consumer for `DELETE` (`HOLIDAY_DELETED`) and branch scope narrowing/moves (`HOLIDAY_SCOPE_REMOVED`), carrying the prior branch scope in the immutable `idempotency_key` (no new table, no relaxed payload CHECK).
  3. Intentionally retain no producer for `auth.member_invitation_issued` because `create_institute_member_invitation` forbids `auth_id IS NOT NULL` (unlinked invitees cannot read in-app notifications prior to acceptance), while authentication invitation emails continue delivering independently.
- **Consequences:** All ordinary student/academic/fee/ranking/reward/holiday notifications now flow through the transactional outbox, effective policy engine, and personal preferences with zero duplicate old+new emission.
- **Affected files:** `src/modules/communication/outbox/contracts.ts`, `src/modules/communication/settings/policy.ts`, `src/modules/communication/notifications/fee-communication.handler.ts`, `src/modules/communication/notifications/academic-communication.handler.ts`, `supabase/migrations/20261228020000_com_be_32_missing_events_legacy_migration.sql`.

---

## DEC-2026-068 — System Template Catalog Completion & Authoritative SQL Template Rendering

- **Status:** Accepted (COM-BE-33, 2026-12-28)
- **Context:** Automatic notification handlers still constructed hardcoded titles/messages, 4 active `in_app` events lacked baseline system templates, student/guardian external channels had templates only for admission/fee reminder, and `TEMPLATE_VARIABLES` omitted canonical variables already used in DB templates (`due_at`, `reward_name`, etc.).
- **Decision:**
  1. Idempotently seed the 4 missing `in_app` templates plus baseline `email` (`use_layout: true`), `sms`, and `whatsapp` (`category: 'utility'`) templates for student/guardian communication without fabricating provider or DLT approval IDs.
  2. Sync `TEMPLATE_VARIABLES` with all seeded/canonical variables so customization and preview work cleanly.
  3. Add one small, deterministic PostgreSQL helper (`private.resolve_and_render_in_app_template()`) matching `resolver.service.ts` precedence (`institute` active → `system` active → safe default) and `renderer.ts` placeholder syntax, rejecting unresolved `{{`/`}}` placeholders and preserving immutability of activated versions and historical notifications.
  4. Wire all 4 SQL automatic notification handlers to resolve and render templates with authoritative DB variables while keeping external channels disabled and unapproved.
- **Consequences:** Institutes automatically get baseline system templates and can customize any supported template key without code changes; draft/disabled or broken templates never leak raw placeholders; external delivery remains gated on approvals and COM-BE-37.
- **Affected files:** `src/modules/communication/templates/variables.ts`, `supabase/migrations/20261228030000_com_be_33_system_templates_rendering.sql`.

---

## DEC-2026-069 — Category-Level Channel Preferences & Strict Top-Down Precedence

- **Status:** Accepted (COM-BE-34, 2026-12-28)
- **Context:** Institutes needed independent channel control per business category (e.g., fees email, enquiry in-app only) without creating new tables, breaking existing institutes that enabled global external flags before category channels existed, or allowing event/reminder overrides to bypass disabled higher layers.
- **Decision:**
  1. Add `category_channels jsonb NOT NULL DEFAULT '{}'::jsonb` to `public.communication_settings` with immutable validator `private.is_valid_category_channels(jsonb)` (`GRANT EXECUTE` to `service_role` only).
  2. Enforce strict top-down precedence across both TypeScript (`resolveCategoryChannels`, `policyRestriction`, `targeting.ts`, `event-recipients.service.ts`) and PostgreSQL (`private.effective_category_channel_enabled`, `private.is_in_app_recipient_eligible`, all 4 SQL notification handlers, and all reminder candidate/revalidation RPCs): `global channel AND category enabled AND (explicit category override ?? global channel)`.
  3. Unset category overrides inherit the global channel so unconfigured institutes stay `in_app`-only and legacy global external flags remain compatible.
  4. Expose effective `category_channels` alongside `overrides: { category_channels, events, reminders }` in `GET/PATCH /communication/settings`, and allow `null` to reset individual `category_channels` or `events` overrides back to inherited defaults.
- **Consequences:** Category preferences customize delivery cleanly without activating paid external channels, creating new tables, backfilling existing rows, or replaying suppressed history.
- **Affected files:** `src/modules/communication/settings/policy.ts`, `src/modules/communication/settings/settings.service.ts`, `src/modules/communication/settings/eligibility.service.ts`, `src/modules/communication/requests/targeting.ts`, `src/modules/communication/recipients/event-recipients.service.ts`, `src/types/supabase.ts`, `supabase/migrations/20261228040000_com_be_34_category_channel_preferences.sql`, `supabase/migrations/20261228041000_com_be_34_category_channels_grant_fix.sql`.

---

## DEC-2026-070 — Subscription & Operational Notifications, Opt-In Low-Credit Threshold & Expiry Sync

- **Status:** Accepted (COM-BE-36, 2026-12-28)
- **Context:** Subscription trial/expiry/renewal transitions, credit balance crossings, manual adjustments, provider invalidations, and terminal delivery failures lacked cohesive in-app notifications through the centralized communication engine.
- **Decision:**
  1. Add canonical `subscription` category (member-only, in-app default on, external off) and `subscription_expiry` reminder default (`days_before: [7, 1]`).
  2. Reuse `private.sync_owner_subscription_lifecycle()` via `service_sync_due_subscription_lifecycles()` in `CommunicationScheduler` rather than inventing a second status engine.
  3. Keep `low_credit_threshold_micro_paise` opt-in (`null` by default), serialize balance-crossing checks via `pg_advisory_xact_lock`, ignore `is_test = true` ledger entries, and expose only the ledger UUID on manual credit adjustments.
  4. Notify owners + `communication.settings.manage` admins only on operational→`invalid` provider transitions (new transition key per recovery cycle), and emit one request-level summary only after all deliveries reach terminal state with at least one actionable failure.
  5. Document that `subscription.payment_confirmed` has no independent subscription payment table in the current domain; Razorpay payments cover communication credit purchases only (COM-BE-18).
- **Consequences:** Subscription and operational alerts operate purely in-app (zero credits, no recursion loops, readable post-expiry via `requireSubscription: false`). Delivery reservation/settlement/release accounting remains in COM-BE-37.
- **Affected files:** `src/modules/communication/notifications/subscription-operational.handler.ts`, `src/modules/communication/reminders/subscription-expiry-reminders.ts`, `src/modules/communication/outbox/contracts.ts`, `src/modules/communication/scheduler/reminder-engine.ts`, `src/modules/communication/scheduler/scheduler.ts`, `src/modules/communication/settings/policy.ts`, `src/modules/communication/settings/settings.service.ts`, `src/modules/communication/templates/variables.ts`, `src/modules/communication/worker/main.ts`, `src/types/supabase.ts`, `supabase/migrations/20261228042000..20261228046000`.

---

## DEC-2026-070 — Keep External Provider Dispatch Disabled Until Delivery Accounting Is Connected

- **Status:** Accepted for COM-BE-37 implementation safety (2026-12-28)
- **Context:** Provider adapters and COM-BE-17 accounting RPCs exist, but request delivery generation and the delivery worker do not connect price snapshots, reservations, settlements or releases. Institute provider billing behavior is also not established.
- **Decision:** Keep real external provider dispatch disabled. Do not infer billable outcomes or release rules. Fail closed when a request recipient lacks the existing keyed consent destination hash. Simulated delivery remains available through its separate test path.
- **Consequences:** No real message can be sent without the missing accounting lifecycle and explicit provider-specific billing behavior. External automatic notifications remain unavailable while in-app notifications continue.
- **Affected files:** `src/modules/communication/deliveries/delivery-generation.service.ts`, `src/modules/communication/deliveries/delivery-worker.ts`, `src/modules/communication/accounting/accounting.service.ts`, `src/modules/communication/settings/consent.service.ts`.

---

## DEC-2026-071 — Prepare Managed Resend Email Without Enabling Dispatch

- **Status:** Accepted for COM-BE-41 (2026-12-28)
- **Context:** Manual communication requests need durable external email delivery records before COM-BE-42 pricing/reservation and COM-BE-43 provider-aware execution are complete. Existing delivery rows and the simulated-only worker can represent prepared but non-executable managed Resend deliveries.
- **Decision:** Permit manual request preparation only for StudentConnect-managed Resend email with an active remotely verified configured provider, active remotely verified assigned managed sender, enabled institute/channel/category policy, current valid contact and matching channel consent. Keep `available` dispatch status false, keep automatic external eligibility fail-closed, and keep all other non-simulated external channels unavailable. Create idempotent queued non-simulated delivery rows without price snapshots or reservations. Do not change the delivery worker or execution guard.
- **Consequences:** Prepared rows are not claimable by the simulated-only worker and managed rows without a usage reservation remain blocked by the execution guard. `external_delivery_enabled` stays false; provider billing/accounting and real dispatch remain pending COM-BE-42/43/44.
- **Affected files:** `src/modules/communication/requests/requests.service.ts`, `src/modules/communication/requests/targeting.ts`, `src/modules/communication/providers/resolver.service.ts`, `src/modules/communication/senders/resolver.service.ts`, `src/modules/communication/deliveries/delivery-generation.service.ts`.

---

## DEC-2026-072 — Managed Resend Acceptance Billing & Safe Reconciliation

- **Status:** Accepted for COM-BE-44 (2026-12-28)
- **Context:** Managed Resend execution has one reserved email-recipient unit per logical delivery, but accepted attempts, verified provider callbacks and existing COM-BE-17 settlement/release were not connected. A process interruption between provider execution, attempt persistence and accounting could otherwise leave the outcome unresolved or risk a duplicate send.
- **Decision:**
  1. Charge one reserved unit when authoritative Resend acceptance is established. `email.sent` establishes acceptance; delivered, delayed, bounced and complained events establish an already accepted message. Later delivery status does not charge again or reverse settlement.
  2. Preserve the existing allowance-first reservation and COM-BE-17 settlement/release RPCs. Retryable provider rejection reuses the same reservation; unknown outcomes retain it and are never blindly retried. There is no timeout-based automatic settlement or refund.
  3. Release only for a documented terminal Resend API rejection with no accepted/unresolved attempt, or a small allowlist of pre-execution terminal reasons with no attempt history. Delivery status alone is not release evidence. Mismatched or conflicting financial evidence fails closed.
  4. Enqueue reconciliation in the shared outbox within the same transaction as managed Resend attempt completion. Use Resend's delivery UUID tag for verified webhook correlation only when provider configuration and recipient match uniquely. Existing provider-message matching and webhook signature verification remain required.
  5. Keep simulation ledger scope separate, keep institute-owned providers/in-app/authentication mail outside this policy, and keep real dispatch hardcoded off.
- **Consequences:** Accounting retries do not re-execute provider I/O. A failed settlement remains retryable from durable attempt/webhook evidence. Provider acceptance is distinct from inbox delivery; excess provider costs are not automatically charged.
- **Affected files:** `supabase/migrations/20261228048000_com_be_44_delivery_accounting_reconciliation.sql`, `src/modules/communication/deliveries/email/resend-adapter.ts`, `src/modules/communication/webhooks/provider-webhooks.service.ts`, `src/modules/communication/webhooks/provider-event.handler.ts`, `src/modules/communication/outbox/contracts.ts`, `src/modules/communication/deliveries/delivery-worker.ts`.

---

## DEC-2026-073 — Opt-In Automatic Business Event Email

- **Status:** Accepted; fee reminder path implemented locally for COM-BE-45A, broader approved scope requires event-specific integration (2026-12-29)
- **Context:** Existing business events already have stable outbox identities and policy-gated in-app consumers. Automatic email additionally needs an event-level institute opt-in and a durable handoff to existing managed request, delivery, reservation and worker records. The product owner approved admissions/enrollment, student lifecycle and batch changes, fee payments/reminders, academic scheduling, attendance, examinations/results, holidays and institute announcements for opt-in managed email.
- **Decision:**
  1. Approve opt-in automatic managed email for existing events in these domains: admissions/enrollment, student lifecycle and batch changes, fee payments and reminders, academic scheduling, attendance, examinations/results, holidays and institute announcements. Do not create event keys or producers to fill gaps. Each event must have an existing producer, consumer, recipient rule and active approved email template before it is eligible. Keep each event disabled by default; the existing event override must explicitly enable `email` for its resolved recipient class, along with global/category policy, managed entitlement, contact, preference and consent checks.
  2. Reuse `communication_requests` (`request_type = automated`), `audience_criteria.automatic_source`, existing outbox identities, recipient snapshots, delivery idempotency, reservations and COM-BE-44 reconciliation. Event-specific source identity must form a deterministic idempotency key and be validated against the tenant-owned outbox event before claim and attempt start.
  3. Prepare automatic email through the existing request path before or alongside the existing in-app consumer without weakening its transaction boundary. Retry must reuse the same request, delivery and reservation. Email preparation failure must not duplicate or roll back an already committed in-app notification; transient failures remain retryable and current policy/eligibility blocks fail closed.
  4. Revalidate current event relevance, recipient eligibility, preference, consent, provider/sender and accounting before execution. Keep real external dispatch hardcoded off. SMS and WhatsApp remain blocked.
  5. The approved scope does not itself enable any institute policy or grant consent. Events without a complete existing producer/consumer/recipient/template contract remain blocked until that minimum integration is implemented and verified.
- **Consequences:** The fee reminder implementation remains the reference path. Existing fee schedules and in-app behavior remain authoritative. No new request, queue, ledger or source table is approved; event-specific integration must reuse existing records. Migration `20261228049000` currently validates only the fee reminder source, so broader event claim validation is a required implementation extension before those events can dispatch.
- **Affected files:** `src/modules/communication/reminders/fee-installment-email.ts`, `src/modules/communication/notifications/fee-communication.handler.ts`, `src/modules/communication/requests/requests.service.ts`, `src/modules/communication/settings/eligibility.service.ts`, `src/modules/communication/deliveries/managed-resend-execution.service.ts`, `supabase/migrations/20261228049000_com_be_45a_automatic_fee_reminder_email.sql`.

---

## DEC-2026-074 — Approved Commercial Subscription Model & Backend Alignment

- **Status:** Accepted (SUB-BE-01, 2026-12-30); specification only
- **Context:** Product ownership approved a new commercial subscription model, resource limits, complete feature access, communication allowances, and lifecycle/access behavior. Existing subscription architecture is reusable, but earlier policy values and the current catalog differ.
- **Decision:** Adopt [`features/sub-be-01-approved-subscription-specification.md`](features/sub-be-01-approved-subscription-specification.md) as the authoritative product policy. Approved paid offers are Starter ₹14,999/year, Growth ₹29,999/year and Professional ₹59,999/year, GST-exclusive, plus a separate 30-day no-card free trial. All plans allow one institute per owner, enable all application feature groups, and differ only in approved capacities and communication allowances. Use the existing database-driven versioned catalog, owner-level subscription and entitlement architecture. Monthly internal interval support may remain, but monthly commercial plans are not offered. Preserve earlier decision records as history; this decision supersedes their conflicting trial duration, commercial interval, entitlement and lifecycle policy values.
- **Consequences:** Current trial configuration (14 days and limited entitlements) is not aligned. Existing catalog and subscription tables/RPCs remain the implementation base. New quotas, one-time trial email allowance, trial-to-paid scheduling, read-only expired access, website suspension, and SaaS billing require separately scoped implementation. Unresolved counting, financial, downgrade and tax policy details listed in the specification must not be invented during implementation.
- **Affected files:** `docs/DECISIONS.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/features/sub-be-01-approved-subscription-specification.md`.
- **Supersedes:** Conflicting *commercial policy* clauses in `DEC-2026-011` and prior subscription specs; does not supersede its owner-level architecture, tenant isolation or database integrity decisions.

---

## DEC-2026-075 — Expose Independent Trial Semantics in the Public Plan API

- **Status:** Accepted for SUB-BE-03 implementation (2026-12-30)
- **Context:** The existing plan-version schema stores only `monthly` and `annual` billing intervals. The trial must use the schema-supported internal interval while public consumers must not mistake a no-card 30-day trial for an annual paid subscription.
- **Decision:** Preserve the database enum and internal subscription snapshot. Public plan versions identify `plan_type: "trial"` and project `billing_interval: "trial"`; paid plans continue to expose `plan_type: "paid"` with their existing interval. Public paid interval filters exclude the trial. Subscription history resolves the legacy version 1 trial name from its version's 14-day term, while new trial claims display the current `30-Day Free Trial` identity.
- **Consequences:** This is an additive public response field and a corrected public trial interval projection. Existing paid projections and historical subscription terms remain unchanged.
- **Affected files:** `supabase/migrations/20261230110000_sub_be_03_independent_30_day_trial.sql`, `supabase/migrations/20261230110001_sub_be_03_trial_successor_scheduling.sql`, `src/modules/platform/plans/plans.types.ts`, `src/modules/platform/plans/plans.repository.ts`, `src/modules/platform/subscriptions/subscriptions.repository.ts`, `docs/api/plans.md`, and `tests/platform-plans.integration.test.ts`.
