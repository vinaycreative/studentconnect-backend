# Architecture Decisions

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

Do not duplicate existing specifications. Preserve historical decisions and update affected authoritative documents when approving changes.
