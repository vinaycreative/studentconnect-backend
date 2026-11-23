# Backend AI Workflow

**Goal:** Developer provides intent; agent performs bounded discovery, correct implementation, verification, and concise persistent handoff. The developer should not need to micromanage Markdown.

## Bootstrap: three stages

1. **Project Understanding**: inspect repository; populate `PROJECT.md` from developer requirements, choose auth/tenancy and relevant integrations, identify unknowns; no domain implementation. Update `STATE.md`.

### README Synchronization

After Project Understanding is completed:

- Automatically update README.md using the approved
  project information from PROJECT.md.
- Replace generic starter-template descriptions with
  the actual project name, purpose, and overview.
- Include the confirmed tech stack, project structure,
  setup instructions, and available development commands.
- Document required environment variable names without
  exposing secrets.
- Never invent features, commands, or configuration.
- Mark unimplemented features as planned, not completed.
- Keep README.md updated when major features, setup
  instructions, or architecture changes occur.
- Do not duplicate detailed requirements from PROJECT.md.

2. **Foundation Setup**: validate env strategy and CI, decide first domain modules/migrations, inspect selected architecture patterns, implement only approved prerequisites. Do not install optional queues or libraries by default.
3. **Backend Readiness**: run typecheck/lint/tests; test configured auth/RLS against a **development/test** Supabase instance where relevant, document remaining security gaps; mark READY only when checks actually pass.

## Task size and path

- **Trivial** (typo, isolated config): inspect relevant source -> minimal change -> specific check; no feature doc.
- **Small bug**: reproduce -> identify root cause -> fix -> regression test -> check. Update `STATE.md` only if left unfinished.
- **New feature / multi-session**: inspect -> create `docs/features/<slug>.md` from template -> define acceptance criteria, data/access contract -> impact check -> approval if protected -> implement in thin slices -> verify -> close feature doc and log completion.
- **Architecture / data / security change**: inspect dependencies and decisions -> written impact and rollback -> explicit approval for protected operations -> implement and verify -> record decision.

## Git Branch Management

Before making changes:

1. Inspect the current branch and working tree.
2. Read the active task and branch from STATE.md.
3. Reuse the current branch when continuing related work.
4. Create a new branch for independent features, APIs,
   significant fixes, refactors, or security changes.
5. Minor changes may remain on the active branch when
   they belong to the same task.
6. Never branch automatically if unrelated uncommitted
   changes could be disturbed. Ask first.
7. Never commit, push, merge, reset, stash, or delete
   work without explicit authorization.
8. Record the working branch in STATE.md.

Branch naming:

- feat/<short-description>
- fix/<short-description>
- refactor/<short-description>
- perf/<short-description>
- docs/<short-description>
- chore/<short-description>

Always follow existing repository branching conventions
when they differ from these defaults.

## Dependency Management

- During project setup, automatically install existing dependencies.
- Use npm ci when a valid package-lock.json exists.
- Otherwise, use npm install.
- Never install dependencies blindly.
- Before adding a package, check existing alternatives.
- Ask for approval before introducing new dependencies.
- Use versions compatible with the current project.
- Never install packages globally unless explicitly approved.
- Keep package.json and the lockfile synchronized.
- After dependency changes, run typecheck and relevant tests.
- Record installation failures or blockers in STATE.md.

## Feature flow

1. Understand desired behavior and non-goals. Do not invent missing authorization/tenancy rules.
2. Inspect existing module, migration, tests and relevant docs. Reuse patterns.
3. Design contracts: route/input/output, domain invariant, permissions, data access, errors, negative tests. Decide which module files **actually** need to exist (see `ARCHITECTURE.md` §Modules).
4. Implement one coherent slice; run targeted test and typecheck. For migrations, validate against development DB before production.
5. Record completion evidence in feature doc; update STATE with exact checkpoint if interrupted.

## Implementation-pattern checkpoint (new or changed HTTP code)

1. Inspect the nearest relevant route/controller/service plus the shared middleware and error handler. Do not guess which helpers exist.
2. Read `ARCHITECTURE.md` §Implementation patterns **only if the task involves HTTP boundaries, middleware, API contracts, dependencies, logging, or lifecycle**. Skip it for unrelated changes.
3. State which existing pattern will be reused and which new file or abstraction is actually necessary; keep the implementation as small as possible.
4. Verify response envelope/status, Zod parsing, error mapping, request-ID logging, and any middleware/security effects that the change touches. Add focused success/failure tests.
5. Report checks actually run. Update `STATE.md` only for unfinished work, as in the existing task-size rules.

## Protected changes

Read `AI_RULES.md` §Protected changes when touching auth, tenancy, RLS, contracts, production DB, secrets or deployment. Present the change, impacts and rollback; obtain explicit approval _before executing_. Planning/drafting is allowed without permission. Never silently broaden approved scope.

## Handoff / resume (mandatory for unfinished work)

On interruption or model switch update `STATE.md` with: active task and linked feature doc, branch, completed work verified in code, uncommitted files, test commands/results, blocker/approval needed, and **one exact next action**. Keep it short; move long requirements/checklists into feature doc.

At next session, inspect `git status`, diff and relevant files, verify checkpoints, resume first unfinished step. Do not treat AI notes or previous chat as proof. Keep `CHANGELOG.md` for meaningful delivered work only; record lasting architecture decisions in `DECISIONS.md`.

## Completion gate

Requirement met, negative cases considered, relevant tests executed, no unauthorized scope change, docs updated only as relevant. Report files changed, checks run, checks not run, risks, and next actions. Never say production-ready without live integrations and deployment validation.

- If project identity, setup, dependencies, environment
  configuration, or major functionality changes,
  update README.md before marking the task complete.
