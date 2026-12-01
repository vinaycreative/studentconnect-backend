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

- Authentication credentials, JWT/session issuance, rotation and MFA.
- RLS policy helper functions and restricted database role enforcement.
- UUIDv7 generation and SQL migration runner workflow.
- Initial roles and permissions.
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

### DEC-2026-001 — PostgreSQL Client, Drizzle ORM and Integration Layout

- **Date:** 2026-12-01
- **Status:** Approved
- **Decision:** Use `pg` (`Pool`) with Drizzle ORM (`drizzle-orm/node-postgres`) for PostgreSQL queries, ACID transactions, row-level locking and transaction-local RLS context (`set_config(..., true)` / `SET LOCAL ROLE`). Place all infrastructure and external integration setup (`env.ts`, `db.ts`, `logger.ts`, `supabase.ts` for non-auth Storage/platform use) under `src/config/`, place Drizzle table schemas under `src/db/schema/`, remove `src/shared/`, and keep `supabase/migrations/` as the authoritative SQL migration source. Custom authentication (`*_auth` / `*_auth_sessions` with `argon2`) is used instead of Supabase Auth.
- **Reason:** `@supabase/supabase-js` PostgREST calls do not support multi-statement ACID transactions, `SELECT ... FOR UPDATE` locks, or deferred constraints required by the approved architecture, while Drizzle + `pg` provides typed queries alongside full SQL migration control against live Supabase PostgreSQL without Docker.
- **Affected files:** `package.json`, `src/config/`, `src/db/schema/`, `src/types/`, `src/server.ts`, `src/middleware/error.middleware.ts`, `docs/ARCHITECTURE.md`, `.env.example`

### DEC-YYYY-NNN — Title

- **Date:**
- **Status:** Proposed / Approved / Superseded
- **Decision:**
- **Reason:**
- **Affected files:**
- **Supersedes:** If applicable.

Do not duplicate existing specifications. Preserve historical decisions and update affected authoritative documents when approving changes.
