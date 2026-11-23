# Decisions

Only meaningful approved scope, architecture, security, data-contract and operational choices go here. Do not log routine code edits. `PROJECT.md` describes product requirements; this file records decisions with reasons.

## Active index
| ID | Decision | Status |
| --- | --- | --- |
| D-001 | Framework Architecture Selection: Express 5 Modular Monolith | Approved |
| D-002 | Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID | Approved |

## Entries

### D-001 — Framework Architecture Selection: Express 5 Modular Monolith (2026-11-23)
- **Status:** Approved
- **Context:** The repository is scaffolded as `agentic-express-supabase-starter` using Express 5, strict TypeScript, Zod, and Pino with a modular monolith structure. The project overview document mentioned NestJS. The user explicitly chose Option A (Express 5 modular monolith).
- **Decision:** Build StudentConnect backend as an Express 5 modular monolith conforming to `AGENTS.md` and `docs/ARCHITECTURE.md`. Modules follow a clear route -> controller -> service -> repository separation with Zod boundary validation and request-scoped Supabase client calls.
- **Alternatives:** NestJS framework migration (rejected by user in favor of the lightweight, established Express 5 starter).
- **Impact:** Eliminates heavy DI/decorator overhead while providing strict TypeScript boundaries and full compliance with repository agent workflow contracts.

### D-002 — Multi-Tenant Data Isolation Strategy: Supabase RLS + Institute ID (2026-11-23)
- **Status:** Approved
- **Context:** StudentConnect requires strict tenant isolation so coaching institutes never access or view another institute's data across CRM, Student Portal, Website Engine, or API.
- **Decision:** Implement a pooled shared database architecture with PostgreSQL Row Level Security (RLS) on all tenant-owned tables using `institute_id UUID NOT NULL REFERENCES institutes(id)`. Tenant identity is extracted from authenticated Supabase Auth tokens and enforced at the database policy level using request-scoped Supabase clients (`src/shared/supabase.ts`), never caller-supplied IDs.
- **Alternatives:** Database-per-tenant (prohibitive cost and connection pooling overhead for hundreds of institutes); Schema-per-tenant (complex Postgres migration management across schemas).
- **Impact:** Every database migration must include `institute_id` columns, foreign key constraints, indexes, and non-bypassable RLS policies.
