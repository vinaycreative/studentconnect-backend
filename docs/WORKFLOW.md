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

## 4. Verify

- Run applicable type checks, lint checks and tests.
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
