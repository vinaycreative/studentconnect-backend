# Feature: institute-foundation-schema

- **Status:** Complete
- **Branch:** refactor/clean-backend-foundation
- **Owner/session:** Foundation schema implementation

## Goal & scope
- Outcome: Implement the 12 Institute Foundation database tables, constraints, indexes, relationships, integrity triggers, least-privilege role grants, and RLS policies as ordered imperative SQL migrations in `supabase/migrations/`.
- In scope:
  - `private` schema + `private.set_updated_at()` trigger function.
  - Global Foundation tables: `institute_auth`, `institute_auth_sessions`, `institute_permissions`.
  - Tenant Foundation tables: `institutes`, `institute_branches`, `institute_members`, `institute_employees`, `institute_professors`, `institute_roles`, `institute_role_permissions`, `institute_member_roles`, `institute_member_branches`.
  - Staged circular `institutes.owner_member_id` deferred composite FK and lifecycle constraint triggers (active owner invariant, active default branch invariant).
  - RLS policies and `anon` / `authenticated` / `service_role` privileges aligned with `DEC-2026-002`.
- Out of scope:
  - `institute_permissions` catalog seeding and predefined role creation (deferred per `DEC-2026-004`).
  - Onboarding / auth / RBAC Express endpoints and RPCs.
  - Platform subscription tables (`07-platform.md`).
  - Applying migrations to the remote Supabase database.

## Contracts (only applicable entries)
- Auth/authorization:
  - Backend-minted Supabase-compatible JWTs (`role = 'authenticated'`, `sub = institute_auth.id`, `app_metadata.actor_type = 'institute'`, optional `app_metadata.institute_id`).
  - `anon` has no table privileges on Foundation tables.
  - `authenticated` has column-restricted `SELECT` (excluding `password_hash` and `refresh_token_hash`) on own `institute_auth` / `institute_auth_sessions` rows, read-only `SELECT` on `institute_permissions`, and membership-scoped RLS access on tenant tables (with owner-or-permission-gated writes).
- Data:
  - 6 ordered migration files in `supabase/migrations/` following the dependency order in `docs/database/01-foundation.md` §16.
  - Composite tenant-aware FKs `(institute_id, <entity_id>)`.
  - Application-generated UUIDv7 primary keys with `gen_random_uuid()` DB fallback.
  - Typed Supabase client in `src/config/db.ts` using generated `Database` types in `src/types/supabase.ts`.

## Acceptance criteria & verification
| ID    | Observable result                                                                    | Test / evidence                                                                                              | Status   |
| ----- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | -------- |
| AC-01 | All 12 Foundation tables, columns, defaults, and checks match `01-foundation.md`     | Applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`, PG 17.12) and verified via `list_tables`                | Verified |
| AC-02 | Migration sequence resolves circular `institutes` ↔ `institute_members` FK cleanly   | Rolled-back transactional `execute_sql` verification of onboarding, cross-tenant FK, and triggers            | Verified |
| AC-03 | RLS enabled on all 12 tables with least-privilege grants and `initPlan` optimization | `get_advisors` (`security` & `performance`: 0 issues on Foundation objects) + rolled-back RLS role test      | Verified |
| AC-04 | Typed Supabase config and generated `Database` types compile cleanly                 | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (7/7 pass)                                  | Verified |
| AC-05 | Migrations execute cleanly on target Supabase database                               | Applied migrations `20261201103634`–`20261201103825` to `ghgspbdhbwkqrkcagtvo` with user approval           | Verified |

## Plan / checkpoints
- [x] Record approved technical decisions in `docs/DECISIONS.md`
- [x] Author and apply ordered Foundation SQL migrations in `supabase/migrations/`
- [x] Verify schema, constraints, triggers, RLS, and advisors on `studentconnect` (`ghgspbdhbwkqrkcagtvo`)
- [x] Generate `src/types/supabase.ts` and create typed `src/config/db.ts`
- [x] Run project verification commands (`typecheck`, `lint`, `build`, `test`)
- [x] Update `docs/database/STANDARDS.md`, `docs/database/01-foundation.md`, `docs/STATE.md`, and `docs/CHANGELOG.md`

## Handoff (if incomplete)
- Complete. All acceptance criteria verified.
