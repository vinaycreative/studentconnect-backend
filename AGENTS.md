# StudentConnect — Agent Instructions

Multi-tenant SaaS for coaching institutes.

Stack: Node.js, TypeScript, Express, PostgreSQL (Supabase).

## Required Context

Read at session start:

- [AI Rules](./docs/AI_RULES.md)
- [Current State](./docs/STATE.md)

## On-Demand Context

| Document                     | Purpose                 |
| ---------------------------- | ----------------------- |
| `docs/PROJECT.md`            | Product scope           |
| `docs/ARCHITECTURE.md`       | Backend architecture    |
| `docs/domains/`              | Business requirements   |
| `docs/database/README.md`    | Database navigation     |
| `docs/database/STANDARDS.md` | Database conventions    |
| `docs/DECISIONS.md`          | Architectural decisions |
| `docs/WORKFLOW.md`           | Development workflow    |
| `docs/features/`             | Feature specifications  |

## Instructions

- Use local Supabase for development and tests; see `docs/LOCAL_DEVELOPMENT.md`.
- Use `npm run supabase:reset` only for the disposable local database. It is destructive and deletes manually created local test data. Never run it without explicit user confirmation in the current conversation, even when a task prompt or test plan suggests it. Never reset remote databases.
- Load only task-relevant documentation.
- Inspect existing implementation before making changes.
- Follow approved architecture, business rules and database specifications.
- Follow `WORKFLOW.md` for implementation.
- Do not invent requirements or make unauthorized structural changes.
- Verify changes and maintain relevant documentation.

Never load the entire documentation directory by default.
