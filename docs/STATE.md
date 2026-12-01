# Project State

## Current Phase

Institute Foundation implementation.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions (`DEC-2026-001` through `DEC-2026-004`).
- Agent instructions and development workflow.
- Backend repository cleanup.
- Institute Foundation SQL migrations implemented, applied to `studentconnect` (`ghgspbdhbwkqrkcagtvo`), and verified (12 tables, constraints, triggers, grants, RLS, and advisors).
- Typed Supabase database configuration (`src/config/db.ts`, `src/config/env.ts`) and generated types (`src/types/supabase.ts`).
- Institute Authentication module (`src/modules/auth/institute/`) and reusable `requireInstituteAuth` middleware (`src/middleware/institute-auth.middleware.ts`) implemented and verified against live Supabase (`DEC-2026-005`).

## Implementation Status

- Existing backend boilerplate retained (`npm run typecheck`, `lint`, `build`, `test` passing).
- Institute Foundation database schema live on `studentconnect` (`ghgspbdhbwkqrkcagtvo`, migrations `20261201103634`–`20261201103825`) with generated TypeScript types in `src/types/supabase.ts`.
- Institute Authentication endpoints active at `/v1/auth/institute/*` (`register`, `verify`, `resend-verification`, `login`, `refresh`, `logout`, `me`, `sessions`, `change-password`).

## Current Task

Seed initial `institute_permissions` catalog and implement Institute Onboarding RPC & workspace selection.

## Pending

- Initial roles and permissions catalog seeding (`institute_permissions` and predefined system roles).
- Institute onboarding RPC and workspace selection.
- Subsequent domain schemas (`02-academic-structure.md`, core `07-platform.md` entities).
- Development execution planning in Linear.

## Next Action

Finalize and seed the initial `institute_permissions` catalog and predefined role templates, then implement the atomic `onboard_institute` PostgreSQL RPC and workspace selection.

## Blockers

- Downstream onboarding/RBAC/platform modules require resolving their remaining pending decisions in `DECISIONS.md` and `01-foundation.md` (permission catalog keys, initial subscription provisioning).
- Remote database migrations continue to require explicit approval before execution.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
