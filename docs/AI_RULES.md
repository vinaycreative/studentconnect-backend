# AI Rules

## Context Management

- Load only task-relevant files and specifications.
- Inspect existing code before proposing changes.
- Never assume undocumented business or technical requirements.

## Code Quality

- Follow existing architecture, conventions and TypeScript strict mode.
- Reuse existing utilities before introducing abstractions.
- Keep implementations simple, maintainable and production-ready.
- Avoid duplicate logic, dead code and unrelated refactoring.
- Validate external inputs and handle errors consistently.
- Put external service config in dedicated per-service files under `src/config/<service>.ts` (validated via `src/config/env.ts`); see `docs/WORKFLOW.md` §3.

## Security and Data Integrity

- Enforce tenant isolation, permissions, branch access and entitlements.
- Never bypass authorization, RLS or database constraints.
- Use real transactions for atomic business operations.
- Never expose credentials, secrets or sensitive information.
- Follow approved database standards.

## Approval Required

Obtain explicit approval before:

- Changing architecture or database structures.
- Introducing dependencies or external services.
- Modifying authentication or security strategies.
- Performing destructive operations or remote migrations.
- Committing, pushing or merging Git changes.

## Verification

- Run applicable tests, type checks and lint checks.
- Unit tests use `npm run test:unit`; database-backed tests use the guarded isolated Supabase project (`npm run test:db:start`, then `npm run test:integration` or `npm test`). Never target the normal development database with integration fixtures or cleanup.
- Direct Vitest integration runs require `TEST_MODE=isolated`; config and setup guards verify the dedicated API/database and test-only marker before clients or fixtures load. Do not bypass these guards with manual environment or database-client setup.
- Verify database-sensitive behavior against an isolated database.
- Never fabricate test results or implementation status.
- Report failures, blockers and unresolved requirements.

## Documentation

- Maintain one authoritative source for each responsibility.
- Update only affected specifications.
- Record significant architectural changes in `DECISIONS.md`.
- Maintain implementation progress in `STATE.md`.
- Keep documentation concise and avoid duplication.
