# Development Workflow

## 1. Understand

- Read the assigned task and current implementation state.
- Load relevant domain and database specifications.
- Inspect existing code and dependencies.
- Identify unresolved requirements and blockers.

## 2. Plan

- Create a dedicated feature branch (e.g., `feat/<slug>`) before starting implementation.
- Name new Supabase migrations with the next monotonically increasing numeric version after the latest existing version, followed by a descriptive slug (for example, `<latest+1>_be01_timetable_lecture_management.sql`). Never rename historical migrations.
- Define implementation scope and acceptance criteria.
- Create or update the relevant feature specification using `features/_TEMPLATE.md`.
- Identify affected modules, migrations, APIs and tests.
- Resolve required decisions and obtain necessary approvals.

## 3. Implement

- Follow approved specifications and `AI_RULES.md`.
- Implement changes in dependency order.
- Keep changes limited to the approved scope.
- Do not implement unrelated future features.
- **External service configuration:** When adding or integrating any external service or provider, create a dedicated per-service config file under `src/config/<service>.ts` (for example, `src/config/resend.ts`, `src/config/msg91.ts`, `src/config/meta-cloud.ts`) rather than scattering endpoints/defaults inside adapters or putting every service into a single file.
  - Register and validate any corresponding environment variables in `src/config/env.ts` and add safe placeholders in `.env.example` (never commit real secrets).
  - For multi-tenant providers (e.g., communication providers), keep live runtime credentials strictly in encrypted DB storage (`communication_provider_configs`); `src/config/<service>.ts` holds endpoints, defaults, timeouts, and optional platform-only `bootstrap*` provisioning references — never silently fall back to env credentials at runtime.
  - Adapters and services must import their endpoints/defaults from `src/config/<service>.ts` and expose a small typed client/factory function there (following `src/config/db.ts`, e.g., `resendClient(apiKey)`, `msg91Client(authKey)`) so callers reuse one centralized helper with bounded timeouts and auth headers (passing explicit per-tenant credentials for multi-tenant providers, with no implicit env fallback). Do not refactor unrelated existing services unless requested.

## 4. Verify

- Run applicable type checks, lint checks and tests.
- Run unit tests with `npm run test:unit`. Start the guarded isolated Supabase stack with `npm run test:db:start` before database-backed tests; use `npm run test:integration` or `npm test`. Never point fixtures or cleanup at the normal development database.
- Direct Vitest integration runs must set `TEST_MODE=isolated`; config and setup guards verify the dedicated API/database and test-only marker before clients or fixtures load.
- Verify database constraints, authorization and transaction behavior where affected.
- Check implementation against acceptance criteria.
- Resolve failures or explicitly document blockers.

## 5. Document

- Update the feature specification.
- Update affected domain or database specifications if approved changes occurred.
- Record significant decisions in `DECISIONS.md`.
- Update `STATE.md` and `CHANGELOG.md`.

## 6. Handoff

Report:

- Completed work.
- Verification results.
- Remaining blockers.
- Next actionable task.

Follow approval restrictions in `AI_RULES.md`.

A task is complete only when its acceptance criteria are satisfied and applicable verification succeeds.
