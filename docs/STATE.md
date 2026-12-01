# Project State

## Current Phase

Technical foundation planning.

## Completed

- Product scope and business requirements.
- Backend architecture.
- Eight business domain specifications.
- Database architecture and 85 logical table specifications.
- Architecture decisions.
- Agent instructions and development workflow.
- Backend repository cleanup.
- Database client and transaction layer (`pg` + Drizzle ORM in `src/config/db.ts`), integration layout under `src/config/`, and removal of legacy `src/shared/`.

## Implementation Status

- Existing backend boilerplate retained with `pg` + Drizzle transaction/RLS helpers wired in `src/config/db.ts`.
- Previous business implementation superseded.
- New database migrations pending.
- Business module implementation pending.

## Current Task

Finalize remaining foundation technical decisions (auth/session, RLS helpers, UUIDv7/migration workflow, initial roles/permissions) and connect live dev `DATABASE_URL`.

## Pending

- Authentication and session management (`*_auth`, JWT/refresh tokens, `argon2`).
- RLS helper functions and restricted database role setup.
- UUIDv7 generation and SQL migration runner workflow.
- Initial roles and permissions.
- Development execution planning in Linear.

## Next Action

Add `DATABASE_URL` to `.env`, finalize auth/RLS/UUIDv7/migration decisions, and implement the foundation SQL migrations.

## Blockers

Core technical decisions remain unresolved. Do not implement dependent features until applicable decisions are approved.

## Maintenance

Update this document after each completed task.

Keep only current progress, active blockers and the next actionable task. Historical changes belong in `CHANGELOG.md`.
