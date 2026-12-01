# Project State

## Current Phase

Foundation database schema implementation.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions (`DEC-2026-001` through `DEC-2026-004`).
- Agent instructions and development workflow.
- Backend repository cleanup.
- Institute Foundation SQL migrations authored (12 tables, constraints, indexes, triggers, grants, and RLS policies in `supabase/migrations/`).

## Implementation Status

- Existing backend boilerplate retained (`npm run typecheck`, `lint`, `build`, `test` passing).
- Previous business implementation superseded.
- Institute Foundation SQL migrations authored (`supabase/migrations/20261201160000`–`20261201160400`); live DB execution and RLS verification pending local Docker/Postgres environment.
- Business module implementation pending.

## Current Task

Verify Institute Foundation SQL migrations against an isolated local PostgreSQL / Supabase database.

## Pending

- Local Docker / isolated PostgreSQL verification of the 5 Institute Foundation migrations (constraints, deferred owner/branch triggers, and RLS).
- Initial roles and permissions catalog seeding (`institute_permissions`).
- Authentication and session management (`institute_auth`, JWT minting, refresh rotation).
- Institute onboarding RPC and workspace selection.
- Development execution planning in Linear.

## Next Action

Start Docker and run `supabase init` / `supabase start` (or an isolated test PostgreSQL database) to execute and verify the Foundation migrations before implementing `institute_permissions` seeding and authentication/onboarding modules.

## Blockers

- Live database execution and RLS verification are blocked locally until Docker is running (or an isolated test PostgreSQL database is configured); remote Supabase migrations must not be applied without explicit approval.
- Downstream module features remain gated on their respective pending decisions in `DECISIONS.md` and `01-foundation.md`.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
