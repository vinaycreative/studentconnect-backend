# Decisions

Only meaningful approved scope, architecture, security, data-contract and operational choices go here. Do not log routine code edits. `PROJECT.md` describes product requirements; this file records decisions with reasons.

## Active index
| ID | Decision | Status |
| --- | --- | --- |
| D-001 | Framework Architecture Selection: Express 5 Modular Monolith | Approved |
| D-002 | Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID | Superseded / Pending Reconciliation |
| D-003 | CRM Authentication & Institute Identity System | Superseded |

## Entries

### D-001 — Framework Architecture Selection: Express 5 Modular Monolith (2026-11-23)
- **Status:** Approved
- **Context:** The repository is scaffolded as `agentic-express-supabase-starter` using Express 5, strict TypeScript, Zod, and Pino with a modular monolith structure. The project overview document mentioned NestJS. The user explicitly chose Option A (Express 5 modular monolith).
- **Decision:** Build StudentConnect backend as an Express 5 modular monolith conforming to `AGENTS.md` and `docs/ARCHITECTURE.md`. Modules follow a clear route -> controller -> service -> repository separation with Zod boundary validation and request-scoped Supabase client calls.
- **Alternatives:** NestJS framework migration (rejected by user in favor of the lightweight, established Express 5 starter).
- **Impact:** Eliminates heavy DI/decorator overhead while providing strict TypeScript boundaries and full compliance with repository agent workflow contracts.

### D-002 — Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID (2026-11-23)
- **Status:** Superseded / Pending Reconciliation
- **Context:** StudentConnect requires strict tenant isolation so coaching institutes never access or view another institute's data across CRM, Student Portal, Website Engine, or API.
- **Decision:** Implement a pooled shared database architecture with PostgreSQL Row Level Security (RLS) on all tenant-owned tables using `institute_id UUID NOT NULL REFERENCES institutes(id)`. Tenant identity is extracted from authenticated Supabase Auth tokens and enforced at the database policy level using request-scoped Supabase clients (`src/shared/supabase.ts`), never caller-supplied IDs.
- **Alternatives:** Database-per-tenant (prohibitive cost and connection pooling overhead for hundreds of institutes); Schema-per-tenant (complex Postgres migration management across schemas).
- **Impact:** Previous implementation superseded. Multi-tenancy and data isolation model pending reconciliation with the finalized logical database architecture specifications.

### D-003 — CRM Authentication & Institute Identity System (2026-11-23)
- **Status:** Superseded
- **Context:** StudentConnect CRM requires a dedicated, single-entry authentication and identity system. Supabase is used for PostgreSQL, not Supabase Auth for CRM authentication. Users log in with login ID or email and password; no institute code field exists on the login form. Multi-institute users select tenant context post-authentication.
- **Decision:** 
  1. Internal IDs are PostgreSQL UUIDs; human-readable institute codes (`[initials][city_code][sequence]`, e.g. `ACPUN001`) and employee login IDs (`[institute_code]E[sequence]`, e.g. `ACPUN001E001`) are stable, globally unique, concurrency-safely allocated, and immutable once issued.
  2. Passwords hashed using Argon2id with strict length and common-passwords validation.
  3. Opaque server-side sessions stored as SHA-256 hashes in `auth_sessions`, issued via HttpOnly/Secure/SameSite cookies (`sc_session`) with Bearer header fallback for API clients.
  4. Logical separation of concerns: Authentication (who the user is), Tenant Resolution (which institute context is active), and Authorization (role/permission checking).
- **Alternatives:** Long-lived JWTs (rejected in favor of revocable opaque sessions); Supabase Auth for CRM (rejected in favor of dedicated PostgreSQL-backed identity model specified for CRM).
- **Impact:** Superseded. The previous implementation was developed before product requirements and database architecture were finalized and has been removed as part of the clean foundation reset. New authentication and identity architecture will be provided via separate approved specifications.
