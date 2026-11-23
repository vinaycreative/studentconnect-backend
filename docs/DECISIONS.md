# Decisions

Only meaningful approved scope, architecture, security, data-contract and operational choices go here. Do not log routine code edits. `PROJECT.md` describes product requirements; this file records decisions with reasons.

## Active index
| ID | Decision | Status |
| --- | --- | --- |
| D-001 | Framework Architecture Selection: Express 5 vs NestJS | Pending Approval |
| D-002 | Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID | Proposed |

## Entries

### D-001 — Framework Architecture Selection: Express 5 vs NestJS (2026-11-23)
- **Status:** Pending Approval
- **Context:** The repository is scaffolded as `agentic-express-supabase-starter` using Express 5, strict TypeScript, Zod, and Pino with a modular monolith structure. The user's project overview document specified NestJS under the technology stack and initial development goal.
- **Decision:** Recommend maintaining the lightweight Express 5 modular monolith foundation already established in the repository (which conforms strictly to `AGENTS.md`, `docs/ARCHITECTURE.md`, and clean route/controller/service/repository separation without heavy DI boilerplate), while requesting explicit developer approval before any framework migration or continuation.
- **Alternatives:** Migrating the starter to NestJS (replacing `package.json`, module decorators, dependency injection container, and rewriting architecture conventions).
- **Impact:** Sets the programming model, module layout, and HTTP boundary conventions for all upcoming modules.

### D-002 — Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID (2026-11-23)
- **Status:** Proposed
- **Context:** StudentConnect requires strict tenant isolation so coaching institutes never access or view another institute's data across CRM, Student Portal, Website Engine, or API.
- **Decision:** Implement a pooled shared database architecture with PostgreSQL Row Level Security (RLS) on all tenant-owned tables using `institute_id UUID NOT NULL REFERENCES institutes(id)`. Tenant identity is extracted from authenticated Supabase Auth tokens and enforced at the database policy level using request-scoped Supabase clients (`src/shared/supabase.ts`), never caller-supplied IDs.
- **Alternatives:** Database-per-tenant (prohibitive cost and connection pooling overhead for hundreds of institutes); Schema-per-tenant (complex Postgres migration management across schemas).
- **Impact:** Every database migration must include `institute_id` columns, foreign key constraints, indexes, and non-bypassable RLS policies.
